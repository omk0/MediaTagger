import test from 'node:test'
import assert from 'node:assert/strict'
import { NOTHING_UPLOADED, sizeLabel, tallied, uploadSummary } from './upload.ts'

test('only files new in the folder count as added', () => {
  let tally = tallied(NOTHING_UPLOADED, { path: 'a.jpg', existed: false, undated: false })
  assert.equal(uploadSummary(tally), 'Додано: 1.')
  tally = tallied(tally, { path: 'b.jpg', existed: true, undated: false })
  tally = tallied(tally, { path: 'c.png', existed: false, undated: true })
  tally = tallied(tally, null)
  assert.deepEqual(tally.added, ['a.jpg', 'c.png'])
  assert.equal(uploadSummary(tally),
    'Додано: 2, уже були в папці: 1, без дати, тож зі своєю назвою: 1, не фото й не відео: 1.')
  assert.equal(NOTHING_UPLOADED.added.length, 0)
})

test('sizes are short enough for a button', () => {
  assert.equal(sizeLabel(1.5 * 1048576), '1,5 МБ')
  assert.equal(sizeLabel(0), '0 МБ')
  assert.equal(sizeLabel(7000), '0,1 МБ')
  assert.equal(sizeLabel(340 * 1048576), '340 МБ')
  assert.equal(sizeLabel(2 * 1024 * 1048576), '2 ГБ')
})
