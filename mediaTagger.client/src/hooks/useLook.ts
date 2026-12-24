import { useSyncExternalStore } from 'react'
import { useMediaQuery } from '@mui/material'
import { LookChoice, isApple, parseLook, shownLook, viewportFor } from '../utils/look'

const KEY = 'mediatagger.look'

function read(): LookChoice {
  try { return parseLook(localStorage.getItem(KEY)) } catch { return parseLook(null) }
}

// Kept in this browser, not in the server's settings: a phone and a desktop window
// may each look their own way.
let current = read()
const systemDark = window.matchMedia('(prefers-color-scheme: dark)')
let shown = shownLook(current, systemDark.matches)
const listeners = new Set<() => void>()

function show(next: LookChoice) {
  current = next
  shown = shownLook(current, systemDark.matches)
  fitScreen()
  listeners.forEach(listener => listener())
}

function fitScreen() {
  const meta = document.querySelector('meta[name="viewport"]')
  const content = viewportFor(current.layout, Math.min(window.screen.width, window.screen.height))
  if (meta && meta.getAttribute('content') !== content) meta.setAttribute('content', content)
}

// Before the first render, so that a phone does not lay the page out twice.
fitScreen()

// The system may go dark in the evening with the page open.
systemDark.addEventListener('change', () => show(current))

// Changed in another tab of the same browser.
window.addEventListener('storage', e => { if (e.key === KEY || e.key === null) show(read()) })

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** With `dark` as it is on screen, also when that is up to the system. */
export function useLook(): LookChoice {
  return useSyncExternalStore(subscribe, () => shown)
}

/**
 * Whether an iOS look should be the Mac's of the same years: a mouse or a trackpad to point with,
 * and a window wider than a phone. A tablet is touched, and stays an iPad unless told otherwise.
 */
export function useMacLayout(): boolean {
  const wide = useMediaQuery('(min-width: 600px)', { noSsr: true })
  const pointed = useMediaQuery('(hover: hover) and (pointer: fine)', { noSsr: true })
  const { look, layout } = useLook()
  return isApple(look) && wide && (layout === 'auto' ? pointed : layout === 'desktop')
}

export function setLook(patch: Partial<LookChoice>) {
  show({ ...current, ...patch })
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* private mode: it lasts for this page */ }
}
