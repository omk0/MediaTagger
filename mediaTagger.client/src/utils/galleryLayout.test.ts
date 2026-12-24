import test from 'node:test'
import assert from 'node:assert/strict'
import type { MediaFile } from '../api/client'
import type { FileGroup } from './mediaOrder.ts'
import {
  GRID_GAP, GRID_PADDING, GROUP_HEADER_HEIGHT, MAX_RATIO, MIN_RATIO, ROW_HEIGHT, ROW_HEIGHT_PHONE, TILE_ASPECT,
  anchorAt, layoutGallery, rowOf, scrollTopFor
} from './galleryLayout.ts'
import type { GalleryRow } from './galleryLayout.ts'

type Tiles = Extract<GalleryRow, { kind: 'tiles' }>

/** Files named by number whose size is (ratio × 1000) by 1000; null leaves the size out. */
function files(ratios: (number | null)[], prefix = 'f'): MediaFile[] {
  return ratios.map((ratio, i) => ({
    fileName: `${prefix}${i}`, filePath: `C:/${prefix}${i}`, relativePath: `${prefix}${i}`, type: 'image', size: 1,
    modified: '2024-01-01T00:00:00', tags: { people: [], place: '', groups: [], albums: [], notes: '' },
    ...(ratio === null ? {} : { width: ratio * 1000, height: 1000 })
  }))
}
const ratioOf = (f: MediaFile) => (f.width && f.height ? f.width / f.height : null)
const one = (ratios: (number | null)[]): FileGroup[] => [{ label: '', files: files(ratios) }]
const tiles = (rows: GalleryRow[]) => rows.filter((r): r is Tiles => r.kind === 'tiles')
const rowWidth = (row: Tiles) => row.widths!.reduce((a, b) => a + b, 0) + GRID_GAP * (row.files.length - 1)

/** The same numbers every run. */
function random(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
}
const SHAPES = [3 / 2, 2 / 3, 4 / 3, 3 / 4, 1, 16 / 9, 9 / 16, 6, 0.2, null]
function mixed(count: number, seed = 7) {
  const next = random(seed)
  return Array.from({ length: count }, () => SHAPES[Math.floor(next() * SHAPES.length)])
}

function assertStacked(rows: GalleryRow[], height: number, start: number) {
  let top = start
  for (const row of rows) {
    assert.equal(row.top, top)
    top += row.size
  }
  assert.equal(height, top + GRID_PADDING)
}

test('the rectangular grid stays as it was: columns by width, all tiles 4:3', () => {
  const { rows, height, columns } = layoutGallery(one(mixed(11)), { width: 1000, phone: false })
  assert.equal(columns, 4)
  assert.deepEqual(tiles(rows).map(r => r.files.length), [4, 4, 3])
  const tileWidth = (1000 - 2 * GRID_PADDING - 3 * GRID_GAP) / 4
  for (const row of tiles(rows)) {
    assert.equal(row.height, Math.round(tileWidth / TILE_ASPECT))
    assert.equal(row.widths, undefined)
  }
  assertStacked(rows, height, GRID_PADDING)
  assert.equal(layoutGallery(one(mixed(9)), { width: 375, phone: true }).columns, 3)
})

test('rows in the original proportions fill the width and keep the order', () => {
  for (const [width, phone] of [[375, true], [320, true], [700, false], [1280, false], [2560, false]] as const) {
    const inner = width - 2 * GRID_PADDING
    const target = phone ? ROW_HEIGHT_PHONE : ROW_HEIGHT
    const source = one(mixed(500, width))
    const { rows, height } = layoutGallery(source, { width, phone, ratioOf })
    const lines = tiles(rows)
    assert.deepEqual(lines.flatMap(r => r.files), source[0].files)
    assertStacked(rows, height, GRID_PADDING)
    lines.forEach((row, i) => {
      assert.equal(row.widths!.length, row.files.length)
      assert.ok(row.widths!.every(w => Number.isInteger(w) && w > 0))
      if (i < lines.length - 1) assert.equal(rowWidth(row), inner)
      assert.ok(rowWidth(row) <= inner)
      assert.ok(row.height >= target * 0.5 && row.height <= target * 2, `${width}: a row of ${row.height}px`)
    })
  }
})

test('a tile has the shape of its picture', () => {
  const shapes = [3 / 2, 2 / 3, 1, 16 / 9, 9 / 16, 4 / 3, 3 / 4, 1.5, 1.5, 2 / 3, 1]
  const { rows } = layoutGallery(one(shapes), { width: 900, phone: false, ratioOf })
  for (const row of tiles(rows))
    row.files.forEach((file, i) => {
      // Whole pixels leave a tile at most a couple of them off.
      assert.ok(Math.abs(row.widths![i] - ratioOf(file)! * row.height) <= 2.5)
    })
})

test('a panorama and a long screenshot are held to a limit, unknown sizes to 4:3', () => {
  const shape = (ratio: number | null, width = 2000) => {
    const [row] = tiles(layoutGallery(one([ratio]), { width, phone: false, ratioOf }).rows)
    return row.widths![0] / row.height
  }
  assert.ok(Math.abs(shape(12) - MAX_RATIO) < 0.02)
  assert.ok(Math.abs(shape(0.1) - MIN_RATIO) < 0.02)
  for (const odd of [null, NaN, 0, -1, Infinity]) assert.ok(Math.abs(shape(odd) - TILE_ASPECT) < 0.02)
  // In a narrow window a panorama gives up width rather than turn into a strip.
  const [narrow] = tiles(layoutGallery(one([12]), { width: 332, phone: true, ratioOf }).rows)
  assert.equal(narrow.widths![0], 300)
  assert.ok(narrow.height >= ROW_HEIGHT_PHONE * 0.7 - 1)
})

test('a short last row keeps the usual height, a nearly full one is evened out', () => {
  const short = tiles(layoutGallery(one([1.5, 1.5, 1.5, 1.5, 1.5]), { width: 1150, phone: false, ratioOf }).rows)
  assert.deepEqual(short.map(r => r.files.length), [4, 1])
  assert.equal(short[1].height, ROW_HEIGHT)
  assert.equal(short[1].widths![0], 270)

  const inner = 1000 - 2 * GRID_PADDING
  const nearly = (inner - GRID_GAP) / (ROW_HEIGHT * 1.1) / 2
  const [row] = tiles(layoutGallery(one([nearly, nearly]), { width: 1000, phone: false, ratioOf }).rows)
  assert.equal(rowWidth(row), inner)
})

test('groups start on their own row under their heading, in both modes', () => {
  const groups = [{ label: 'a', files: files([1, 1], 'a') }, { label: 'b', files: files([1.5], 'b') }]
  for (const ratios of [null, ratioOf]) {
    const { rows, height } = layoutGallery(groups, { width: 1200, phone: false, ratioOf: ratios })
    assert.deepEqual(rows.map(r => r.key), ['h:a', 't:C:/a0', 'h:b', 't:C:/b0'])
    assert.equal(rows[0].size, GROUP_HEADER_HEIGHT)
    assertStacked(rows, height, 0)
  }
})

test('nothing is laid out before the width is known, or for no files', () => {
  assert.deepEqual(layoutGallery(one([1, 1]), { width: 0, phone: false, ratioOf }).rows, [])
  assert.deepEqual(layoutGallery(one([]), { width: 900, phone: false, ratioOf }).rows, [])
})

test('the picture at the top stays there when the mode, the width or the sizes change', () => {
  const groups = [
    { label: 'one', files: files(mixed(300, 1), 'a') }, { label: 'two', files: files(mixed(300, 2), 'b') }
  ]
  const grid = layoutGallery(groups, { width: 1280, phone: false }).rows
  const original = layoutGallery(groups, { width: 1280, phone: false, ratioOf }).rows
  const narrower = layoutGallery(groups, { width: 900, phone: false, ratioOf }).rows
  const unknown = layoutGallery(groups, { width: 1280, phone: false, ratioOf: () => null }).rows

  for (const scrollTop of [1, 90, 1000, 3333, 5000]) {
    const anchor = anchorAt(grid, scrollTop)!
    assert.equal(scrollTopFor(grid, anchor), scrollTop)
    for (const rows of [original, narrower, unknown]) {
      const moved = scrollTopFor(rows, anchor)!
      const row = rows[rowOf(rows, anchor.path)]
      assert.ok(row.top + row.height > moved, 'its row is still in view')
      assert.ok(row.top < moved + 200)
      // Going back without having scrolled ends where it began.
      assert.equal(scrollTopFor(grid, anchor), scrollTop)
    }
  }
})

test('bars the photos go under keep the first row clear, and the place is held below them', () => {
  const groups = [{ label: 'one', files: files(mixed(300, 1), 'a') }]
  const above = 190
  const plain = layoutGallery(groups, { width: 1280, phone: false })
  const { rows, height } = layoutGallery(groups, { width: 1280, phone: false, above })
  assert.equal(rows[0].top, above)
  assert.equal(height, plain.height + above)
  for (const scrollTop of [1, 1000, 3333]) {
    const anchor = anchorAt(rows, scrollTop, above)!
    // The same photo as without the bars, so they can grow or go without moving it.
    assert.deepEqual(anchor, anchorAt(plain.rows, scrollTop))
    assert.equal(scrollTopFor(rows, anchor, above), scrollTop)
    assert.equal(scrollTopFor(plain.rows, anchor), scrollTop)
  }
})

test('the very top has nothing to hold on to, and a missing file has no place', () => {
  const { rows } = layoutGallery(one([1, 1, 1]), { width: 900, phone: false, ratioOf })
  assert.equal(anchorAt(rows, 0), null)
  assert.equal(anchorAt([], 100), null)
  assert.equal(rowOf(rows, 'C:/gone'), -1)
  assert.equal(scrollTopFor(rows, { path: 'C:/gone', offset: 0 }), null)
})

test('a whole library is laid out in a moment', () => {
  const source = one(mixed(20000))
  const started = performance.now()
  layoutGallery(source, { width: 1280, phone: false, ratioOf })
  assert.ok(performance.now() - started < 500)
})
