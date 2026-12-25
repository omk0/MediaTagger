import type { MediaFile } from '../api/client'

export const NONE_HIDDEN: ReadonlySet<string> = new Set()

const key = (album: string) => album.trim().toLowerCase()

export function isHiddenAlbum(album: string, hidden: string[] | undefined): boolean {
  return !!hidden?.some(name => key(name) === key(album))
}

/** The paths of files in at least one hidden album, whatever other albums they are in. */
export function hiddenFiles(files: MediaFile[], hidden: string[] | undefined): ReadonlySet<string> {
  if (!hidden?.length) return NONE_HIDDEN
  const names = new Set(hidden.map(key))
  return new Set(files.filter(f => f.tags.albums.some(album => names.has(key(album)))).map(f => f.filePath))
}
