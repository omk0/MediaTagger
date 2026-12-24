import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_LOOK, GALLERY_SPACING, LOOKS, MAC_GALLERY_SPACING, browserBarColor, parseLook } from './look.ts'
import { GRID_GAP, GRID_PADDING, GROUP_HEADER_HEIGHT, layoutGallery } from './galleryLayout.ts'
import type { MediaFile } from '../api/client'

test('a stored look is read back', () => {
  for (const { value } of LOOKS)
    for (const dark of [true, false])
      assert.deepEqual(parseLook(JSON.stringify({ look: value, dark })), { look: value, dark })
})

test('nothing stored, damaged or unknown is the standard look', () => {
  for (const raw of [null, '', '{', 'null', '5', '"ios6"', '{}', '{"look":"ios99","dark":true}'])
    assert.deepEqual(parseLook(raw), DEFAULT_LOOK)
})

test('a look stored without a theme is light', () => {
  assert.deepEqual(parseLook('{"look":"ios7"}'), { look: 'ios7', dark: false })
})

test('the standard look keeps the gallery as the layout has it by default', () => {
  assert.deepEqual(GALLERY_SPACING.standard, { gap: GRID_GAP, padding: GRID_PADDING, header: GROUP_HEADER_HEIGHT, end: 0 })
})

test('every look fills the width of the gallery to the pixel, headings included', () => {
  const files = Array.from({ length: 40 }, (_, i) => ({ filePath: `C:/${i}`, fileName: `${i}` }) as MediaFile)
  for (const spacing of [...Object.values(GALLERY_SPACING), ...Object.values(MAC_GALLERY_SPACING)]) {
    const { rows, height } = layoutGallery([{ label: 'Літо', files }], { width: 1000, phone: false, ratioOf: () => 1.5, spacing })
    assert.equal(rows[0].height, spacing.header)
    let top = 0
    for (const row of rows) {
      assert.equal(row.top, top)
      top += row.size
      // The last row holds what is left and may be short.
      if (row.kind !== 'tiles' || row === rows[rows.length - 1]) continue
      const width = row.widths!.reduce((a, b) => a + b, 0) + spacing.gap * (row.files.length - 1)
      assert.equal(width, 1000 - 2 * spacing.padding)
    }
    assert.equal(height, top + spacing.padding + spacing.end)
  }
})

test('the browser bar follows the theme of the iOS looks only', () => {
  assert.equal(browserBarColor({ look: 'standard', dark: false }), browserBarColor({ look: 'standard', dark: true }))
  for (const look of ['ios6', 'ios7', 'ios26'] as const)
    assert.notEqual(browserBarColor({ look, dark: false }), browserBarColor({ look, dark: true }))
})
