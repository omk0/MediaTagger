import type { MediaFile } from '../api/client'

const SORT_FIELDS = ['name', 'modified', 'dateTaken', 'size'] as const
const SORT_DIRS = ['asc', 'desc'] as const
const GROUP_FIELDS = ['none', 'date', 'folder'] as const

export type SortField = typeof SORT_FIELDS[number]
export type SortDir = typeof SORT_DIRS[number]
export type GroupField = typeof GROUP_FIELDS[number]

/** How the photos on screen are arranged. */
export interface GalleryOrder { sortField: SortField; sortDir: SortDir; groupBy: GroupField }

// Oldest first: a capture-date view reads as a timeline running forwards.
export const DEFAULT_ORDER: GalleryOrder = { sortField: 'dateTaken', sortDir: 'asc', groupBy: 'date' }

/** The gallery of all folders and an open folder are arranged each its own way. */
export interface GalleryOrders { gallery: GalleryOrder; folder: GalleryOrder }

function asOrder(stored: unknown): GalleryOrder {
  const value = (stored ?? {}) as Record<string, unknown>
  const pick = <T,>(known: readonly T[], part: unknown, initial: T) => (known.includes(part as T) ? part as T : initial)
  return {
    sortField: pick(SORT_FIELDS, value.sortField, DEFAULT_ORDER.sortField),
    sortDir: pick(SORT_DIRS, value.sortDir, DEFAULT_ORDER.sortDir),
    groupBy: pick(GROUP_FIELDS, value.groupBy, DEFAULT_ORDER.groupBy)
  }
}

/** Reads back the stored orders; whatever is missing or unknown is as on the first start. */
export function parseOrders(stored: string | null): GalleryOrders {
  let value: Partial<Record<keyof GalleryOrders, unknown>> | null = null
  try { value = JSON.parse(stored ?? 'null') } catch { /* a broken record is no record */ }
  return { gallery: asOrder(value?.gallery), folder: asOrder(value?.folder) }
}

export interface FileGroup { label: string; files: MediaFile[] }

const NO_DATE_LABEL = 'Без дати'

// Built once: constructing a formatter costs far more than using one, and the
// group labels need it for every file in the library.
const dayFormat = new Intl.DateTimeFormat('uk-UA', { year: 'numeric', month: 'long', day: 'numeric' })
const dayLabels = new Map<number, string>()

/**
 * What a file with no capture date goes by: the date in its name, else when it was last
 * modified, as the API's own counts and memories do. Neither is written to the tags, so
 * it follows the file and the photo's card can say where it came from.
 */
export function fallbackDate(file: MediaFile): { iso: string; from: 'name' | 'modified' } | null {
  if (file.nameDate) return { iso: file.nameDate, from: 'name' }
  if (file.modified) return { iso: file.modified, from: 'modified' }
  return null
}

// The capture-date tag is auto-filled from EXIF server-side but stays user-editable,
// so it's the field to trust; exif.dateTaken is only a fallback for older cached data.
export function captureDateMs(file: MediaFile): number {
  const iso = file.tags.dateTaken ?? file.exif?.dateTaken ?? fallbackDate(file)?.iso
  const ms = iso ? new Date(iso).getTime() : 0
  return Number.isNaN(ms) ? 0 : ms
}

function sortKey(file: MediaFile, field: SortField): number | string {
  switch (field) {
    case 'name': return file.fileName.toLowerCase()
    case 'modified': return new Date(file.modified).getTime()
    case 'dateTaken': return captureDateMs(file)
    case 'size': return file.size
  }
}

export function sortFiles(files: MediaFile[], field: SortField, dir: SortDir): MediaFile[] {
  // Keys are worked out once per file rather than on every comparison — parsing two
  // dates per comparison is what made sorting a large folder slow.
  const keyed: { file: MediaFile; key: number | string }[] = []
  // A missing capture date means "unknown", not "oldest". Left in the main run it
  // would head an ascending timeline, so it is held back and appended either way.
  const undated: MediaFile[] = []
  for (const file of files) {
    const key = sortKey(file, field)
    if (field === 'dateTaken' && !key) undated.push(file)
    else keyed.push({ file, key })
  }

  keyed.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  if (dir === 'desc') keyed.reverse()

  const ordered = keyed.map(entry => entry.file)
  return undated.length ? ordered.concat(undated) : ordered
}

/**
 * The newest of sorted files when the order has it last, or null when the list starts with it
 * or is not in the order of a date. A file with no date, kept after the rest, is not the newest.
 */
export function newestAtEnd(sorted: MediaFile[], field: SortField, dir: SortDir): MediaFile | null {
  if (dir !== 'asc' || (field !== 'dateTaken' && field !== 'modified')) return null
  for (let i = sorted.length - 1; i >= 0; i--)
    if (Number(sortKey(sorted[i], field)) > 0) return sorted[i]
  return null
}

/**
 * What dragging one tile takes along: the whole selection when the tile is part of it,
 * in the order on screen, and otherwise just that file, as in a file manager.
 */
export function pathsToDrag(grabbed: string, selected: ReadonlySet<string>, ordered: MediaFile[]): string[] {
  if (!selected.has(grabbed)) return [grabbed]
  return ordered.filter(f => selected.has(f.filePath)).map(f => f.filePath)
}

function dateGroupLabel(file: MediaFile): string {
  const ms = captureDateMs(file)
  if (!ms) return NO_DATE_LABEL
  const date = new Date(ms)
  const day = date.getFullYear() * 10000 + date.getMonth() * 100 + date.getDate()
  let label = dayLabels.get(day)
  if (!label) {
    label = dayFormat.format(date)
    dayLabels.set(day, label)
  }
  return label
}

function folderGroupLabel(file: MediaFile): string {
  const idx = Math.max(file.relativePath.lastIndexOf('/'), file.relativePath.lastIndexOf('\\'))
  return idx === -1 ? '.' : file.relativePath.slice(0, idx)
}

// Groups preserve the incoming (already-sorted) order — files are bucketed by label
// as encountered, so group order follows the current sort rather than being re-sorted.
export function groupFiles(files: MediaFile[], field: GroupField): FileGroup[] {
  if (field === 'none') return [{ label: '', files }]
  const labelFor = field === 'date' ? dateGroupLabel : folderGroupLabel
  const byLabel = new Map<string, MediaFile[]>()
  for (const file of files) {
    const label = labelFor(file)
    const bucket = byLabel.get(label)
    if (bucket) bucket.push(file)
    else byLabel.set(label, [file])
  }
  // A Map iterates in insertion order, which is the order the labels first appeared.
  return Array.from(byLabel, ([label, grouped]) => ({ label, files: grouped }))
}
