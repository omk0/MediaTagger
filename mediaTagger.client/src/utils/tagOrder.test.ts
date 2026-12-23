import test from 'node:test'
import assert from 'node:assert/strict'
import { addedTags, noUsage, orderTags, parseUsage, recordUse, renameUsedPerson } from './tagOrder.ts'

test('the last used come first, and the never used follow alphabetically', () => {
  const options = ['Ярина', 'Андрій', 'Олег', 'Марія', 'Богдан']
  assert.deepEqual(orderTags(options, ['Марія', 'Ярина'], 'recent'), ['Марія', 'Ярина', 'Андрій', 'Богдан', 'Олег'])
})

test('alphabetical ignores use and follows the Ukrainian alphabet', () => {
  assert.deepEqual(orderTags(['Яна', 'Іван', 'Ґалина', 'Євген', 'Ганна', 'Захар', 'Йосип', 'Дмитро'], ['Яна'], 'alphabet'),
    ['Ганна', 'Ґалина', 'Дмитро', 'Євген', 'Захар', 'Іван', 'Йосип', 'Яна'])
})

test('ordering leaves the given list alone and offers nothing that is no longer a tag', () => {
  const options = ['б', 'а']
  assert.deepEqual(orderTags(options, ['видалений', 'Б'], 'recent'), ['б', 'а'])
  assert.deepEqual(orderTags(options, [], 'recent'), ['а', 'б'])
  assert.deepEqual(options, ['б', 'а'])
})

test('of several applied at once the last picked leads, and a repeat moves up instead of doubling', () => {
  let usage = recordUse(noUsage(), { people: ['Олег', 'Марія'], place: 'Київ', photographer: 'Іван' })
  assert.deepEqual(usage.people, ['Марія', 'Олег'])
  assert.deepEqual([usage.places, usage.photographers, usage.albums], [['Київ'], ['Іван'], []])
  usage = recordUse(usage, { people: ['олег '] })
  assert.deepEqual(usage.people, ['олег', 'Марія'])
})

test('blank values are not a use', () => {
  const before = recordUse(noUsage(), { groups: ['Друзі'] })
  const after = recordUse(before, { groups: ['  '], place: '', photographer: null })
  assert.deepEqual(after, before)
  assert.equal(after.groups, before.groups)
})

test('only what an edit added counts, not the tags already there or taken off', () => {
  const before = { people: ['Олег', 'Марія'], place: 'Київ', photographer: 'Іван', groups: ['Друзі'], albums: [] }
  assert.deepEqual(addedTags(before, { ...before, people: ['Марія', 'Яна'], groups: [] }),
    { people: ['Яна'], photographer: undefined, place: undefined, groups: [], albums: [] })
  assert.deepEqual(addedTags(before, { ...before, place: 'Львів', photographer: '' }),
    { people: [], photographer: undefined, place: 'Львів', groups: [], albums: [] })
})

test('a merged person keeps the latest place of the old names, once', () => {
  const usage = { ...noUsage(), people: ['Яна', 'Оля', 'Марія', 'Ольга'], photographers: ['Ольга'] }
  const renamed = renameUsedPerson(usage, ['оля', 'Ольга'], 'Ольга К.')
  assert.deepEqual(renamed.people, ['Яна', 'Ольга К.', 'Марія'])
  assert.deepEqual(renamed.photographers, ['Ольга К.'])
})

test('a damaged stored history starts over instead of failing', () => {
  assert.deepEqual(parseUsage(null), noUsage())
  assert.deepEqual(parseUsage('{"people":['), noUsage())
  assert.deepEqual(parseUsage('null'), noUsage())
  assert.deepEqual(parseUsage('{"people":["Олег",3,""],"places":"Київ"}'), { ...noUsage(), people: ['Олег'] })
  const usage = recordUse(noUsage(), { people: ['Олег'], albums: ['Літо'] })
  assert.deepEqual(parseUsage(JSON.stringify(usage)), usage)
})
