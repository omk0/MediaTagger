import { useEffect, useSyncExternalStore } from 'react'
import { API_ORIGIN, MediaFile } from '../api/client'
import { PlaceSource, afterViewing, parsePlaceSource, refreshed } from '../utils/placeSource'

/**
 * The last viewed file with GPS. Kept in this browser and per API, as the tag history is:
 * tagging carried on the next day starts from the photo it stopped at.
 */
const SOURCE_KEY = `mediatagger.placeSource:${API_ORIGIN}`

function read(): PlaceSource | null {
  try { return parsePlaceSource(localStorage.getItem(SOURCE_KEY)) } catch { return null }
}

let source = read()
const listeners = new Set<() => void>()

function keep(next: PlaceSource | null) {
  if (next === source) return
  source = next
  try { localStorage.setItem(SOURCE_KEY, JSON.stringify(next)) } catch { /* private mode: it lasts for this page */ }
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function usePlaceSource(): PlaceSource | null {
  return useSyncExternalStore(subscribe, () => source)
}

/**
 * Counts a file as viewed when it comes on screen, not when its tags change or when what
 * covered it closes: leaving the viewer must not bring back the photo selected before it.
 */
export function useNoteViewed(file: MediaFile | null) {
  useEffect(() => {
    if (file) keep(afterViewing(source, file))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file?.filePath])
}

/** Drops the remembered file when it is one of those made secret: its name and place are kept in the open. */
export function forgetPlaceSource(isHidden: (path: string) => boolean) {
  if (source && isHidden(source.path)) keep(null)
}

/** Follows the remembered file while it is listed, so a place written on it since is offered. */
export function useRefreshedPlaceSource(files: MediaFile[]) {
  useEffect(() => keep(refreshed(source, files)), [files])
}
