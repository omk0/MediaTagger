import test from 'node:test'
import assert from 'node:assert/strict'
import { type Trail, amended, pushed, sameFiles, samePlace, withFolders } from './trail.ts'

const place = (folder = '', tab = 0) => ({ tab, folder, search: null })
const start: Trail = pushed({ entries: [], at: -1 }, place())

test('a step after going back replaces what was ahead', () => {
  const far = pushed(pushed(start, place('C:\\A')), place('C:\\B'))
  assert.equal(far.at, 2)
  const back = { ...far, at: 0 }
  const other = pushed(back, place('C:\\C'))
  assert.deepEqual(other.entries.map(e => e.place.folder), ['', 'C:\\C'])
  assert.equal(other.at, 1)
  assert.equal(new Set(other.entries.map(e => e.id)).size, 2)
})

test('only the entry on screen is amended', () => {
  const trail = amended(pushed(start, place('C:\\A')), { spot: { path: 'x.jpg', offset: 3 } })
  assert.deepEqual(trail.entries.map(e => e.spot), [undefined, { path: 'x.jpg', offset: 3 }])
})

test('places are the same however the folder or an empty filter is written', () => {
  assert.ok(samePlace(place('C:\\A'), place('c:/a/')))
  assert.ok(samePlace({ ...place(), search: { query: 'a', people: undefined } }, { ...place(), search: { query: 'a' } }))
  assert.ok(!samePlace({ ...place(), search: { query: 'a' } }, place()))
})

test('another tab over the same folder lists the same files', () => {
  assert.ok(sameFiles(place('C:\\A', 2), place('C:\\A')))
  assert.ok(!samePlace(place('C:\\A', 2), place('C:\\A')))
})

test('a renamed folder is found from every step, and the whole library stays itself', () => {
  const trail = withFolders(pushed(start, place('C:\\A')), folder => folder.replace('A', 'B'))
  assert.deepEqual(trail.entries.map(e => e.place.folder), ['', 'C:\\B'])
})
