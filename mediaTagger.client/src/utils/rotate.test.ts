import test from 'node:test'
import assert from 'node:assert/strict'
import { canTurn, describeRotateFailures, turnedPatch } from './rotate.ts'

const photo = (filePath: string) => ({
  fileName: filePath, filePath, relativePath: filePath, type: 'image' as const, size: 10, modified: 'old',
  width: 40, height: 30, tags: { people: ['Анна'], place: '', groups: [], albums: [], notes: '' }
})

test('photos that turn without loss are offered it, videos and animations are not', () => {
  for (const fileName of ['a.jpg', 'A.JPEG', 'a.png', 'a.webp', 'IMG_1.HEIC', 'a.heif'])
    assert.equal(canTurn({ type: 'image', fileName }), true, fileName)
  for (const fileName of ['a.gif', 'a.bmp', 'a.tiff']) assert.equal(canTurn({ type: 'image', fileName }), false, fileName)
  assert.equal(canTurn({ type: 'video', fileName: 'a.mov' }), false)
})

test('a turned photo gets its new shape and version and keeps its tags', () => {
  const patch = turnedPatch([{ filePath: 'a.jpg', size: 12, modified: 'new', width: 30, height: 40 }])
  assert.deepEqual(patch(photo('a.jpg')), { ...photo('a.jpg'), size: 12, modified: 'new', width: 30, height: 40 })
  const other = photo('b.jpg')
  assert.equal(patch(other), other)
})

test('a shape the server could not read is not left as it was', () => {
  const now = turnedPatch([{ filePath: 'a.jpg', size: 12, modified: 'new' }])(photo('a.jpg'))
  assert.equal(now.width, undefined)
  assert.equal(now.height, undefined)
})

test('failures say which photo and why', () => {
  assert.equal(describeRotateFailures([]), '')
  assert.equal(describeRotateFailures([{ filePath: 'E:\\Фото\\a.jpg', code: 'io' }]),
    'Не вдалося повернути a.jpg: файл зайнятий іншою програмою або захищений від запису')
  assert.equal(describeRotateFailures([{ filePath: '/p/a.png', code: 'unsupported' }, { filePath: '/p/b.png', code: 'unsupported' }]),
    'Не повернуто фото: 2 (цей файл не можна повернути без втрати якості)')
  assert.equal(describeRotateFailures([{ filePath: '/p/a.png', code: 'unsupported' }, { filePath: '/p/b.png', code: 'io' }]),
    'Не повернуто фото: 2')
})
