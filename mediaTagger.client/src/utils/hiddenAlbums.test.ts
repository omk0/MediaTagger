import test from 'node:test'
import assert from 'node:assert/strict'
import { hiddenFiles, isHiddenAlbum, NONE_HIDDEN } from './hiddenAlbums.ts'

const file = (name: string, ...albums: string[]) => ({
  fileName: name, filePath: name, relativePath: name, type: 'image' as const, size: 1, modified: '2026-12-01T09:00:00',
  tags: { people: [], place: '', groups: [], albums, notes: '' }
})

test('a file in a hidden album is hidden, also when it is in another one', () => {
  const files = [file('a', 'Чеки'), file('b', 'Літо'), file('c', 'Літо', 'чеки '), file('d')]
  assert.deepEqual([...hiddenFiles(files, ['Чеки'])], ['a', 'c'])
})

test('with nothing hidden the same empty set comes back, so nothing is laid out again', () => {
  assert.equal(hiddenFiles([file('a', 'Чеки')], []), NONE_HIDDEN)
  assert.equal(hiddenFiles([file('a', 'Чеки')], undefined), NONE_HIDDEN)
})

test('albums are told apart as the server does, without regard to case', () => {
  assert.equal(isHiddenAlbum('ЧЕКИ', ['чеки']), true)
  assert.equal(isHiddenAlbum('Чек', ['чеки']), false)
  assert.equal(isHiddenAlbum('Чеки', undefined), false)
})
