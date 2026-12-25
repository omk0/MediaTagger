import type { SearchRequest } from '../api/client'
import type { GalleryAnchor } from './galleryLayout'
import { folderKey } from './library.ts'

/** A search as it was asked, wherever the library is by now. */
export type Search = Omit<SearchRequest, 'rootPath' | 'rootPaths'>

/** What the window shows. An empty folder is the whole library. */
export interface Place { tab: number; folder: string; search: Search | null }

export interface TrailEntry {
  /** Kept in the browser's own history entry, which is how the two are matched. */
  id: number
  place: Place
  /** The viewer that is open over the place. */
  viewer?: string
  /** Where the gallery was scrolled to when it was left. */
  spot?: GalleryAnchor | null
}

/** The browser's history as far as it is this app's: the browser does not tell what is in it. */
export interface Trail { entries: TrailEntry[]; at: number }

export function samePlace(a: Place, b: Place): boolean {
  return a.tab === b.tab && sameFiles(a, b)
}

/** Whether the gallery lists the same files for both. */
export function sameFiles(a: Place, b: Place): boolean {
  return folderKey(a.folder) === folderKey(b.folder) && JSON.stringify(a.search) === JSON.stringify(b.search)
}

/** One step further. What was ahead is gone, as in the browser. */
export function pushed({ entries, at }: Trail, place: Place, viewer?: string): Trail {
  const id = entries.reduce((max, entry) => Math.max(max, entry.id), 0) + 1
  return { entries: [...entries.slice(0, at + 1), { id, place, viewer }], at: at + 1 }
}

/** The entry on screen changed in place. */
export function amended(trail: Trail, change: Partial<TrailEntry>): Trail {
  return { ...trail, entries: trail.entries.map((entry, i) => (i === trail.at ? { ...entry, ...change } : entry)) }
}

/** Folders were renamed, moved or hidden, so every step leads to where they are now. */
export function withFolders(trail: Trail, newPath: (folder: string) => string): Trail {
  return {
    ...trail,
    entries: trail.entries.map(entry => (entry.place.folder
      ? { ...entry, place: { ...entry.place, folder: newPath(entry.place.folder) } }
      : entry))
  }
}
