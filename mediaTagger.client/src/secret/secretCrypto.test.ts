import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  WrongSecretError, answerChallenge, createVault, decryptStream, fromBase64, normalizePhrase, openMeta, unlock,
  unlockWithPhrase, wrapPassword
} from './secretCrypto.ts'

// Written by the server's own code: see Writes_the_fixture_for_the_client_when_asked in SecretTests.cs.
const fixture = JSON.parse(readFileSync(new URL('./secretFixture.json', import.meta.url), 'utf8'))
const fixtureKey = () => crypto.subtle.importKey(
  'pkcs8', fromBase64(fixture.privateKey), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt'])
// Slow on purpose (that is what the iterations are for), so the tests share one.
const made = createVault('пароль й 1')

const encryptFor = async (publicKey: string, text: string) => {
  const key = await crypto.subtle.importKey('spki', fromBase64(publicKey), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
  return Buffer.from(await crypto.subtle.encrypt('RSA-OAEP', key, new TextEncoder().encode(text))).toString('base64')
}

test('a new vault opens with its password and with its phrase, and with nothing else', async () => {
  const { vault, phrase } = await made
  assert.match(phrase, /^([A-HJ-NP-Z2-9]{4}-){5}[A-HJ-NP-Z2-9]{4}$/)
  const challenge = await encryptFor(vault.publicKey, 'mediatagger/challenge!')
  assert.equal(await answerChallenge(await unlock(vault, 'пароль й 1'), challenge), btoa('!'))
  assert.equal(await answerChallenge(await unlockWithPhrase(vault, phrase), challenge), btoa('!'))
  await assert.rejects(unlock(vault, 'пароль й 2'), WrongSecretError)
  await assert.rejects(unlockWithPhrase(vault, 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA'), WrongSecretError)
  await assert.rejects(unlock({ ...vault, password: undefined }, 'пароль й 1'), WrongSecretError)
})

test('the same letters typed another way are the same secret', async () => {
  const { vault, phrase } = await made
  assert.equal(normalizePhrase(' abcd-efgh  jklm\n'), 'ABCDEFGHJKLM')
  await unlockWithPhrase(vault, phrase.toLowerCase().replaceAll('-', ' '))
  await unlock(vault, 'пароль й 1'.normalize('NFD'))
})

test('a new password set with the phrase replaces the old one', async () => {
  const { vault, phrase } = await made
  const changed = { ...vault, password: await wrapPassword(vault, phrase, 'another one') }
  await unlock(changed, 'another one')
  await assert.rejects(unlock(changed, 'пароль й 1'), WrongSecretError)
  await assert.rejects(wrapPassword(vault, 'wrong', 'another one'), WrongSecretError)
})

test('what the server encrypts opens here', async () => {
  const { meta, fileKey } = await openMeta(await fixtureKey(), fixture.meta)
  assert.equal(meta.name, 'фото.jpg')
  assert.equal(meta.path, 'літо/фото.jpg')
  assert.deepEqual(meta.tags.people, ['Анна'])
  assert.deepEqual(meta.thumbs, ['480'])
  const plain = await decryptStream(fileKey, 'original', fromBase64(fixture.original).buffer)
  assert.deepEqual(plain, fromBase64(fixture.plain))
})

test('a stream that was changed, cut short or renamed does not open', async () => {
  const { fileKey } = await openMeta(await fixtureKey(), fixture.meta)
  const whole = fromBase64(fixture.original)
  const changed = whole.slice()
  changed[20] ^= 1
  await assert.rejects(decryptStream(fileKey, 'original', changed.buffer))
  // Exactly between two chunks of 64 bytes and their tags.
  await assert.rejects(decryptStream(fileKey, 'original', whole.slice(0, 8 + 2 * 80).buffer))
  await assert.rejects(decryptStream(fileKey, 'original', whole.slice(0, 8).buffer))
  await assert.rejects(decryptStream(fileKey, '480', whole.buffer))
})

test('a challenge is answered, and a photo key passed off as one is not', async () => {
  const key = await fixtureKey()
  assert.equal(fromBase64(await answerChallenge(key, fixture.challenge)).length, 32)
  await assert.rejects(answerChallenge(key, await encryptFor(fixture.publicKey, 'k'.repeat(32))))
})
