import type { FileTags } from '../api/client'

// The window's half of secret folders. The format is described in SecretCrypto.cs, which
// writes it; the password, the recovery phrase and the private key never leave this side.

/** A private key encrypted with AES-GCM under PBKDF2-SHA256 of a secret; all parts are base64. */
export interface WrappedKey { salt: string; iv: string; data: string; iterations: number }
export interface SecretVault {
  version: number
  keyId: string
  publicKey: string
  /** Absent in the copy a folder carries: that one opens with the recovery phrase only. */
  password?: WrappedKey | null
  recovery?: WrappedKey | null
}
export interface SecretMeta {
  name: string
  /** Where it was in the folder before it became secret. */
  path: string
  type: 'image' | 'video' | 'file'
  size: number
  modified: string
  taken?: string | null
  tags: FileTags
  /** Previews kept with it, out of 480, 160 and full. */
  thumbs: string[]
}

/** The password or the phrase does not open the vault. */
export class WrongSecretError extends Error {}

const ITERATIONS = 600_000
const MAX_CHUNK = 1 << 24
const TAG_BYTES = 16
const STREAM_HEADER_BYTES = 8
const CHALLENGE_PREFIX = 'mediatagger/challenge'
// Without the letters and digits that look alike, as in the access key. 24 of 32 make 120 bits.
const PHRASE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const PHRASE_LENGTH = 24
const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' }

type Bytes = Uint8Array<ArrayBuffer>

const utf8 = (text: string): Bytes => new TextEncoder().encode(text) as Bytes
const random = (length: number): Bytes => crypto.getRandomValues(new Uint8Array(length))

export function toBase64(bytes: Uint8Array): string {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text)
}

export function fromBase64(text: string): Bytes {
  return Uint8Array.from(atob(text), c => c.charCodeAt(0))
}

function createPhrase(): string {
  const letters = Array.from(random(PHRASE_LENGTH), byte => PHRASE_ALPHABET[byte % PHRASE_ALPHABET.length]).join('')
  return letters.match(/.{4}/g)!.join('-')
}

/** Typed in lower case, with spaces or without dashes, it is the same phrase. */
export function normalizePhrase(phrase: string): string {
  return phrase.toUpperCase().replace(/[\s-]/g, '')
}

// One letter can be typed as one character or as two (й), depending on the keyboard.
const normalizePassword = (password: string) => password.normalize('NFC')

async function keyFrom(secret: string, salt: Bytes, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', utf8(secret), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

async function wrap(privateKey: ArrayBuffer, secret: string): Promise<WrappedKey> {
  const salt = random(16)
  const iv = random(12)
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(secret, salt, ITERATIONS), privateKey)
  return { salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(data)), iterations: ITERATIONS }
}

async function unwrap(wrapped: WrappedKey | null | undefined, secret: string): Promise<ArrayBuffer> {
  if (!wrapped) throw new WrongSecretError()
  const key = await keyFrom(secret, fromBase64(wrapped.salt), wrapped.iterations)
  try {
    return await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(wrapped.iv) }, key, fromBase64(wrapped.data))
  } catch {
    throw new WrongSecretError()
  }
}

// Not extractable: once imported, nothing on the page can read the key back out.
const importPrivate = (pkcs8: ArrayBuffer) => crypto.subtle.importKey('pkcs8', pkcs8, RSA, false, ['decrypt'])

/** A new key pair, and the phrase that opens it when the password is forgotten. The phrase is not kept anywhere. */
export async function createVault(password: string): Promise<{ vault: SecretVault; phrase: string }> {
  const pair = await crypto.subtle.generateKey(
    { ...RSA, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt'])
  const publicKey = await crypto.subtle.exportKey('spki', pair.publicKey)
  const privateKey = await crypto.subtle.exportKey('pkcs8', pair.privateKey)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', publicKey))
  const phrase = createPhrase()
  return {
    phrase,
    vault: {
      version: 1,
      keyId: Array.from(hash.slice(0, 16), byte => byte.toString(16).padStart(2, '0')).join(''),
      publicKey: toBase64(new Uint8Array(publicKey)),
      password: await wrap(privateKey, normalizePassword(password)),
      recovery: await wrap(privateKey, normalizePhrase(phrase))
    }
  }
}

/** The private key; throws WrongSecretError for a wrong password. */
export async function unlock(vault: SecretVault, password: string): Promise<CryptoKey> {
  return importPrivate(await unwrap(vault.password, normalizePassword(password)))
}

export async function unlockWithPhrase(vault: SecretVault, phrase: string): Promise<CryptoKey> {
  return importPrivate(await unwrap(vault.recovery, normalizePhrase(phrase)))
}

/** The private key wrapped under a new password, for whoever has the phrase. */
export async function wrapPassword(vault: SecretVault, phrase: string, password: string): Promise<WrappedKey> {
  return wrap(await unwrap(vault.recovery, normalizePhrase(phrase)), normalizePassword(password))
}

/** Proves to the server that the private key is here. Anything but a challenge is left unanswered. */
export async function answerChallenge(key: CryptoKey, data: string): Promise<string> {
  const opened = new Uint8Array(await crypto.subtle.decrypt(RSA, key, fromBase64(data)))
  const prefix = utf8(CHALLENGE_PREFIX)
  // Without this the server could pass a photo's key off as a challenge, and be handed it.
  if (!prefix.every((byte, i) => opened[i] === byte)) throw new Error('Not a challenge')
  return toBase64(opened.slice(prefix.length))
}

function expectMagic(bytes: Uint8Array, magic: string) {
  if (String.fromCharCode(...bytes.slice(0, magic.length)) !== magic) throw new Error(`Not a ${magic} file`)
}

async function subKey(fileKey: CryptoKey, kind: string): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8(`mediatagger/${kind}`) },
    fileKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt'])
}

/** What a file is, and the key to its streams. */
export async function openMeta(key: CryptoKey, sealed: string): Promise<{ fileKey: CryptoKey; meta: SecretMeta }> {
  const bytes = fromBase64(sealed)
  expectMagic(bytes, 'MTM1')
  const bodyAt = 6 + new DataView(bytes.buffer).getUint16(4)
  const raw = await crypto.subtle.decrypt(RSA, key, bytes.slice(6, bodyAt))
  const fileKey = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey'])
  const json = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(12) }, await subKey(fileKey, 'meta'), bytes.slice(bodyAt))
  return { fileKey, meta: JSON.parse(new TextDecoder().decode(json)) }
}

/** Decrypts a whole stream; throws when any of it was changed, moved or cut off. */
export async function decryptStream(fileKey: CryptoKey, kind: string, data: ArrayBuffer): Promise<Bytes> {
  const bytes = new Uint8Array(data)
  expectMagic(bytes, 'MTX1')
  const chunk = new DataView(data).getUint32(4)
  if (chunk === 0 || chunk > MAX_CHUNK) throw new Error('Wrong chunk size')

  const key = await subKey(fileKey, kind)
  const iv = new Uint8Array(12)
  const parts: Bytes[] = []
  let at = STREAM_HEADER_BYTES
  for (let index = 0; ; index++) {
    const end = Math.min(at + chunk + TAG_BYTES, bytes.length)
    const last = end === bytes.length
    new DataView(iv.buffer).setUint32(8, index)
    parts.push(new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: new Uint8Array([last ? 1 : 0]) }, key, bytes.subarray(at, end))))
    if (last) break
    at = end
  }

  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) { result.set(part, offset); offset += part.length }
  return result
}
