import type { MediaFile } from '../api/client'
import type { FileGroup } from './mediaOrder'
import type { GallerySpacing } from './look'

// Rectangular tiles keep this shape at every window size — widening the window adds
// columns rather than stretching the previews. A picture whose own shape is not known
// is given it in the other mode too, and is cropped to it as it always was.
export const TILE_ASPECT = 4 / 3
// Columns are laid out from this width, so tiles stay roughly the same size
// whether the window is narrow or maximised.
const TILE_MIN_WIDTH = 200
// A phone would get a single column at the desktop size; this gives it three.
const TILE_MIN_WIDTH_PHONE = 100
export const GRID_GAP = 8
export const GRID_PADDING = 16
export const GROUP_HEADER_HEIGHT = 48
const DEFAULT_SPACING: GallerySpacing = { gap: GRID_GAP, padding: GRID_PADDING, header: GROUP_HEADER_HEIGHT, end: 0 }

// Rows in the original proportions aim for this height and miss it by what it takes to
// fill the width.
export const ROW_HEIGHT = 180
export const ROW_HEIGHT_PHONE = 120
// Beyond these a picture is cropped after all: a panorama would take a row to itself as a
// thin strip, and a long screenshot would be too narrow to click. A phone's own screenshot
// (9:20) still fits whole.
export const MIN_RATIO = 0.45
export const MAX_RATIO = 3
// A picture alone in a narrow window gives way in width before its row gets lower than this.
const MIN_ROW_SHARE = 0.7
// The last row of a group is stretched only when it is this close to full anyway.
const LAST_ROW_STRETCH = 1.15

/** What the scroller lays out: a group heading, or one line of tiles. */
export type GalleryRow = {
  key: string
  /** From the top of the content, in px. */
  top: number
  /** Of the tiles themselves. */
  height: number
  /** The height with the gap under it: where the next row starts. */
  size: number
} & (
  | { kind: 'header'; group: FileGroup }
  /** Without widths the tiles share the row equally, in columns. */
  | { kind: 'tiles'; files: MediaFile[]; widths?: number[] }
)

export interface GalleryLayout {
  rows: GalleryRow[]
  height: number
  /** Columns of the rectangular grid; 0 when each row has its own. */
  columns: number
}

export interface LayoutOptions {
  /** Inner width of the scroller. */
  width: number
  phone: boolean
  /** Set for tiles in the pictures' own proportions: width over height, or null when not known. */
  ratioOf?: ((file: MediaFile) => number | null) | null
  /** Room between and around the tiles; the iOS looks have less of it. */
  spacing?: GallerySpacing
  /** Kept clear over the first row, for bars the photos go under. */
  above?: number
}

export function tileMinWidth(phone: boolean): number {
  return phone ? TILE_MIN_WIDTH_PHONE : TILE_MIN_WIDTH
}

/** Every row's place and height, worked out before a single picture has loaded. */
export function layoutGallery(groups: FileGroup[], { width, phone, ratioOf, spacing = DEFAULT_SPACING, above = 0 }: LayoutOptions): GalleryLayout {
  const { gap, padding, header, end } = spacing
  const inner = width - 2 * padding
  // Not measured yet: rows for no width would be thrown away a moment later.
  if (inner <= 0) return { rows: [], height: 0, columns: 0 }

  const minWidth = tileMinWidth(phone)
  const columns = ratioOf ? 0 : Math.max(1, Math.floor((inner + gap) / (minWidth + gap)))
  const tileHeight = columns ? Math.round((inner - gap * (columns - 1)) / columns / TILE_ASPECT) : 0

  const rows: GalleryRow[] = []
  // A heading brings its own space above.
  let top = above + (groups[0]?.label ? 0 : padding)
  for (const group of groups) {
    if (group.label) {
      rows.push({
        kind: 'header', key: `h:${group.label}`, group, top, height: header, size: header
      })
      top += header
    }
    const lines = ratioOf
      ? justify(group.files, ratioOf, inner, phone ? ROW_HEIGHT_PHONE : ROW_HEIGHT, gap)
      : inColumns(group.files, columns, tileHeight)
    for (const line of lines) {
      const size = line.height + gap
      rows.push({ kind: 'tiles', key: `t:${line.files[0].filePath}`, top, size, ...line })
      top += size
    }
  }
  return { rows, height: top + padding + end, columns }
}

interface Line { files: MediaFile[]; height: number; widths?: number[] }

function inColumns(files: MediaFile[], columns: number, height: number): Line[] {
  const lines: Line[] = []
  for (let i = 0; i < files.length; i += columns) lines.push({ files: files.slice(i, i + columns), height })
  return lines
}

/**
 * Fills rows left to right in the given order. All tiles of a row share a height, and each
 * is as wide as its picture is at that height, so nothing is cropped.
 */
function justify(
  files: MediaFile[], ratioOf: (file: MediaFile) => number | null, inner: number, target: number, gap: number
): Line[] {
  const widest = Math.max(MIN_RATIO, Math.min(MAX_RATIO, inner / (target * MIN_ROW_SHARE)))
  const lines: Line[] = []
  let start = 0
  let ratios: number[] = []
  let sum = 0
  /** Height at which `count` tiles with these proportions fill the width exactly. */
  const fill = (count: number, total: number) => (inner - gap * (count - 1)) / total

  const close = (count: number, height: number, full: boolean) => {
    const rounded = Math.max(1, Math.round(height))
    lines.push({
      files: files.slice(start, start + count), height: rounded,
      widths: tileWidths(ratios.slice(0, count), height, gap, full ? inner : null)
    })
    start += count
    ratios = ratios.slice(count)
    sum = ratios.reduce((a, b) => a + b, 0)
  }

  for (const file of files) {
    const known = ratioOf(file)
    const ratio = Math.min(widest, Math.max(MIN_RATIO, known && Number.isFinite(known) && known > 0 ? known : TILE_ASPECT))
    ratios.push(ratio)
    sum += ratio

    const height = fill(ratios.length, sum)
    if (height > target) continue
    // The row is full. It ends with this tile or before it, whichever is nearer the target.
    const without = ratios.length > 1 ? fill(ratios.length - 1, sum - ratio) : Infinity
    if (without / target < target / height) close(ratios.length - 1, without, true)
    else close(ratios.length, height, true)
  }

  // A tile left over by the last full row may itself be a full row by now.
  if (ratios.length > 0) {
    const height = fill(ratios.length, sum)
    const full = height <= target * LAST_ROW_STRETCH
    close(ratios.length, full ? height : target, full)
  }
  return lines
}

/** Whole pixels, so tiles are sharp; with a width to fill, they add up to it exactly. */
function tileWidths(ratios: number[], height: number, gap: number, inner: number | null): number[] {
  const widths: number[] = []
  let edge = 0
  let placed = 0
  for (const ratio of ratios) {
    edge += ratio * height
    // Rounding the edges rather than the widths keeps the error from adding up.
    widths.push(Math.round(edge) - placed)
    placed = Math.round(edge)
  }
  if (inner !== null && widths.length > 0)
    widths[widths.length - 1] += Math.round(inner) - gap * (widths.length - 1) - placed
  return widths
}

/** What was at the top of the window: a picture, and how its row stood against the edge. */
export interface GalleryAnchor {
  path: string
  /** Px the row starts below the edge, or, when negative, the share of its height scrolled past. */
  offset: number
}

/** First row that ends below `offset`; the rows are in order, so it is found by halving. */
function rowAt(rows: GalleryRow[], offset: number): number {
  let low = 0
  let high = rows.length - 1
  while (low < high) {
    const mid = (low + high) >> 1
    if (rows[mid].top + rows[mid].size > offset) high = mid
    else low = mid + 1
  }
  return low
}

/** The picture to hold on to while rows around it change, or null at the very top. */
export function anchorAt(rows: GalleryRow[], scrolled: number, above = 0): GalleryAnchor | null {
  if (scrolled <= 0 || rows.length === 0) return null
  // What lies under the bars is not in view.
  const scrollTop = scrolled + above
  for (let i = rowAt(rows, scrollTop); i < rows.length; i++) {
    const row = rows[i]
    // Mostly scrolled past, it is not what is being looked at.
    if (row.kind !== 'tiles' || row.top + row.height / 2 < scrollTop) continue
    const below = row.top - scrollTop
    return { path: row.files[0].filePath, offset: below >= 0 ? below : below / row.height }
  }
  return null
}

/** Where to scroll so the anchor stands where it did, or null when it is not listed. */
export function scrollTopFor(rows: GalleryRow[], anchor: GalleryAnchor, above = 0): number | null {
  const row = rows[rowOf(rows, anchor.path)]
  if (!row) return null
  return Math.max(0, Math.round(row.top - above - (anchor.offset >= 0 ? anchor.offset : anchor.offset * row.height)))
}

/** Index of the row a file is in, or -1. */
export function rowOf(rows: GalleryRow[], path: string): number {
  return rows.findIndex(row => row.kind === 'tiles' && row.files.some(f => f.filePath === path))
}
