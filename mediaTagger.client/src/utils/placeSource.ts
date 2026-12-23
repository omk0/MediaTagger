import type { Coordinates, MediaFile, NearestPlace } from '../api/client'

/**
 * The last viewed file that knows where it was taken: places around it are offered for
 * files that do not. A copy, so it outlives the folder it was seen in and a restart.
 */
export interface PlaceSource {
  path: string
  name: string
  type: 'image' | 'video'
  at: Coordinates
  /** The place written on it; blank when there is none. */
  place: string
  /** When it was taken; blank when neither its tags, its EXIF nor its name say. */
  taken: string
}

const DAY_MS = 24 * 60 * 60 * 1000
const keyOf = (place: string) => place.trim().toLowerCase()

/** 0, 0 is what a camera with no fix writes, not a place in the ocean. */
function isPoint(at: Coordinates | null | undefined): at is Coordinates {
  return !!at && Number.isFinite(at.lat) && Number.isFinite(at.lng)
    && Math.abs(at.lat) <= 90 && Math.abs(at.lng) <= 180
    && (at.lat !== 0 || at.lng !== 0)
}

// The modified time is left out on purpose: for a file that came through a messenger it is
// when it was saved, and a gap counted from that would be wrong.
function takenAt(file: MediaFile): string {
  return file.tags.dateTaken ?? file.exif?.dateTaken ?? file.nameDate ?? ''
}

/** What to remember of a file; null for one the camera wrote no GPS to: EXIF, or a video's own. */
export function asPlaceSource(file: MediaFile): PlaceSource | null {
  if (!isPoint(file.exif?.gpsCoordinates)) return null
  // A pin moved by hand says better where the photo was taken than the GPS it corrects.
  const at = isPoint(file.tags.coordinates) ? file.tags.coordinates : file.exif!.gpsCoordinates!
  return {
    path: file.filePath, name: file.fileName, type: file.type,
    at: { lat: at.lat, lng: at.lng }, place: file.tags.place.trim(), taken: takenAt(file)
  }
}

const same = (a: PlaceSource, b: PlaceSource) =>
  a.path === b.path && a.name === b.name && a.type === b.type && a.place === b.place && a.taken === b.taken
  && a.at.lat === b.at.lat && a.at.lng === b.at.lng

/** The source once this file has been viewed. A file without GPS leaves it as it was. */
export function afterViewing(source: PlaceSource | null, file: MediaFile): PlaceSource | null {
  const next = asPlaceSource(file)
  if (!next || (source && same(source, next))) return source
  return next
}

/** The same source with its place, pin and date as the list has them now, if it is listed. */
export function refreshed(source: PlaceSource | null, files: MediaFile[]): PlaceSource | null {
  const file = source && files.find(f => f.filePath === source.path)
  return file ? afterViewing(source, file) : source
}

/** Reads back a stored source; anything malformed is no source. */
export function parsePlaceSource(stored: string | null): PlaceSource | null {
  try {
    const value = JSON.parse(stored ?? 'null') as Partial<PlaceSource> | null
    if (!value || typeof value.path !== 'string' || !isPoint(value.at)) return null
    const text = (part: unknown) => (typeof part === 'string' ? part : '')
    return {
      path: value.path, name: text(value.name), type: value.type === 'video' ? 'video' : 'image',
      at: { lat: value.at.lat, lng: value.at.lng }, place: text(value.place), taken: text(value.taken)
    }
  } catch {
    return null
  }
}

/** No coordinates of its own, so where it was taken can only be guessed. */
export function lacksCoordinates(file: MediaFile): boolean {
  return !file.tags.coordinates && !file.exif?.gpsCoordinates
}

/** A place offered from the source; distance is null for the one written on the source itself. */
export interface PlaceGuessOption { place: string; distance: number | null }

/** The source's own place first, then the closest others. */
export function guessedPlaces(source: PlaceSource, nearest: NearestPlace[], limit = 3): PlaceGuessOption[] {
  const own = keyOf(source.place)
  const others = nearest.filter(n => keyOf(n.place) !== own).map(({ place, distance }) => ({ place, distance }))
  return [...(own ? [{ place: source.place, distance: null }] : []), ...others].slice(0, limit)
}

/**
 * How long before (negative) or after the files the source was taken, in ms, by the file
 * furthest from it. Null when a date is unknown, or for less than a day.
 */
export function timeGap(source: PlaceSource, files: MediaFile[]): number | null {
  const from = new Date(source.taken).getTime()
  let widest = 0
  for (const file of files) {
    const gap = from - new Date(takenAt(file)).getTime()
    if (Math.abs(gap) > Math.abs(widest)) widest = gap
  }
  return Math.abs(widest) >= DAY_MS ? widest : null
}

/** "на 3 міс. раніше". Short units, which need no plural forms. */
export function describeGap(gap: number): string {
  const days = Math.floor(Math.abs(gap) / DAY_MS)
  const length = days < 60 ? `${days} дн.` : days < 730 ? `${Math.floor(days / 30.44)} міс.` : `${Math.floor(days / 365.25)} р.`
  return `на ${length} ${gap < 0 ? 'раніше' : 'пізніше'}`
}
