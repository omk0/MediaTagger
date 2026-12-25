import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { GalleryAnchor } from '../utils/galleryLayout'
import { Place, Trail, TrailEntry, amended, pushed, samePlace, withFolders } from '../utils/trail'

/**
 * The way back and forward through the app. Every place and every opened photo is an entry of
 * the browser's own history, so whatever goes back there does here too: the side buttons of a
 * mouse, Alt+arrows, a phone's back button or its swipe from the edge.
 */

// The browser keeps its history when the page is reloaded; this keeps ours beside it.
const TRAIL_KEY = 'mediatagger.trail'
const HOME: Place = { tab: 0, folder: '', search: null }

const idOf = (state: unknown) => (state as { trail?: number } | null)?.trail
const mark = (id: number) => ({ trail: id })

let trail = start()
const listeners = new Set<() => void>()

// What each viewer entry had open. The file objects are of this page only and are not saved.
const opened = new Map<number, unknown>()
const viewers = new Map<string, (value: unknown) => void>()
const openViewers = new Set<string>()

let page: { leave: () => GalleryAnchor | null | undefined; restore: (entry: TrailEntry) => void } | null = null
let visited = false
// The step now on its way was made by the app, not the user, so no dialog stands in its way.
let ours = false

function start(): Trail {
  let saved: Trail = { entries: [], at: -1 }
  try { saved = JSON.parse(sessionStorage.getItem(TRAIL_KEY) ?? '') as Trail } catch { /* the first page of this tab */ }
  const at = saved.entries.findIndex(entry => entry.id === idOf(window.history.state))
  // Reloaded, the page has no photo open.
  if (at !== -1) return amended({ ...saved, at }, { viewer: undefined })
  const next = pushed(saved, HOME)
  window.history.replaceState(mark(next.entries[next.at].id), '')
  return next
}

function keep(next: Trail) {
  trail = next
  try { sessionStorage.setItem(TRAIL_KEY, JSON.stringify(trail)) } catch { /* it lasts for this page */ }
  listeners.forEach(listener => listener())
}

const current = () => trail.entries[trail.at]

function push(place: Place, viewer?: string) {
  keep(pushed(trail, place, viewer))
  window.history.pushState(mark(current().id), '')
}

/** The dialog, menu or drawer on top, if one is open. A closed one that stays mounted is hidden. */
function openModal(): Element | undefined {
  return Array.from(document.querySelectorAll('.MuiModal-root:not(.MuiModal-hidden)')).pop()
}

window.addEventListener('popstate', event => {
  const to = trail.entries.findIndex(entry => entry.id === idOf(event.state))
  const step = to - trail.at
  // Zero is a step just taken back, below.
  if (to === -1 || step === 0) return

  const modal = ours ? undefined : openModal()
  if (modal) {
    // The page under a dialog must not change. Back closes the dialog the way Escape does,
    // so one that is busy, or asks first, still has its say.
    window.history.go(-step)
    if (step < 0) modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    return
  }

  const from = current()
  const asked = !ours
  ours = false
  const spot = page?.leave()
  keep({ ...(spot === undefined ? trail : amended(trail, { spot })), at: to })
  const entry = current()
  const shown = entry.viewer ? opened.get(entry.id) ?? null : null

  // The photo that was open there is gone, so the step would look like nothing happened.
  const next = to + Math.sign(step)
  if (asked && !shown && !openViewers.size && samePlace(from.place, entry.place) && trail.entries[next]) {
    ours = true
    window.history.go(Math.sign(step))
    return
  }
  page?.restore(entry)
  viewers.forEach((show, name) => show(name === entry.viewer ? shown : null))
})

// A browser has these keys of its own; the desktop window does not. Handled here in both, and
// before anyone else: the arrows alone step through the photos of the viewer.
const mac = /Mac|iPhone|iPad/.test(navigator.platform)
window.addEventListener('keydown', event => {
  const { altKey, ctrlKey, metaKey, shiftKey, code } = event
  if (shiftKey || ctrlKey || (mac ? altKey || !metaKey : metaKey || !altKey)) return
  const step = code === (mac ? 'BracketLeft' : 'ArrowLeft') ? -1 : code === (mac ? 'BracketRight' : 'ArrowRight') ? 1 : 0
  if (!step) return
  event.preventDefault()
  event.stopPropagation()
  if (!event.repeat) window.history.go(step)
}, true)

/** Folders are somewhere else now. The step on screen follows them too, so it is not a new one. */
export function redirectFolders(newPath: (folder: string) => string) {
  keep(withFolders(trail, newPath))
}

/** Files were renamed or deleted, so going back must not open them as they were. */
export function forgetOpened() {
  opened.clear()
}

/** Whether this is still the step on screen, for whoever had to wait for its files. */
export function isCurrentStep(id: number) {
  return current().id === id
}

export function goBack() { window.history.back() }
export function goForward() { window.history.forward() }

export function useCanGo(): { back: boolean; forward: boolean } {
  const now = useSyncExternalStore(
    listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
    () => trail)
  return { back: now.at > 0, forward: now.at < now.entries.length - 1 }
}

/**
 * Makes an open viewer a step of its own: back closes it, forward opens it again. `value` is all
 * it takes to open it, or null while it is closed.
 */
export function useViewerHistory<T>(name: string, value: T | null, show: (value: T | null) => void) {
  const latest = useRef(show)
  latest.current = show
  useEffect(() => {
    viewers.set(name, next => latest.current(next as T | null))
    return () => { viewers.delete(name) }
  }, [name])

  useEffect(() => {
    if (value !== null) {
      openViewers.add(name)
      if (current().viewer !== name) push(current().place, name)
      opened.set(current().id, value)
      return
    }
    if (!openViewers.delete(name)) return
    // Closed by its own button it is a step back, unless the same click also led to another
    // place: that one is a step forward, and the photo is where back leads from it.
    queueMicrotask(() => {
      if (current().viewer !== name || openViewers.has(name)) return
      ours = true
      window.history.back()
    })
  }, [name, value])
}

/**
 * Records where the app is and takes it back there.
 * `leave` answers with the scroll position to remember, or undefined when there is none to trust.
 */
export function usePlaceHistory(
  place: Place, leave: () => GalleryAnchor | null | undefined, restore: (entry: TrailEntry) => void
) {
  const latest = useRef({ leave, restore })
  useEffect(() => {
    page = { leave: () => latest.current.leave(), restore: entry => latest.current.restore(entry) }
    return () => { page = null }
  }, [])

  const { tab, folder, search } = place
  useEffect(() => {
    const next = { tab, folder, search }
    const first = !visited
    visited = true
    if (samePlace(current().place, next)) return
    // The page opens at home, whatever the entry had before a reload. And a file moved while
    // it is open takes the gallery along, which is not a step of the user's.
    if (first || (current().viewer && openViewers.has(current().viewer!))) {
      keep(amended(trail, { place: next }))
      return
    }
    const spot = latest.current.leave()
    if (spot !== undefined) keep(amended(trail, { spot }))
    push(next)
  }, [tab, folder, search])

  // Only now: the effect above asks about the place being left, and in this render its files
  // are already on their way out.
  useEffect(() => { latest.current = { leave, restore } })
}
