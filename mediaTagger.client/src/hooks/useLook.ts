import { useSyncExternalStore } from 'react'
import { useMediaQuery } from '@mui/material'
import { LookChoice, parseLook } from '../utils/look'

const KEY = 'mediatagger.look'

function read(): LookChoice {
  try { return parseLook(localStorage.getItem(KEY)) } catch { return parseLook(null) }
}

// Kept in this browser, not in the server's settings: a phone and a desktop window
// may each look their own way.
let current = read()
const listeners = new Set<() => void>()

function show(next: LookChoice) {
  current = next
  listeners.forEach(listener => listener())
}

// Changed in another tab of the same browser.
window.addEventListener('storage', e => { if (e.key === KEY || e.key === null) show(read()) })

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useLook(): LookChoice {
  return useSyncExternalStore(subscribe, () => current)
}

/**
 * Whether an iOS look should be the Mac's of the same years: a mouse or a trackpad to point with,
 * and a window wider than a phone. A tablet is touched, and stays an iPad.
 */
export function useMacLayout(): boolean {
  const desktop = useMediaQuery('(min-width: 600px) and (hover: hover) and (pointer: fine)', { noSsr: true })
  return useLook().look !== 'standard' && desktop
}

export function setLook(patch: Partial<LookChoice>) {
  show({ ...current, ...patch })
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* private mode: it lasts for this page */ }
}
