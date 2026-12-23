import test from 'node:test'
import assert from 'node:assert/strict'
import {
  afterViewing, asPlaceSource, describeGap, guessedPlaces, lacksCoordinates, parsePlaceSource, refreshed, timeGap
} from './placeSource.ts'

const KYIV = { lat: 50.45, lng: 30.52 }
const LVIV = { lat: 49.84, lng: 24.03 }

function file(name, { gps, pin, place = '', taken, nameDate, type = 'image' } = {}) {
  return {
    fileName: name, filePath: `D:\\Фото\\${name}`, relativePath: name, type, size: 1, modified: '2026-12-01T10:00:00',
    tags: { people: [], place, groups: [], albums: [], notes: '', coordinates: pin ?? gps, dateTaken: taken },
    exif: { gpsCoordinates: gps }, nameDate
  }
}

/** What is remembered after looking through these files in turn. */
const view = (...files) => files.reduce(afterViewing, null)

test('the last viewed file with GPS is the one remembered', () => {
  const source = view(file('a.jpg', { gps: KYIV }), file('b.jpg', { gps: LVIV, place: ' Львів ' }))
  assert.equal(source.name, 'b.jpg')
  assert.deepEqual(source.at, LVIV)
  assert.equal(source.place, 'Львів')
})

test('files without GPS never replace it', () => {
  const kyiv = file('a.jpg', { gps: KYIV })
  assert.equal(view(kyiv, file('b.jpg'), file('clip.mp4', { type: 'video' })).name, 'a.jpg')
  // Coordinates set by hand are not GPS, and 0, 0 is a camera with no fix.
  assert.equal(view(kyiv, file('b.jpg', { pin: LVIV })).name, 'a.jpg')
  assert.equal(view(kyiv, file('b.jpg', { gps: { lat: 0, lng: 0 } })).name, 'a.jpg')
  assert.equal(view(file('b.jpg')), null)
  assert.equal(asPlaceSource({ ...file('b.jpg'), exif: undefined }), null)
})

test('a GPS point corrected by hand is taken as corrected', () => {
  assert.deepEqual(view(file('a.jpg', { gps: KYIV, pin: LVIV })).at, LVIV)
})

test('viewing the same file again keeps the same object, so nothing is asked anew', () => {
  const a = file('a.jpg', { gps: KYIV })
  const source = view(a)
  assert.equal(afterViewing(source, structuredClone(a)), source)
  assert.equal(refreshed(source, [structuredClone(a)]), source)
})

test('a place written on the remembered file later is picked up from the list', () => {
  const source = view(file('a.jpg', { gps: KYIV }))
  const listed = [file('b.jpg', { gps: LVIV }), file('a.jpg', { gps: KYIV, place: 'Дім' })]
  assert.equal(refreshed(source, listed).place, 'Дім')
  assert.equal(refreshed(source, [listed[0]]), source)
  assert.equal(refreshed(null, listed), null)
})

test('it survives being stored, and a broken record is no source', () => {
  const source = view(file('a.jpg', { gps: KYIV, place: 'Дім', taken: '2026-07-01T12:00:00' }))
  assert.deepEqual(parsePlaceSource(JSON.stringify(source)), source)
  for (const broken of [null, '', '{', 'null', '[]', '{"path":"a"}', '{"path":"a","at":{"lat":"50","lng":30}}'])
    assert.equal(parsePlaceSource(broken), null)
})

test('only a file with no coordinates at all is guessed for', () => {
  assert.equal(lacksCoordinates(file('a.jpg')), true)
  assert.equal(lacksCoordinates(file('a.jpg', { pin: KYIV })), false)
  assert.equal(lacksCoordinates({ ...file('a.jpg', { gps: KYIV }), tags: file('a.jpg').tags }), false)
})

test('the place of the remembered file leads and is not repeated', () => {
  const nearest = [{ place: 'Офіс', distance: 5 }, { place: 'дім', distance: 40 }, { place: 'Парк', distance: 900 }]
  assert.deepEqual(guessedPlaces(view(file('a.jpg', { gps: KYIV, place: 'Дім' })), nearest),
    [{ place: 'Дім', distance: null }, { place: 'Офіс', distance: 5 }, { place: 'Парк', distance: 900 }])
  assert.deepEqual(guessedPlaces(view(file('a.jpg', { gps: KYIV })), nearest).map(p => p.place), ['Офіс', 'дім', 'Парк'])
  assert.deepEqual(guessedPlaces(view(file('a.jpg', { gps: KYIV })), []), [])
})

test('a gap in time is told from a day on, by the furthest file', () => {
  const source = view(file('a.jpg', { gps: KYIV, taken: '2026-07-10T12:00:00' }))
  assert.equal(timeGap(source, [file('b.jpg', { taken: '2026-07-10T20:00:00' })]), null)
  const gap = timeGap(source, [file('b.jpg', { taken: '2026-07-11T12:00:00' }), file('c.jpg', { nameDate: '2026-07-15T12:00:00' })])
  assert.equal(describeGap(gap), 'на 5 дн. раніше')
  // The modified time is not when the photo was taken.
  assert.equal(timeGap(source, [file('b.jpg')]), null)
  assert.equal(timeGap(view(file('a.jpg', { gps: KYIV })), [file('b.jpg', { taken: '2026-07-11T12:00:00' })]), null)
})

test('the gap is worded in days, months or years', () => {
  const day = 24 * 60 * 60 * 1000
  assert.equal(describeGap(day), 'на 1 дн. пізніше')
  assert.equal(describeGap(-59 * day), 'на 59 дн. раніше')
  assert.equal(describeGap(-92 * day), 'на 3 міс. раніше')
  assert.equal(describeGap(365 * 3 * day + 2 * day), 'на 3 р. пізніше')
})
