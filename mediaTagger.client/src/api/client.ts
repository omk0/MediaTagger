import axios, { AxiosResponse } from 'axios'
import {
  FeatureId, FEATURE_UNSUPPORTED, TagsWriteResult, asWriteResult, featureForUrl, offeredFeatures, supports
} from '../features'
import type { UploadResult } from '../utils/upload'

import type { SecretVault, WrappedKey } from '../secret/secretCrypto'

export { FEATURES, FEATURE_UNSUPPORTED } from '../features'
export type { FeatureId, TagsWriteResult } from '../features'

/** The built page over http(s) was served by the API itself (a phone or tablet browser), so the API is wherever the page is. */
function servingOrigin(): string | undefined {
  if (!import.meta.env.PROD || typeof window === 'undefined') return undefined
  const { protocol, origin } = window.location
  return protocol === 'http:' || protocol === 'https:' ? origin : undefined
}

// Where the UI calls the API. Electron's runtime value wins (a packaged app
// pointed at a NAS), then the API that served this page, then the Vite env,
// then this machine.
export const API_ORIGIN: string = (
  (typeof window !== 'undefined' ? window.electronAPI?.apiOrigin : undefined) ||
  servingOrigin() ||
  import.meta.env.MEDIATAGGER_API_URL ||
  import.meta.env.VITE_API_ORIGIN ||
  'http://localhost:5001'
).replace(/\/$/, '')

function apiHostIsLocal(origin: string): boolean {
  try {
    const host = new URL(origin).hostname
    return host === 'localhost' || host === '127.0.0.1' || host === '::1'
  } catch {
    return true
  }
}

/** False when MEDIATAGGER_API_URL (or the Electron override) points at another machine. */
export const apiIsLocal = apiHostIsLocal(API_ORIGIN)

/**
 * The API on this machine over plain HTTP never asks for a key. Over HTTPS it is also
 * listening on the network, and then even localhost has to present the key.
 */
export const apiIsOpen = apiIsLocal && API_ORIGIN.startsWith('http:')

const api = axios.create({ baseURL: `${API_ORIGIN}/api` })

const accessKeyName = `mediatagger.accessKey:${API_ORIGIN}`

function readStoredKey(): string {
  try { return localStorage.getItem(accessKeyName)?.trim() ?? '' } catch { return '' }
}

function writeStoredKey(key: string) {
  try {
    const trimmed = key.trim()
    if (trimmed) localStorage.setItem(accessKeyName, trimmed)
    else localStorage.removeItem(accessKeyName)
  } catch { /* private mode: the key lasts for this page only if we kept it, and we don't */ }
}

export function readAccessKey(): string {
  return readStoredKey()
}

// img and video URLs cannot carry a header. The key is added when the URL is built,
// which is at render time, so a key entered later is picked up on the next paint.
function withAccessKey(url: string): string {
  const key = readStoredKey()
  if (!key) return url
  const join = url.includes('?') ? '&' : '?'
  return `${url}${join}access_key=${encodeURIComponent(key)}`
}

/** Picks one frame of a video; photos (no time) get nothing. */
function frameParam(time?: number | null): string {
  return time == null ? '' : `&t=${time.toFixed(3)}`
}

const accessDenied = new Set<() => void>()

/** Fired when a network API rejects the saved key. Plain-HTTP localhost never does this. */
export function onAccessDenied(listener: () => void): () => void {
  accessDenied.add(listener)
  return () => accessDenied.delete(listener)
}

api.interceptors.request.use(config => {
  const key = readStoredKey()
  if (key) config.headers['X-MediaTagger-Key'] = key
  return config
})

api.interceptors.response.use(response => response, error => {
  if (!apiIsOpen && axios.isAxiosError(error) && error.response?.status === 401)
    accessDenied.forEach(listener => listener())
  if (axios.isAxiosError(error) && error.response?.status === 404) {
    const feature = featureForUrl(error.config?.url ?? '')
    // A missing route for a feature this server did not offer is not an empty result.
    if (feature && supports(offeredFeaturesState(), feature) === false)
      return Promise.reject(Object.assign(new Error(FEATURE_UNSUPPORTED), { featureUnsupported: feature }))
  }
  return Promise.reject(error)
})

export type ServerReach = 'open' | 'locked' | 'down'

// null until /health answers. An older API answers without `features`, which is an empty offer.
let offered: Set<string> | null = null
const featureListeners = new Set<() => void>()

function offeredFeaturesState(): Set<string> | null {
  return offered
}

function noteHealth(body: unknown) {
  offered = offeredFeatures(body)
  featureListeners.forEach(listener => listener())
}

export function onFeatures(listener: () => void): () => void {
  featureListeners.add(listener)
  return () => featureListeners.delete(listener)
}

export function featureSupported(id: FeatureId): boolean | null {
  return supports(offered, id)
}

/** `/health` is open on purpose, so the window can tell "needs a key" from "nothing is listening". */
export async function checkServer(): Promise<ServerReach> {
  try {
    const res = await axios.get(`${API_ORIGIN}/health`, { timeout: 5000 })
    noteHealth(res.data)
    return res.data?.auth === true ? 'locked' : 'open'
  } catch {
    return 'down'
  }
}

export async function unlockServer(key: string): Promise<'ok' | 'rejected' | 'down'> {
  writeStoredKey(key)
  try {
    await api.get('/settings')
    return 'ok'
  } catch (error) {
    writeStoredKey('')
    if (axios.isAxiosError(error) && error.response?.status === 401) return 'rejected'
    return 'down'
  }
}

export interface Coordinates { lat: number; lng: number }
export interface FileTags {
  people: string[]
  /**
   * Who took the photo: there, but not in the frame. Null or absent means never set,
   * so the default photographer is offered; blank means nobody on purpose.
   */
  photographer?: string | null
  place: string; groups: string[]
  albums: string[]; coordinates?: Coordinates; notes: string
  dateTaken?: string
  /**
   * Marked as a favorite; absent means not. Only mediaApi.setFavorite changes it: a whole
   * tags write keeps what the server has, whatever this says.
   */
  favorite?: boolean
}
export interface ExifData {
  gpsCoordinates?: Coordinates; dateTaken?: string; camera?: string
}
export interface MediaFile {
  fileName: string; filePath: string; relativePath: string
  type: 'image' | 'video'; size: number; modified: string
  tags: FileTags; exif?: ExifData
  /**
   * The date in the file's name (IMG_20191006_142317), sent only when its metadata has
   * none. Never saved to the tags; absent from an older API, which leaves the modified time.
   */
  nameDate?: string
  /**
   * Pixels as shown, rotation applied. Absent while the server does not know them (see
   * mediaApi.pictureSizes), and always from an API without the `picture-sizes` feature.
   */
  width?: number; height?: number
}
/** What changed on a photo turned on disk; the size is left out when it cannot be read. */
export interface RotatedFile { filePath: string; size: number; modified: string; width?: number; height?: number }
/** missing, unsupported (cannot be turned without loss), secret, or io (busy, read-only). */
export interface RotateResult { rotated: RotatedFile[]; failed: { filePath: string; code: string }[] }
/** A file's size, for the ones listed without it. */
export interface PictureSize { filePath: string; width: number; height: number }
export interface FolderNode {
  name: string; path: string; children: FolderNode[]
  /** Encrypted: nothing in it is listed anywhere but in secretApi.items. */
  secret?: boolean
}
export interface AllTagsResponse { people: string[]; groups: string[]; albums: string[]; places: string[] }
export interface SearchRequest {
  query?: string; people?: string[]; place?: string
  albums?: string[]; groups?: string[]; rootPath: string
  rootPaths?: string[]
  /** True keeps only favorites. An API without the `favorites` feature ignores it. */
  favorite?: boolean
}
export interface AlbumStat  { name: string; count: number; coverPath?: string }
export interface PersonStat { name: string; count: number; coverPath?: string }
export interface PlaceStat  { name: string; count: number; coverPath?: string }
export interface GroupStat  { name: string; count: number; coverPath?: string }
/** How many favorites there are, with the latest of them as the cover. */
export interface FavoritesStat { count: number; coverPath?: string | null }
export interface LibraryStats {
  albums: AlbumStat[]; people: PersonStat[]
  places: PlaceStat[]; groups: GroupStat[]
  /** Absent from an API without the `favorites` feature. */
  favorites?: FavoritesStat
}
/** How the face scan looks at videos: skip them, cover frame only, frames across the clip, or more of them. */
export type VideoFaceMode = 'Off' | 'Cover' | 'Frames' | 'Detailed'
export interface AppSettings {
  defaultFolder: string; recentFolders: string[]; libraryFolders?: string[]
  videoFaces?: VideoFaceMode
  /** CPU threads for the face scan; 0 or absent lets the server pick. */
  faceThreads?: number
  faceGpu?: boolean
  /** Offered as the photographer on photos that never had one set. */
  defaultPhotographer?: string
  /** A click beside the picture closes the viewer. */
  closeViewerOnOutsideClick?: boolean
  /** Double-click in the gallery opens the photo on the whole screen. Absent means on. */
  doubleClickFullscreen?: boolean
  /** Ctrl+C in the viewer copies the open photo. Absent means on. */
  copyPhotoOnCtrlC?: boolean
  /** An open folder is sorted and grouped apart from the gallery of all folders. Absent means on. */
  separateSorting?: boolean
  /** The app starts with the newest photos in view when they are not first in the list. */
  openAtNewest?: boolean
  /** Disk the preview cache may use, in GB; absent means the server's default. */
  thumbnailCacheGb?: number
  /** Days between automatic tag copies; 0 is never. Absent means the server's default. */
  backupEveryDays?: number
  /** Albums the gallery leaves out. Saving the settings does not change it, hideAlbum does. */
  hiddenAlbums?: string[]
}
/** What the face scan runs on. */
export interface FaceDeviceInfo {
  processorCount: number; autoThreads: number; threads: number
  gpuSupported: boolean; usingGpu: boolean; gpuError?: string | null
}
export interface ScanProgress {
  active: boolean
  processed: number
  total: number
  folder: string
}
export interface RenameResponse {
  path: string
  merged: boolean
  /** It went into a secret folder and is encrypted, so there is nothing at the path any more. */
  sealed?: boolean
  settings: AppSettings
}
export interface SortByDateResponse {
  moved: number
  skipped: number
  undated: number
  settings: AppSettings
}
/** How many of a rule's people have to be on the photo. */
export type GroupRuleMatch = 'Any' | 'All' | 'AtLeast'
/**
 * Adds a group to photos by who is on them, whenever the people or the place on a photo
 * change. Rules only add: a group taken off by hand stays off until the people change.
 */
export interface GroupRule {
  id: string; group: string; enabled: boolean
  people: string[]; match: GroupRuleMatch
  /** For 'AtLeast': how many of the people it takes. */
  minCount: number
  /** Nobody but these people on the photo. */
  onlyThese: boolean
  /** When not empty, the photo's place has to contain one of these. */
  places: string[]
}
/**
 * Photos a rule describes, and how many of them do not have its group yet. losing are those
 * re-applying it would take a group off; unexplained have the group though no rule gives it
 * or is known to have added it, and keep it unless told otherwise. An API without groupRulesReapply sends neither.
 */
export interface GroupRuleCount {
  id: string; matches: number; missing: number; losing?: number; unexplained?: number
}
/** A dry run fills in the counts alone. */
export interface GroupRulesReapplyResult extends TagsWriteResult {
  removedGroups: Record<string, string[]>
  gaining: number
  losing: number
}

/** When a file was taken; null takes off a date set by hand, so the file goes by its own again. */
export interface FileDate { filePath: string; date: string | null }

export interface BulkTagsRequest {
  filePaths: string[]
  people: string[]
  groups: string[]
  albums: string[]
  place?: string
  photographer?: string
}

/** What a face scan goes over: new files, every file again, or a closer look where nobody was found. */
export type FaceScanKind = 'New' | 'All' | 'Deep'
export interface FaceScanStatus {
  available: boolean
  active: boolean
  kind: FaceScanKind
  root: string
  processed: number
  total: number
  /** A full rescan was stopped partway and can be carried on. */
  rescanPending: boolean
}
/** Files a full rescan (or what is left of one) and a deep look would each go over. */
export interface FaceScanPlan { all: number; deep: number; rescanPending: boolean }
/** Where a face is: a box relative (0..1) to the picture, and for a video the frame (seconds in) it is on. */
export interface FaceBox { x: number; y: number; w: number; h: number; time?: number | null }
/** A face in a file. Width/height are the pixels the box was measured on. */
export interface FaceSuggestion extends FaceBox {
  faceId: number; filePath: string; fileName: string; type: 'image' | 'video'
  width: number; height: number
  person: string; score: number
}
export interface PersonSuggestions { person: string; total: number; items: FaceSuggestion[] }
export interface LearnedPerson { name: string; faces: number; cover?: FaceSuggestion }
export interface FaceSuggestionsResponse {
  people: PersonSuggestions[]; learned: LearnedPerson[]; facesTotal: number
  /** A newer face model is being built; what is shown is a little behind. */
  building?: boolean
}
export interface FileFace extends FaceBox {
  faceId: number
  person?: string; suggestion?: string; score: number
}
export interface FileFacesResponse { width: number; height: number; faces: FileFace[] }
export interface FaceDecision { faceId: number; filePath: string; person: string }

export interface PlaceCandidate {
  place: string
  /** Share (0..1) of the nearby evidence pointing at this place. */
  confidence: number
  /** Metres to the closest photo already tagged with it. */
  distance: number
  support: number
  /** Clear winner with a tagged photo right there. */
  confident: boolean
}
/** A known place and the metres to its closest photo. */
export type NearestPlace = Pick<PlaceCandidate, 'place' | 'distance'>
export interface PlaceSuggestion {
  filePath: string; fileName: string; type: 'image' | 'video'
  place: string; confidence: number; distance: number; confident: boolean
  alternatives: string[]
}
export interface PlaceSuggestionGroup { place: string; items: PlaceSuggestion[] }
export interface PlaceSuggestionsResponse {
  places: PlaceSuggestionGroup[]; knownPlaces: number; unplaced: number
}

/** What the duplicate search is doing: 'Comparing' counts bytes, 'Looking' counts photos, 'Listing' has no total. */
export type DuplicatePhase = 'Idle' | 'Listing' | 'Comparing' | 'Looking'
export interface DuplicateScanStatus {
  active: boolean
  phase: DuplicatePhase
  processed: number
  total: number
  /** Goes up each time there is something new to fetch. */
  version: number
  error?: string | null
}
/** The same bytes, or one picture saved differently (a guess). */
export type DuplicateKind = 'Exact' | 'Similar'
/** What put the first file of a group ahead of the next one. */
export type DuplicateKeepReason = 'Resolution' | 'Tags' | 'Metadata' | 'Original' | 'Size' | 'Name' | 'None'
export interface DuplicateFile {
  file: MediaFile
  /** 0 when it could not be read. */
  width: number; height: number
  /** Files of a group with the same number are the same bytes. */
  content: number
}
/** Copies of one picture or video, the one worth keeping first. */
export interface DuplicateGroup { id: string; kind: DuplicateKind; reason: DuplicateKeepReason; files: DuplicateFile[] }
export interface DuplicateResults {
  /** Absent when these folders were not searched since the server started. */
  at?: string | null
  /** False until the photos were compared too; the exact copies are all there before that. */
  complete: boolean
  files: number; unreadable: number
  groups: DuplicateGroup[]
}
/** The copy that stays (absent when none does) and the ones about to be deleted. */
export interface DuplicateCleanup { filePath?: string; filePaths: string[] }

// Two preview sizes cover the whole app. Every view that shows a tile-sized picture
// asks for the same one, so it is made once and then comes out of the browser cache;
// the server cuts the small one from it rather than from the original.
export function asRoots(root: string | string[] | undefined | null): string[] {
  if (!root) return []
  return (Array.isArray(root) ? root : [root]).filter(Boolean)
}

function rootQuery(root: string | string[], extra?: Record<string, string | number | undefined>) {
  const params = new URLSearchParams()
  for (const path of asRoots(root)) params.append('rootPath', path)
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value !== undefined && value !== '') params.append(key, String(value))
    }
  }
  return params
}

// The viewer shows a photo this big until it is zoomed, and only then fetches the original.
export const VIEWER_SIZE = 2560
// A file smaller than this is shown as it is: a rendition would save little.
const ORIGINAL_BYTES_LIMIT = 1_500_000

/** HEIC cannot be shown by the browser, and a big JPEG is slow to fetch over a network; both get a screen-sized rendition. */
export function needsViewerRendition(file: { fileName: string; size: number }): boolean {
  return /\.hei[cf]$/i.test(file.fileName) || file.size > ORIGINAL_BYTES_LIMIT
}

export const THUMB_SIZE = 480
export const THUMB_SIZE_SMALL = 160

export interface RecapItem { filePath: string; fileName: string; type: 'image' | 'video'; taken: string }
export interface RecapGroup { id: string; title: string; count: number; items: RecapItem[] }

/** A tag write's answer, read the same from an API with group rules and from one without. */
function written(request: Promise<AxiosResponse<unknown>>): Promise<AxiosResponse<TagsWriteResult>> {
  return request.then(res => ({ ...res, data: asWriteResult(res.data) }))
}

// Photos turned since the page opened, with their new modified time. Covers and map pins
// know only a path, and the picture they show would otherwise stay the old way up.
const turned = new Map<string, string>()

export const mediaApi = {
  getFiles: (folderPath: string, recursive = false) =>
    api.get<MediaFile[]>('/media/files', { params: { folderPath, recursive } }),
  // Sizes of files listed without them; ones that cannot be measured are left out. Needs
  // the `picture-sizes` feature. Ask for a few hundred at a time: the server opens each file.
  pictureSizes: (filePaths: string[]) =>
    api.post<PictureSize[]>('/media/picture-sizes', { filePaths }),
  getFolderTree: (rootPath: string) =>
    api.get<FolderNode>('/media/folder-tree', { params: { rootPath } }),
  updateTags: (filePath: string, tags: FileTags) =>
    written(api.put('/media/tags', { filePath, tags })),
  // Adds tags across a selection; each file keeps its own notes, date and coordinates.
  bulkAddTags: (req: BulkTagsRequest) =>
    written(api.put('/media/tags/bulk', req)),
  // Takes groups off a selection; nothing else on the files changes. Needs the `remove-groups` feature.
  removeGroups: (filePaths: string[], groups: string[]) =>
    written(api.put('/media/tags/remove-groups', { filePaths, groups })),
  // Sets the date of each file; nothing else on them changes. Needs the `bulk-dates` feature.
  setDates: (files: FileDate[]) =>
    written(api.put('/media/dates', { files })),
  // Marks or unmarks favorites; nothing else on the files changes. Needs the `favorites` feature.
  setFavorite: (filePaths: string[], favorite: boolean) =>
    written(api.put('/media/favorite', { filePaths, favorite })),
  // Turns photos on disk clockwise. The rest are turned when some cannot be. Needs the `rotate` feature.
  rotate: (filePaths: string[], degrees: 90 | 270) =>
    api.post<RotateResult>('/media/rotate', { filePaths, degrees }).then(res => {
      for (const file of res.data.rotated) turned.set(file.filePath, file.modified)
      return res
    }),
  getScanProgress: () =>
    api.get<ScanProgress>('/media/scan-progress'),
  folderExists: (folderPath: string) =>
    api.get<boolean>('/media/folder-exists', { params: { folderPath } }),
  deleteFile: (filePath: string) =>
    api.delete('/media/file', { params: { filePath } }),
  rename: (path: string, newName: string, merge = false) =>
    api.post<RenameResponse>('/media/rename', { path, newName, merge }),
  move: (path: string, destination: string, merge = false) =>
    api.post<RenameResponse>('/media/move', { path, destination, merge }),
  // Sends one file from this device into a library folder. Needs the `upload` feature.
  upload: (folderPath: string, file: File, nameByDate: boolean, signal: AbortSignal, onSent: (bytes: number) => void) =>
    api.post<UploadResult>('/media/upload', file, {
      params: { folderPath, fileName: file.name, nameByDate, modified: file.lastModified },
      // The server takes no other type: this one a stranger's page cannot send unasked.
      headers: { 'Content-Type': 'application/octet-stream' },
      signal,
      onUploadProgress: event => onSent(event.loaded)
    }),
  sortByDate: (path: string) =>
    api.post<SortByDateResponse>('/media/sort-by-date', { path }),
  // How many of these a delete would remove for good instead of moving to the recycle bin.
  deleteCheck: (filePaths: string[]) =>
    api.post<number>('/media/delete-check', filePaths),
  search: (req: SearchRequest) =>
    api.post<MediaFile[]>('/media/search', req),
  getAllTags: (roots: string | string[]) =>
    api.get<AllTagsResponse>('/media/all-tags', { params: rootQuery(roots) }),
  getMapFiles: (roots: string | string[]) =>
    api.get<MediaFile[]>('/media/map-files', { params: rootQuery(roots) }),
  getLibraryStats: (roots: string | string[]) =>
    api.get<LibraryStats>('/media/library-stats', { params: rootQuery(roots) }),
  recaps: (roots: string | string[]) =>
    api.get<RecapGroup[]>('/media/recaps', { params: rootQuery(roots) }),

  // Thumbnail — JPEG for all formats (HEIC converted, video frame extracted).
  // maxSize bounds the longest edge; pass it everywhere except the lightbox, which
  // needs the original. The server caches each size separately.
  // For a video, time (seconds) picks the frame instead of the cover.
  // version (the file's modified time) tells the browser the picture behind this address
  // cannot change, so it need not ask again.
  getThumbnailUrl: (filePath: string, maxSize?: number, time?: number | null, version?: string) => {
    const known = version || turned.get(filePath)
    return withAccessKey(
      `${API_ORIGIN}/api/media/thumbnail?filePath=${encodeURIComponent(filePath)}` +
      (maxSize ? `&maxSize=${maxSize}` : '') + frameParam(time) +
      (known ? `&v=${encodeURIComponent(known)}` : ''))
  },

  // Stream — for video playback, supports HTTP Range (seeking)
  getStreamUrl: (filePath: string) =>
    withAccessKey(`${API_ORIGIN}/api/media/stream?filePath=${encodeURIComponent(filePath)}`)
}

export const facesApi = {
  // Idempotent: files already analysed are skipped, so this is safe to call on every open.
  // 'All' and 'Deep' go over files again; asking for new ones meanwhile leaves them running.
  scan: (roots: string | string[], kind: FaceScanKind = 'New') =>
    api.post<FaceScanStatus>('/faces/scan', null, { params: rootQuery(roots, { kind }) }),
  plan: (roots: string | string[]) =>
    api.get<FaceScanPlan>('/faces/plan', { params: rootQuery(roots) }),
  stop: () => api.post<FaceScanStatus>('/faces/stop'),
  status: () => api.get<FaceScanStatus>('/faces/status'),
  // Loads the models if they are not loaded yet, so the first call can take a second.
  device: () => api.get<FaceDeviceInfo>('/faces/device'),
  suggestions: (roots: string | string[], perPerson?: number) =>
    api.get<FaceSuggestionsResponse>('/faces/suggestions', { params: rootQuery(roots, { perPerson }) }),
  // Who the face model knows, each with a face from their recent photos.
  people: (roots: string | string[]) =>
    api.get<LearnedPerson[]>('/faces/people', { params: rootQuery(roots) }),
  file: (roots: string | string[], filePath: string) =>
    api.get<FileFacesResponse>('/faces/file', { params: rootQuery(roots, { filePath }) }),
  // applyTags=false when the caller writes the tags itself (the side panel does).
  // updated counts the faces; ruleGroups is only filled when the tags were written here.
  accept: (items: FaceDecision[], applyTags = true) =>
    written(api.post('/faces/accept', { items, applyTags })),
  reject: (items: FaceDecision[]) =>
    api.post<number>('/faces/reject', items),
  // Asked for only after the user opens the unnamed queue. Photos, and only a handful.
  unnamed: (roots: string | string[], limit = 12) =>
    api.get<FaceSuggestion[]>('/faces/unnamed', { params: rootQuery(roots, { limit }) }),
  skipUnnamed: (faceIds: number[]) =>
    api.post('/faces/unnamed/skip', faceIds),
  // Faces turned down as someone, by person; score is how alike they look now.
  rejections: (roots: string | string[]) =>
    api.get<PersonSuggestions[]>('/faces/rejections', { params: rootQuery(roots) }),
  unreject: (items: FaceDecision[]) =>
    api.post<number>('/faces/unreject', items),
  // One name, or several folded into one. Tags under the roots and confirmed faces both move.
  renamePeople: (roots: string | string[], from: string[], to: string) =>
    api.post<number>('/faces/people', { rootPaths: asRoots(roots), from, to }),
  // A square JPEG around one face, cut from the file's thumbnail (a video's from the frame it was seen in).
  getCropUrl: (filePath: string, box: FaceBox, size: number) =>
    withAccessKey(
      `${API_ORIGIN}/api/faces/crop?filePath=${encodeURIComponent(filePath)}` +
      `&x=${box.x.toFixed(4)}&y=${box.y.toFixed(4)}&w=${box.w.toFixed(4)}&h=${box.h.toFixed(4)}&size=${size}` +
      frameParam(box.time))
}

// Accepting a place is a plain bulk tag write — mediaApi.bulkAddTags with `place`.
export const placesApi = {
  suggestions: (roots: string | string[]) =>
    api.get<PlaceSuggestionsResponse>('/places/suggestions', { params: rootQuery(roots) }),
  nearby: (roots: string | string[], lat: number, lng: number) =>
    api.get<PlaceCandidate[]>('/places/nearby', { params: rootQuery(roots, { lat, lng }) }),
  // The closest places by distance, farther than `nearby` looks. Needs `places-nearest`.
  nearest: (roots: string | string[], lat: number, lng: number) =>
    api.get<NearestPlace[]>('/places/nearest', { params: rootQuery(roots, { lat, lng }) })
}

// Deleting a copy is the ordinary mediaApi.deleteFile. Needs the `duplicates` feature.
export const duplicatesApi = {
  // Runs in the background; what an earlier search worked out is not done again.
  scan: (roots: string | string[]) =>
    api.post<DuplicateScanStatus>('/duplicates/scan', null, { params: rootQuery(roots) }),
  stop: () => api.post<DuplicateScanStatus>('/duplicates/stop'),
  status: () => api.get<DuplicateScanStatus>('/duplicates/status'),
  results: (roots: string | string[]) =>
    api.get<DuplicateResults>('/duplicates', { params: rootQuery(roots) }),
  // Right before deleting: refused when a file is no longer as it was found. With mergeTags
  // the file that stays gets the tags only the deleted ones have; merged says which, and what they are now.
  prepare: (items: DuplicateCleanup[], mergeTags: boolean) =>
    api.post<{ merged: Record<string, FileTags> }>('/duplicates/prepare', { items, mergeTags })
}

/** failed: files still readable in the folder, relative to it. */
export interface SealResult { sealed: number; failed: string[] }
export interface SecretItems { items: { id: string; meta: string }[]; failed: string[] }

// Everything here is encrypted; secret/secretCrypto.ts opens it. Needs the `secret-folders` feature.
export const secretApi = {
  // The vault that opens this folder, or the only one there is. None until it is set up.
  vault: (folderPath?: string) =>
    api.get<{ vault?: SecretVault }>('/secret/vault', { params: { folderPath } }),
  createVault: (vault: SecretVault) => api.post('/secret/vault', vault),
  challenge: (folderPath: string) =>
    api.get<{ id: string; data: string }>('/secret/challenge', { params: { folderPath } }),
  setPassword: (request: { folderPath: string; challengeId: string; answer: string; password: WrappedKey }) =>
    api.put('/secret/vault/password', request),
  // Encrypts every file before it answers, which for a big folder takes minutes.
  makeSecret: (path: string) => api.post<SealResult>('/secret/folders', { path }),
  items: (folderPath: string) => api.get<SecretItems>('/secret/items', { params: { folderPath } }),
  blob: (folderPath: string, id: string, kind: string) =>
    api.get<ArrayBuffer>('/secret/blob', { params: { folderPath, id, kind }, responseType: 'arraybuffer' })
}

export const groupRulesApi = {
  get: () => api.get<GroupRule[]>('/group-rules'),
  // Saving changes no photo; tag writes from then on follow the rules.
  save: (rules: GroupRule[]) => api.put<GroupRule[]>('/group-rules', rules),
  // Counts for the rules as drafted, saved or not.
  preview: (roots: string | string[], rules: GroupRule[]) =>
    api.post<GroupRuleCount[]>('/group-rules/preview', { rootPaths: asRoots(roots), rules }),
  // Saved, enabled rules over photos tagged already; no ids runs all of them.
  apply: (roots: string | string[], ruleIds?: string[]) =>
    api.post<TagsWriteResult>('/group-rules/apply', { rootPaths: asRoots(roots), ruleIds }),
  // The same, and takes off the groups those rules added and no longer give; with
  // unexplained, also those that may have been set by hand.
  reapply: (roots: string | string[], ruleIds: string[] | undefined, options: { dryRun?: boolean; unexplained?: boolean }) =>
    api.post<GroupRulesReapplyResult>('/group-rules/reapply', { rootPaths: asRoots(roots), ruleIds, ...options })
}

export const settingsApi = {
  get: () => api.get<AppSettings>('/settings'),
  save: (settings: AppSettings) => api.put('/settings', settings),
  // Zips every tags file and the face database into the API's cache folder.
  backup: () => api.post<{ path: string; tagFiles: number; faces: boolean }>('/settings/backup'),
  thumbnailCache: () => api.get<{ bytes: number; files: number; limitBytes: number }>('/settings/thumbnail-cache'),
  clearThumbnailCache: () => api.delete<number>('/settings/thumbnail-cache'),
  // Answers with every hidden album. Needs the `hidden-albums` feature.
  hideAlbum: (album: string, hidden: boolean) => api.put<string[]>('/settings/hidden-albums', { album, hidden })
}
