import type { MediaFile } from '../api/client'

/** Drops a trailing separator so the same folder is not stored two ways. */
export function normalizeFolder(path: string): string {
  return path.replace(/[\\/]+$/, '')
}

/**
 * Windows treats paths case-insensitively and ignores a trailing separator, so one
 * folder can arrive as several different strings — the picker returns the on-disk
 * casing, while a remembered entry may have another. Compared raw, reopening a
 * folder appended a second copy instead of finding the existing one.
 */
export function folderKey(path: string): string {
  return normalizeFolder(path).replace(/\//g, '\\').toLowerCase()
}

/** Whether a path is the folder itself or anything below it. */
export function isInside(path: string, folder: string): boolean {
  const key = folderKey(path)
  const parent = folderKey(folder)
  return key === parent || key.startsWith(parent + '\\')
}

export function folderName(path: string): string {
  return normalizeFolder(path).split(/[\\/]/).pop() || path
}

/** The folders in order, each once, however it was written. */
export function uniqueFolders(paths: (string | undefined)[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const path of paths) {
    const folder = normalizeFolder(path ?? '')
    if (!folder || seen.has(folderKey(folder))) continue
    seen.add(folderKey(folder))
    result.push(folder)
  }
  return result
}

/** The folders to read for everything below them: one inside another comes along with it. */
export function outerFolders(folders: string[]): string[] {
  return folders.filter(folder => !folders.some(other =>
    folderKey(other) !== folderKey(folder) && isInside(folder, other)))
}

/** What the gallery lists: a folder, or with `folder` empty the whole library. */
export function isListed(path: string, folder: string, roots: string[], recursive: boolean): boolean {
  const parent = path.replace(/[\\/][^\\/]+$/, '')
  return (folder ? [folder] : roots).some(place =>
    (recursive ? isInside(parent, place) : folderKey(parent) === folderKey(place)))
}

/**
 * Listings of several library folders as one, each file once. A path relative to its own
 * folder says nothing next to those of another, so it starts with the folder's name;
 * otherwise "2021" of one and "2021" of the other would be one group.
 */
export function mergeListings(listings: MediaFile[][], roots: string[]): MediaFile[] {
  if (roots.length < 2) return listings.flat()
  const names = roots.map(folderName)
  const places = roots
    .map((root, i) => ({
      prefix: folderKey(root) + '\\',
      length: normalizeFolder(root).length,
      // Two folders of the same name are told apart by the whole path.
      name: names.filter(name => name.toLowerCase() === names[i].toLowerCase()).length > 1 ? normalizeFolder(root) : names[i]
    }))
    // The nearest folder names a file that is inside two of them.
    .sort((a, b) => b.length - a.length)

  const seen = new Set<string>()
  const result: MediaFile[] = []
  for (const file of listings.flat()) {
    const key = folderKey(file.filePath)
    if (seen.has(key)) continue
    seen.add(key)
    const place = places.find(p => key.startsWith(p.prefix))
    result.push(place ? { ...file, relativePath: place.name + file.filePath.slice(place.length) } : file)
  }
  return result
}
