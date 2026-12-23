import { useMemo, useSyncExternalStore } from 'react'
import { API_ORIGIN } from '../api/client'
import {
  TAG_KINDS, TagKind, TagSort, TagUsage, UsedTags, orderTags, parseUsage, recordUse, renameUsedPerson
} from '../utils/tagOrder'

/**
 * Which tags were used last, and how the dropdowns sort. Kept in this browser: every
 * device and every person at one has an order of their own, and any version of the API will
 * do. The history is per API, since another server is another library with other people.
 */
const USAGE_KEY = `mediatagger.tagUsage:${API_ORIGIN}`
const SORT_KEY = 'mediatagger.tagSort'

function read(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}

function store(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* private mode: it lasts for this page */ }
}

const asSort = (stored: string | null): TagSort => (stored === 'alphabet' ? 'alphabet' : 'recent')

let usage = parseUsage(read(USAGE_KEY))
let sort = asSort(read(SORT_KEY))
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())

// Another window of the app on this device.
window.addEventListener('storage', e => {
  if (e.key === USAGE_KEY) usage = parseUsage(e.newValue)
  else if (e.key === SORT_KEY) sort = asSort(e.newValue)
  else return
  notify()
})

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function saveUsage(next: TagUsage) {
  if (TAG_KINDS.every(kind => next[kind] === usage[kind])) return
  usage = next
  store(USAGE_KEY, JSON.stringify(next))
  notify()
}

/** Tags the user has just applied; they lead the dropdowns from now on. */
export function noteTagsUsed(applied: UsedTags) {
  saveUsage(recordUse(usage, applied))
}

export function notePersonRenamed(from: string[], to: string) {
  saveUsage(renameUsedPerson(usage, from, to))
}

export function setTagSort(next: TagSort) {
  sort = next
  store(SORT_KEY, next)
  notify()
}

/** One choice for all the dropdowns. */
export function useTagSort(): TagSort {
  return useSyncExternalStore(subscribe, () => sort)
}

export function useTagUsage(): TagUsage {
  return useSyncExternalStore(subscribe, () => usage)
}

/** The options in the chosen order, going by `used` where the live history should not move them. */
export function useOrderedTags(kind: TagKind, options: string[], used?: string[]): string[] {
  const live = useTagUsage()[kind]
  const by = used ?? live
  const chosen = useTagSort()
  return useMemo(() => orderTags(options, by, chosen), [options, by, chosen])
}
