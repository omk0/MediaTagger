import test from 'node:test'
import assert from 'node:assert/strict'
import type { FileTags } from '../api/client'
import { groupsOn, TagWrites } from './tagWrites.ts'

const tags = (people: string[], groups: string[] = []): FileTags => ({ people, groups, albums: [], place: '', notes: '' })
const settle = () => new Promise(resolve => setImmediate(resolve))

/** A server that answers only when told to, so writes can be caught halfway. */
function server() {
  const calls: { path: string; tags: FileTags; answer: (groups?: string[]) => void; fail: () => void }[] = []
  const writes = new TagWrites((path, sent) => new Promise((resolve, reject) => {
    calls.push({ path, tags: sent, answer: (groups = []) => resolve(groups), fail: () => reject(new Error('down')) })
  }))
  return { calls, writes }
}

test('a second write waits for the first, so the older never lands last', async () => {
  const { calls, writes } = server()
  const first = writes.send(writes.promise('a', tags(['Олег'])))
  const second = writes.send(writes.promise('a', tags(['Олег', 'Марія'])))
  assert.equal(calls.length, 1, 'the first starts right away and alone')
  calls[0].answer()
  await first
  await settle()
  assert.deepEqual(calls.map(c => c.tags.people), [['Олег'], ['Олег', 'Марія']])
  calls[1].answer()
  await second
})

test('a failed write is reported and does not hold up the next', async () => {
  const { calls, writes } = server()
  const first = writes.send(writes.promise('a', tags(['Олег'])))
  const second = writes.send(writes.promise('b', tags(['Марія'])))
  calls[0].fail()
  await assert.rejects(first, /down/)
  await settle()
  calls[1].answer()
  assert.deepEqual(await second, [])
})

test('groups the rules added reach the writes still waiting for that file only', async () => {
  const { calls, writes } = server()
  const first = writes.send(writes.promise('a', tags(['Олег'])))
  const other = writes.send(writes.promise('b', tags(['Яна'])))
  const second = writes.send(writes.promise('a', tags(['Олег', 'Марія'], ['Друзі'])))
  const later = writes.promise('a', tags(['Олег', 'Марія', 'Іван']))
  calls[0].answer(["Сім'я"])
  assert.deepEqual(await first, ["Сім'я"])
  await settle()
  calls[1].answer()
  await other
  await settle()
  assert.deepEqual(calls[1].tags.groups, [])
  assert.deepEqual(calls[2].tags.groups, ['Друзі', "Сім'я"])
  assert.deepEqual(later.tags.groups, ["Сім'я"])
  calls[2].answer()
  await second
})

test('the promised tags of a file are known until its last write is settled', async () => {
  const { calls, writes } = server()
  const early = writes.promise('a', tags(['Олег']))
  const owed = writes.promise('a', tags(['Олег', 'Марія']), early)
  assert.deepEqual(writes.promised('a')?.people, ['Олег', 'Марія'])
  const sent = writes.send(owed)
  assert.deepEqual(writes.promised('a')?.people, ['Олег', 'Марія'])
  calls[0].answer()
  await sent
  assert.equal(writes.promised('a'), undefined)
})

test('a bulk add waits for the single write before it', async () => {
  const { calls, writes } = server()
  const order: string[] = []
  const single = writes.send(writes.promise('a', tags(['Олег']))).then(() => order.push('single'))
  const bulk = writes.inOrder(async () => { order.push('bulk') })
  await settle()
  assert.deepEqual(order, [])
  calls[0].answer()
  await Promise.all([single, bulk])
  assert.equal(calls.length, 1)
  assert.deepEqual([...order].sort(), ['bulk', 'single'])
})

test('groups the server took off do not come back with a write that was waiting', async () => {
  const { calls, writes } = server()
  const heard: unknown[] = []
  const stop = writes.onRegrouped(change => heard.push(change))
  const change = { added: { a: ['Колеги'] }, removed: { a: ['друзі'], c: ['Друзі'] } }
  const rules = writes.inOrder(async () => { await settle(); writes.regrouped(change) })
  const queued = writes.send(writes.promise('a', tags(['Олег'], ['Друзі', 'Робота'])))
  const other = writes.promise('b', tags(['Яна'], ['Друзі']))
  await rules
  await settle()
  assert.deepEqual(calls[0].tags.groups, ['Робота', 'Колеги'])
  assert.deepEqual(other.tags.groups, ['Друзі'])
  assert.deepEqual(heard, [change])
  calls[0].answer()
  await queued
  stop()
  writes.regrouped(change)
  assert.equal(heard.length, 1)
})

test('groups of a selection are listed once, the most common first', () => {
  const file = (filePath: string, groups: string[]) => ({ filePath, tags: tags([], groups) })
  assert.deepEqual(groupsOn([
    file('a', ['Робота', 'Друзі', 'друзі']), file('b', ['друзі ']), file('c', []), file('d', ['Дача', ' '])
  ]), [
    { name: 'Друзі', paths: ['a', 'b'] }, { name: 'Дача', paths: ['d'] }, { name: 'Робота', paths: ['a'] }
  ])
})
