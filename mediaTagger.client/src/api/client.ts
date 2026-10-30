import axios from 'axios'

/** The built page over http(s) was served by the API itself (a phone or tablet browser), so the API is wherever the page is. */
function servingOrigin(): string | undefined {
  if (!import.meta.env.PROD || typeof window === 'undefined') return undefined
  const { protocol, origin } = window.location
  return protocol === 'http:' || protocol === 'https:' ? origin : undefined
}

// Where the UI calls the API. Electron's runtime value wins (a packaged app
// pointed at a NAS), then the API that served this page, then the Vite env,
// then this machine.
const API_ORIGIN: string = (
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
  return Promise.reject(error)
})

export type ServerReach = 'open' | 'locked' | 'down'

/** `/health` is open on purpose, so the window can tell "needs a key" from "nothing is listening". */
export async function checkServer(): Promise<ServerReach> {
  try {
    const res = await axios.get(`${API_ORIGIN}/health`, { timeout: 5000 })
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
}
export interface ExifData {
  gpsCoordinates?: Coordinates; dateTaken?: string; camera?: string
}
export interface MediaFile {
  fileName: string; filePath: string; relativePath: string
  type: 'image' | 'video'; size: number; modified: string
  tags: FileTags; exif?: ExifData
}
export interface FolderNode { name: string; path: string; children: FolderNode[] }
export interface AllTagsResponse { people: string[]; groups: string[]; albums: string[]; places: string[] }
export interface SearchRequest {
  query?: string; people?: string[]; place?: string
  albums?: string[]; groups?: string[]; rootPath: string
  rootPaths?: string[]
}
export interface AlbumStat  { name: string; count: number; coverPath?: string }
export interface PersonStat { name: string; count: number; coverPath?: string }
export interface PlaceStat  { name: string; count: number; coverPath?: string }
export interface GroupStat  { name: string; count: number; coverPath?: string }
export interface LibraryStats {
  albums: AlbumStat[]; people: PersonStat[]
  places: PlaceStat[]; groups: GroupStat[]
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
/** What a tag write did; ruleGroups lists, by file path, the groups the group rules added on top. */
export interface TagsWriteResult { updated: number; ruleGroups: Record<string, string[]> }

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
/** Photos a rule describes, and how many of them do not have its group yet. */
export interface GroupRuleCount { id: string; matches: number; missing: number }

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
export interface PlaceSuggestion {
  filePath: string; fileName: string; type: 'image' | 'video'
  place: string; confidence: number; distance: number; confident: boolean
  alternatives: string[]
}
export interface PlaceSuggestionGroup { place: string; items: PlaceSuggestion[] }
export interface PlaceSuggestionsResponse {
  places: PlaceSuggestionGroup[]; knownPlaces: number; unplaced: number
}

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

export const THUMB_SIZE = 480
export const THUMB_SIZE_SMALL = 160

export const mediaApi = {
  getFiles: (folderPath: string, recursive = false) =>
    api.get<MediaFile[]>('/media/files', { params: { folderPath, recursive } }),
  getFolderTree: (rootPath: string) =>
    api.get<FolderNode>('/media/folder-tree', { params: { rootPath } }),
  updateTags: (filePath: string, tags: FileTags) =>
    api.put<TagsWriteResult>('/media/tags', { filePath, tags }),
  // Adds tags across a selection; each file keeps its own notes, date and coordinates.
  bulkAddTags: (req: BulkTagsRequest) =>
    api.put<TagsWriteResult>('/media/tags/bulk', req),
  getScanProgress: () =>
    api.get<ScanProgress>('/media/scan-progress'),
  folderExists: (folderPath: string) =>
    api.get<boolean>('/media/folder-exists', { params: { folderPath } }),
  deleteFile: (filePath: string) =>
    api.delete('/media/file', { params: { filePath } }),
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

  // Thumbnail — JPEG for all formats (HEIC converted, video frame extracted).
  // maxSize bounds the longest edge; pass it everywhere except the lightbox, which
  // needs the original. The server caches each size separately.
  // For a video, time (seconds) picks the frame instead of the cover.
  getThumbnailUrl: (filePath: string, maxSize?: number, time?: number | null) =>
    withAccessKey(
      `${API_ORIGIN}/api/media/thumbnail?filePath=${encodeURIComponent(filePath)}` +
      (maxSize ? `&maxSize=${maxSize}` : '') + frameParam(time)),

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
    api.post<TagsWriteResult>('/faces/accept', { items, applyTags }),
  reject: (items: FaceDecision[]) =>
    api.post<number>('/faces/reject', items),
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
    api.get<PlaceCandidate[]>('/places/nearby', { params: rootQuery(roots, { lat, lng }) })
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
    api.post<TagsWriteResult>('/group-rules/apply', { rootPaths: asRoots(roots), ruleIds })
}

export const settingsApi = {
  get: () => api.get<AppSettings>('/settings'),
  save: (settings: AppSettings) => api.put('/settings', settings)
}
