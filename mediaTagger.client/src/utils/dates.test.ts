import test from 'node:test'
import assert from 'node:assert/strict'
import { changedDates, dateRange, isPhotoDate, storedDate, toDateTimeLocal } from './dates.ts'

const file = (name: string, dateTaken?: string, exifDate?: string) => ({
  fileName: name, filePath: name, relativePath: name, type: 'image' as const, size: 1, modified: '2026-12-01T09:00:00',
  tags: { people: [], place: '', groups: [], albums: [], notes: '', dateTaken },
  exif: exifDate ? { dateTaken: exifDate } : undefined
})
const dates = (files: ReturnType<typeof file>[], change: 'same' | 'shift' | 'reset', typed = '') =>
  Object.fromEntries(changedDates(files, change, typed).map(d => [d.filePath, d.date]))

test('one date goes to every file', () => {
  assert.deepEqual(dates([file('a', '2020-01-01T10:00:00'), file('b')], 'same', '1985-06-01T12:30'),
    { a: '1985-06-01T12:30:00', b: '1985-06-01T12:30:00' })
})

test('a shift moves the earliest to the date typed and keeps the intervals and seconds', () => {
  const files = [file('late', '2020-01-02T10:05:30'), file('first', '2020-01-01T10:00:07')]
  assert.deepEqual(dates(files, 'shift', '2021-01-01T10:00'),
    { late: '2021-01-02T10:05:30', first: '2021-01-01T10:00:07' })
  assert.deepEqual(dates(files, 'shift', '2020-01-01T10:00'), {})
})

test('a shift across a clock change keeps the time of day', () => {
  const files = [file('a', '2021-07-01T08:00:00'), file('b', '2021-07-02T20:00:00')]
  assert.deepEqual(dates(files, 'shift', '2021-12-01T08:00'), { a: '2021-12-01T08:00:00', b: '2021-12-02T20:00:00' })
})

test('a file without a date of its own is shifted from the one it is shown with', () => {
  assert.deepEqual(dates([file('a')], 'shift', '2020-12-01T09:00'), { a: '2020-12-01T09:00:00' })
})

test('a reset touches only dates set by hand', () => {
  const exif = '2020-01-01T10:00:00'
  assert.deepEqual(dates([file('own', exif, exif), file('byHand', '2021-01-01T00:00:00', exif), file('none')], 'reset'),
    { byHand: null })
  assert.equal(storedDate(file('own', exif, exif)), null)
})

test('a date half typed changes nothing', () => {
  assert.equal(isPhotoDate(''), false)
  assert.equal(isPhotoDate('0020-01-01T10:00'), false)
  assert.equal(isPhotoDate('1912-01-01T10:00'), true)
  assert.deepEqual(dates([file('a')], 'same', '0002-01-01T10:00'), {})
})

test('the range is one date when all are of the same day', () => {
  assert.equal(dateRange([file('a', '2020-01-02T10:00:00'), file('b', '2020-01-02T20:00:00')]), '02.01.2020')
  assert.equal(dateRange([file('a', '2020-01-02T10:00:00'), file('b', '2019-01-02T20:00:00')]), '02.01.2019 – 02.01.2020')
  assert.equal(toDateTimeLocal('2020-01-02T03:04:05'), '2020-01-02T03:04')
})
