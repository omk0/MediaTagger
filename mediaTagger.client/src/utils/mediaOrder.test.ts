import test from 'node:test'
import assert from 'node:assert/strict'
import type { MediaFile } from '../api/client'
import { DEFAULT_ORDER, captureDateMs, fallbackDate, groupFiles, newestAtEnd, parseOrders, pathsToDrag, sortFiles } from './mediaOrder.ts'

function file(name: string, modified: string, dateTaken?: string, exifDate?: string, nameDate?: string): MediaFile {
  return {
    fileName: name, filePath: `C:/p/${name}`, relativePath: name, type: 'image', size: 1, modified,
    tags: { people: [], place: '', groups: [], albums: [], notes: '', dateTaken },
    exif: exifDate ? { dateTaken: exifDate } : undefined,
    nameDate
  }
}

test('a photo with no date in EXIF and none set goes by its modified time', () => {
  const plain = file('scan.jpg', '2021-03-04T10:00:00')
  assert.equal(captureDateMs(plain), new Date('2021-03-04T10:00:00').getTime())
  assert.deepEqual(fallbackDate(plain), { iso: '2021-03-04T10:00:00', from: 'modified' })
})

test('a date in the name comes before the modified time, but after one set by hand', () => {
  const named = file('photo_2019-06-01_12-00-00.jpg', '2024-01-01T00:00:00', undefined, undefined, '2019-06-01T12:00:00')
  assert.equal(captureDateMs(named), new Date('2019-06-01T12:00:00').getTime())
  assert.deepEqual(fallbackDate(named), { iso: '2019-06-01T12:00:00', from: 'name' })
  const corrected = { ...named, tags: { ...named.tags, dateTaken: '2019-05-31T23:00:00' } }
  assert.equal(captureDateMs(corrected), new Date('2019-05-31T23:00:00').getTime())
})

test('a date from EXIF or set by hand comes before the modified time', () => {
  const fromExif = file('a.jpg', '2024-01-01T00:00:00', '2019-06-01T12:00:00', '2019-06-01T12:00:00')
  const byHand = file('b.jpg', '2024-01-01T00:00:00', '2018-02-02T08:00:00')
  assert.equal(captureDateMs(fromExif), new Date('2019-06-01T12:00:00').getTime())
  assert.equal(captureDateMs(byHand), new Date('2018-02-02T08:00:00').getTime())
})

test('photos without EXIF dates sort and group among the dated ones', () => {
  const files = [
    file('new.jpg', '2024-01-01T00:00:00', '2023-05-01T09:00:00', '2023-05-01T09:00:00'),
    file('scan.jpg', '2021-03-04T10:00:00'),
    file('old.jpg', '2024-01-01T00:00:00', '2020-01-01T09:00:00', '2020-01-01T09:00:00')
  ]
  assert.deepEqual(sortFiles(files, 'dateTaken', 'asc').map(f => f.fileName), ['old.jpg', 'scan.jpg', 'new.jpg'])
  assert.ok(groupFiles(files, 'date').every(g => g.label !== 'Без дати'))
})

test('a file with no usable time at all is still undated, after the rest', () => {
  const files = [file('blank.jpg', ''), file('scan.jpg', '2021-03-04T10:00:00')]
  assert.equal(captureDateMs(files[0]), 0)
  assert.equal(fallbackDate(files[0]), null)
  const sorted = sortFiles(files, 'dateTaken', 'desc')
  assert.deepEqual(sorted.map(f => f.fileName), ['scan.jpg', 'blank.jpg'])
  assert.equal(groupFiles(sorted, 'date').at(-1)?.label, 'Без дати')
})

test('dragging a selected file takes the whole selection, in the order on screen', () => {
  const files = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'].map(name => file(name, ''))
  const selected = new Set(['C:/p/d.jpg', 'C:/p/a.jpg', 'C:/p/c.jpg'])
  assert.deepEqual(pathsToDrag('C:/p/c.jpg', selected, files), ['C:/p/a.jpg', 'C:/p/c.jpg', 'C:/p/d.jpg'])
})

test('dragging a file outside the selection takes only that file', () => {
  const files = ['a.jpg', 'b.jpg', 'c.jpg'].map(name => file(name, ''))
  assert.deepEqual(pathsToDrag('C:/p/b.jpg', new Set(['C:/p/a.jpg', 'C:/p/c.jpg']), files), ['C:/p/b.jpg'])
  assert.deepEqual(pathsToDrag('C:/p/b.jpg', new Set(), files), ['C:/p/b.jpg'])
})

test('the newest photo is looked for at the end only when the dates run up to it', () => {
  const files = [
    file('b.jpg', '2024-05-01T00:00:00', '2019-01-01T09:00:00'),
    file('a.jpg', '2022-01-01T00:00:00', '2023-01-01T09:00:00'),
    file('undated.jpg', '')
  ]
  const newest = (field: 'name' | 'modified' | 'dateTaken' | 'size', dir: 'asc' | 'desc') =>
    newestAtEnd(sortFiles(files, field, dir), field, dir)?.fileName ?? null
  assert.equal(newest('dateTaken', 'asc'), 'a.jpg')
  assert.equal(newestAtEnd(sortFiles(files.slice(0, 2), 'modified', 'asc'), 'modified', 'asc')?.fileName, 'b.jpg')
  for (const field of ['dateTaken', 'modified', 'name', 'size'] as const) assert.equal(newest(field, 'desc'), null)
  assert.equal(newest('name', 'asc'), null)
  assert.equal(newest('size', 'asc'), null)
  assert.equal(newestAtEnd([], 'dateTaken', 'asc'), null)
})

test('the orders of the gallery and of folders survive being stored', () => {
  const orders = {
    gallery: { sortField: 'size', sortDir: 'desc', groupBy: 'none' },
    folder: { sortField: 'name', sortDir: 'asc', groupBy: 'folder' }
  }
  assert.deepEqual(parseOrders(JSON.stringify(orders)), orders)
})

test('a broken or partly unknown record of orders falls back to the defaults', () => {
  const initial = { gallery: DEFAULT_ORDER, folder: DEFAULT_ORDER }
  for (const broken of [null, '', '{', 'null', '[]', '5', '{"gallery":null,"folder":"name"}'])
    assert.deepEqual(parseOrders(broken), initial)
  assert.deepEqual(parseOrders('{"gallery":{"sortField":"colour","sortDir":"desc"}}'),
    { gallery: { ...DEFAULT_ORDER, sortDir: 'desc' }, folder: DEFAULT_ORDER })
})
