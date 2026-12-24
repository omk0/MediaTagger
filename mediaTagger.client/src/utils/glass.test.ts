import test from 'node:test'
import assert from 'node:assert/strict'
import { BEZEL, lensMap } from './glass.ts'

const W = 200, H = 60
const map = lensMap(W, H, 30)
const at = (x: number, y: number) => [map[(y * W + x) * 4], map[(y * W + x) * 4 + 1]]

test('the middle of the glass is flat', () => {
  assert.deepEqual(at(100, 30), [128, 128])
  assert.deepEqual(at(100, BEZEL + 1), [128, 128])
})

test('every edge shows what lies further in', () => {
  assert.ok(at(0, 30)[0] > 220, 'left looks right')
  assert.ok(at(W - 1, 30)[0] < 35, 'right looks left')
  assert.ok(at(100, 0)[1] > 220, 'top looks down')
  assert.ok(at(100, H - 1)[1] < 35, 'bottom looks up')
})

test('both sides bend alike', () => {
  for (let x = 0; x < W / 2; x++)
    for (const y of [0, 7, 21])
      assert.ok(Math.abs(at(x, y)[0] + at(W - 1 - x, y)[0] - 256) <= 1, `${x}, ${y}`)
})

test('glass smaller than its own curve is still a map of its size', () => {
  assert.equal(lensMap(8, 4, 30).length, 8 * 4 * 4)
  assert.equal(lensMap(1, 1, 0).length, 4)
})
