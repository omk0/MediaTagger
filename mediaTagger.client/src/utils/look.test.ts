import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_LOOK, GALLERY_SPACING, LAYOUTS, LOOKS, MAC_GALLERY_SPACING, browserBarColor, gallerySpacing, hasCaption, hasViewList,
  isApple, isWindows, parseLook, shownLook, viewportFor
} from './look.ts'
import { GRID_GAP, GRID_PADDING, GROUP_HEADER_HEIGHT, layoutGallery } from './galleryLayout.ts'
import type { MediaFile } from '../api/client'

test('a stored look is read back', () => {
  for (const { value } of LOOKS)
    for (const dark of [true, false])
      for (const system of [true, false])
        for (const { value: layout } of LAYOUTS) {
          const choice = { look: value, dark, system, layout }
          assert.deepEqual(parseLook(JSON.stringify(choice)), choice)
        }
})

test('nothing stored, damaged or unknown is the standard look', () => {
  for (const raw of [null, '', '{', 'null', '5', '"ios6"', '{}', '{"look":"ios99","dark":true}'])
    assert.deepEqual(parseLook(raw), DEFAULT_LOOK)
})

test('a look stored before there was more to choose follows the system and the screen', () => {
  assert.deepEqual(parseLook('{"look":"ios7","dark":true}'), { look: 'ios7', dark: true, system: true, layout: 'auto' })
  assert.equal(parseLook('{"look":"ios7","layout":"watch"}').layout, 'auto')
})

test('Windows 7, which is no longer offered, is read as Vista', () => {
  assert.equal(parseLook('{"look":"win7","dark":true}').look, 'winvista')
})

test('the theme is the system\'s until it is chosen by hand', () => {
  const choice = { ...DEFAULT_LOOK, look: 'ios7' as const }
  assert.equal(shownLook(choice, true).dark, true)
  assert.equal(shownLook({ ...choice, dark: true }, false).dark, false)
  assert.equal(shownLook({ ...choice, system: false }, true).dark, false)
  assert.equal(shownLook({ ...choice, system: false, dark: true }, false).dark, true)
})

test('only the desktop layout on a small screen widens the page', () => {
  assert.equal(viewportFor('desktop', 375), 'width=1024')
  for (const [layout, width] of [['desktop', 1920], ['auto', 375], ['mobile', 375]] as const)
    assert.match(viewportFor(layout, width), /^width=device-width/)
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

test('the browser bar follows the theme of every look but the standard one', () => {
  assert.equal(browserBarColor({ look: 'standard', dark: false }), browserBarColor({ look: 'standard', dark: true }))
  for (const { value: look } of LOOKS.filter(l => l.value !== 'standard'))
    assert.notEqual(browserBarColor({ look, dark: false }), browserBarColor({ look, dark: true }))
})

test('a look belongs to the family it is offered in', () => {
  for (const { value, family } of LOOKS) {
    assert.equal(isApple(value), family === 'Apple')
    assert.equal(isWindows(value), family === 'Windows')
  }
})

test('only the looks of Apple are laid out anew for a mouse', () => {
  for (const { value } of LOOKS)
    assert.equal(gallerySpacing(value, true) !== gallerySpacing(value, false), isApple(value))
})

test('each Windows has its views and its name where it had them', () => {
  const windows = LOOKS.map(l => l.value).filter(isWindows)
  assert.deepEqual(windows.filter(hasViewList), ['winxp', 'winvista', 'win10', 'win11'])
  assert.deepEqual(windows.filter(hasCaption), ['win98', 'winxp', 'winvista'])
  for (const look of ['standard', 'ios6', 'ios7', 'ios26'] as const)
    assert.ok(!hasViewList(look) && !hasCaption(look))
})
