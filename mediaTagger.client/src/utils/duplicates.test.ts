import test from 'node:test'
import assert from 'node:assert/strict'
import type { DuplicateGroup, FileTags } from '../api/client'
import {
  cleanupPlan, extraPaths, formatBytes, losesAll, lostTags, markedFiles, plural, remainingGroups
} from './duplicates.ts'

const file = (path: string, tags: Partial<FileTags> = {}, content = 0) => ({
  file: {
    fileName: path, filePath: path, relativePath: path, type: 'image' as const, size: 10, modified: '',
    tags: { people: [], groups: [], albums: [], place: '', notes: '', ...tags }
  },
  width: 0, height: 0, content
})
const group = (files: ReturnType<typeof file>[], kind: 'Exact' | 'Similar' = 'Exact'): DuplicateGroup =>
  ({ id: 'g', kind, reason: 'None', files })

test('the extras are all but the suggested file, and the plan names the one that stays', () => {
  const g = group([file('a'), file('b'), file('c')])
  assert.deepEqual(extraPaths(g), ['b', 'c'])
  assert.deepEqual(cleanupPlan([g], new Set(['a', 'c'])), [{ filePath: 'b', filePaths: ['a', 'c'] }])
  assert.deepEqual(cleanupPlan([g], new Set()), [])
  assert.deepEqual(markedFiles([g], new Set(['c', 'elsewhere'])).map(f => f.filePath), ['c'])
})

test('marking every copy is noticed, and then nothing is said to stay', () => {
  const g = group([file('a'), file('b')])
  assert.equal(losesAll(g, new Set(['a'])), false)
  assert.equal(losesAll(g, new Set(['a', 'b'])), true)
  assert.deepEqual(cleanupPlan([g], new Set(['a', 'b'])), [{ filePath: undefined, filePaths: ['a', 'b'] }])
})

test('a group disappears once there is nothing left to compare', () => {
  const exact = group([file('a'), file('b')])
  assert.deepEqual(remainingGroups([exact], new Set(['b'])), [])
  const similar = group([file('a', {}, 0), file('b', {}, 0), file('c', {}, 1)], 'Similar')
  assert.equal(remainingGroups([similar], new Set(['b']))[0].files.length, 2)
  assert.deepEqual(remainingGroups([similar], new Set(['c'])), [])
})

test('tags only the deleted copies have are missing, whatever their case', () => {
  const g = group([
    file('a', { people: ['Анна'], place: 'Київ' }),
    file('b', { people: ['анна', 'Олег'], place: 'Львів', albums: ['Літо'], favorite: true, notes: 'x' })
  ])
  assert.deepEqual(lostTags(g, new Set(['b'])),
    { missing: ['Олег', 'Літо', 'нотатки', 'улюблене'], conflicts: ['місце: Львів'] })
  assert.deepEqual(lostTags(g, new Set()), { missing: [], conflicts: [] })
  // Another copy that stays has them.
  const three = group([...g.files, file('c', { people: ['Олег'], albums: ['Літо'], place: 'Львів', favorite: true, notes: 'x' })])
  assert.deepEqual(lostTags(three, new Set(['b'])), { missing: [], conflicts: [] })
})

test('a date is lost only when the file that stays has none, or quite another', () => {
  const dated = (kept: string | undefined) =>
    lostTags(group([file('a', { dateTaken: kept }), file('b', { dateTaken: '2020-05-01T12:00:00' })]), new Set(['b']))
  assert.deepEqual(dated(undefined).missing, ['дата зйомки'])
  assert.deepEqual(dated('2020-05-01T15:00:00'), { missing: [], conflicts: [] })
  assert.equal(dated('2019-01-01T00:00:00').conflicts.length, 1)
})

test('sizes and counts read as Ukrainian', () => {
  assert.equal(formatBytes(512), '512 Б')
  assert.equal(formatBytes(1.5 * 1024 ** 2), '1,5 МБ')
  assert.equal(plural(1, 'група', 'групи', 'груп'), '1 група')
  assert.equal(plural(3, 'група', 'групи', 'груп'), '3 групи')
  assert.equal(plural(12, 'група', 'групи', 'груп'), '12 груп')
  assert.equal(plural(22, 'група', 'групи', 'груп'), '22 групи')
})
