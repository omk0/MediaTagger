import test from 'node:test'
import assert from 'node:assert/strict'
import type { MediaFile } from '../api/client'
import { isInside, isListed, mergeListings, outerFolders, uniqueFolders } from './library.ts'

const file = (filePath: string) => ({ filePath, relativePath: 'x.jpg' }) as MediaFile
const paths = (files: MediaFile[]) => files.map(f => f.relativePath)

test('a folder is inside itself and its parents, not a neighbour with a longer name', () => {
  assert.equal(isInside('E:\\Photos\\2021', 'e:/photos/'), true)
  assert.equal(isInside('E:\\Photos', 'E:\\Photos'), true)
  assert.equal(isInside('E:\\Photos 2', 'E:\\Photos'), false)
})

test('a folder written two ways is kept once', () => {
  assert.deepEqual(uniqueFolders(['E:\\Photos\\', '', undefined, 'e:/photos', '/volume1/photo']), ['E:\\Photos', '/volume1/photo'])
})

test('a folder inside another is not read twice', () => {
  assert.deepEqual(outerFolders(['E:\\Photos\\2021', 'E:\\Photos', 'D:\\Phone']), ['E:\\Photos', 'D:\\Phone'])
})

test('files of all folders come once, under the name of their folder', () => {
  const roots = ['E:\\Photos', 'D:\\Phone']
  const merged = mergeListings([[file('E:\\Photos\\2021\\a.jpg'), file('E:\\Photos\\b.jpg')], [file('D:\\Phone\\2021\\a.jpg'), file('e:\\photos\\B.jpg')]], roots)
  assert.deepEqual(paths(merged), ['Photos\\2021\\a.jpg', 'Photos\\b.jpg', 'Phone\\2021\\a.jpg'])
})

test('folders of the same name are told apart', () => {
  const merged = mergeListings([[file('E:\\Photos\\a.jpg')], [file('D:\\photos\\a.jpg')]], ['E:\\Photos', 'D:\\photos'])
  assert.deepEqual(paths(merged), ['E:\\Photos\\a.jpg', 'D:\\photos\\a.jpg'])
})

test('a file inside two folders is named by the nearer one', () => {
  const merged = mergeListings([[file('E:\\Photos\\Trip\\a.jpg')]], ['E:\\Photos', 'E:\\Photos\\Trip'])
  assert.deepEqual(paths(merged), ['Trip\\a.jpg'])
})

test('one folder is left as it was read', () => {
  assert.deepEqual(paths(mergeListings([[file('E:\\Photos\\a.jpg')]], ['E:\\Photos'])), ['x.jpg'])
})

test('the whole library lists what any of its folders does', () => {
  const roots = ['E:\\Photos', 'D:\\Phone']
  assert.equal(isListed('D:\\Phone\\2021\\a.jpg', '', roots, true), true)
  assert.equal(isListed('D:\\Phone\\2021\\a.jpg', '', roots, false), false)
  assert.equal(isListed('D:\\Phone\\a.jpg', '', roots, false), true)
  assert.equal(isListed('D:\\Phone\\a.jpg', 'E:\\Photos', roots, true), false)
})
