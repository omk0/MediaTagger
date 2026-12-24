import React, { useState, useEffect, useCallback, useMemo } from 'react'
import {
  Box, CssBaseline, ThemeProvider, createTheme, LinearProgress,
  Typography, Tabs, Tab, Divider, Button, TextField,
  Menu, MenuItem, Tooltip, IconButton, Chip, Drawer, Snackbar, Portal, useMediaQuery
} from '@mui/material'
import MenuIcon from '@mui/icons-material/Menu'
import FolderIcon from '@mui/icons-material/Folder'
import FolderOpenIcon from '@mui/icons-material/FolderOpen'
import MapIcon from '@mui/icons-material/Map'
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibrary'
import BookmarkIcon from '@mui/icons-material/Bookmark'
import BookmarkBorderIcon from '@mui/icons-material/BookmarkBorder'
import HistoryIcon from '@mui/icons-material/History'
import CollectionsIcon from '@mui/icons-material/Collections'
import FaceIcon from '@mui/icons-material/Face'
import AddLocationAltIcon from '@mui/icons-material/AddLocationAlt'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import FileCopyIcon from '@mui/icons-material/FileCopy'
import SettingsIcon from '@mui/icons-material/Settings'
import LockIcon from '@mui/icons-material/Lock'
import { FolderTreeNode } from './components/FolderTree'
import { MediaGallery } from './components/MediaGallery'
import { TagsSidePanel } from './components/TagsSidePanel'
import { SearchBar } from './components/SearchBar'
import { MapView } from './components/MapView'
import { LibraryPanel } from './components/LibraryPanel'
import { LightboxViewer } from './components/LightboxViewer'
import { DeleteFilesDialog } from './components/DeleteFilesDialog'
import { RenameDialog, RenameTarget } from './components/RenameDialog'
import { MoveDialog, MoveTarget, SortFolderDialog } from './components/MoveDialog'
import { FacesPanel } from './components/FacesPanel'
import { PlacesPanel } from './components/PlacesPanel'
import { RecapsPanel } from './components/RecapsPanel'
import { DuplicatesPanel } from './components/DuplicatesPanel'
import { MakeSecretDialog } from './components/MakeSecretDialog'
import { SecretAlbum } from './components/SecretAlbum'
import { SecretUnlockDialog } from './components/SecretVaultDialog'
import { SettingsDialog } from './components/SettingsDialog'
import { ServerConnect } from './components/ServerConnect'
import { GroupRulesDialog } from './components/GroupRulesDialog'
import {
  mediaApi, settingsApi, facesApi, apiIsLocal, apiIsOpen, AppSettings, ScanProgress, RenameResponse,
  MediaFile, FileTags, FolderNode, AllTagsResponse, SearchRequest, BulkTagsRequest, SortByDateResponse,
  checkServer, unlockServer, onAccessDenied, readAccessKey, FEATURES
} from './api/client'
import { remoteHides } from './remoteUi'
import { useFeature } from './useFeature'
import { forgetPlaceSource, useNoteViewed, useRefreshedPlaceSource } from './hooks/usePlaceSource'
import { describeApiError } from './utils/apiErrors'
import { GroupChange, regroup } from './utils/tagWrites'
import { sortFiles, groupFiles, SortField, SortDir, GroupField } from './utils/mediaOrder'
import { useElectron } from './hooks/useElectron'
import { notePersonRenamed, noteTagsUsed } from './hooks/useTagOrder'

/**
 * Where dialogs, menus and tooltips are attached. A fullscreen photo shows only its
 * own element, so anything put on <body> then would sit unseen behind it — the
 * delete, rename and move dialogs the viewer opens included.
 */
const overlayContainer = () => (document.fullscreenElement as HTMLElement | null) ?? document.body

const darkTheme = createTheme({
  palette: {
    mode: 'dark',
    primary: { main: '#2196f3' },
    background: { default: '#0f0f0f', paper: '#1a1a1a' }
  },
  shape: { borderRadius: 8 },
  typography: { fontFamily: '"Inter", "Roboto", sans-serif' },
  components: {
    MuiModal: { defaultProps: { container: overlayContainer } },
    MuiPopover: { defaultProps: { container: overlayContainer } },
    MuiPopper: { defaultProps: { container: overlayContainer } }
  }
})

// The tabs along the top, in order. A phone has room for the icons only.
const VIEWS = [
  { label: 'Галерея', icon: <PhotoLibraryIcon fontSize="small" /> },
  { label: 'Бібліотека', icon: <CollectionsIcon fontSize="small" /> },
  { label: 'Мапа', icon: <MapIcon fontSize="small" /> },
  { label: 'Обличчя', icon: <FaceIcon fontSize="small" /> },
  { label: 'Місця', icon: <AddLocationAltIcon fontSize="small" /> },
  { label: 'Спогади', icon: <AutoAwesomeIcon fontSize="small" /> }
]

// Opened from the sidebar rather than a tab: it is for tidying up now and then, and a
// phone's row of tabs has no room for a seventh.
const DUPLICATES_VIEW = VIEWS.length

const MAX_RECENT = 8
const NO_FILES: MediaFile[] = []
// Often enough to look live, rare enough to stay out of the scan's way.
const SCAN_POLL_MS = 300

/** Drops a trailing separator so the same folder is not stored two ways. */
function normalizeFolder(path: string): string {
  return path.replace(/[\\/]+$/, '')
}

/**
 * Windows treats paths case-insensitively and ignores a trailing separator, so one
 * folder can arrive as several different strings — the picker returns the on-disk
 * casing, while a remembered entry may have another. Compared raw, reopening a
 * folder appended a second copy instead of moving the existing one to the front.
 */
function folderKey(path: string): string {
  return normalizeFolder(path).replace(/\//g, '\\').toLowerCase()
}

function isInFolder(path: string, folder: string): boolean {
  const key = folderKey(path)
  return key === folderKey(folder) || key.startsWith(folderKey(folder) + '\\')
}

function findFolder(node: FolderNode | null, path: string): FolderNode | undefined {
  if (!node || folderKey(node.path) === folderKey(path)) return node ?? undefined
  for (const child of node.children) {
    const found = findFolder(child, path)
    if (found) return found
  }
  return undefined
}

/** The path after a file or folder rename, or the path unchanged when it was not inside it. */
function mapStoredPath(path: string, from: string, to: string): string {
  if (!path) return path
  const key = folderKey(path)
  const oldKey = folderKey(from)
  if (key === oldKey) return to
  if (!key.startsWith(oldKey + '\\')) return path
  const slash = path.includes('/') && !path.includes('\\') ? '/' : '\\'
  return to.replace(/[\\/]+$/, '') + slash + path.replace(/[\\/]+$/, '').slice(normalizeFolder(from).length + 1)
}

/** Appends what is new, ignoring case-only repeats — the same rule the server applies. */
function mergeTagList(existing: string[], additions: string[]): string[] {
  const result = [...existing]
  for (const addition of additions) {
    const value = addition.trim()
    if (!value) continue
    if (!result.some(tag => tag.toLowerCase() === value.toLowerCase())) result.push(value)
  }
  return result
}

/** Adds values to a sorted suggestion list, returning the same array when nothing is new. */
function withSuggestions(list: string[], extra: string[], ignoreCase = false): string[] {
  const known = new Set(ignoreCase ? list.map(v => v.toLowerCase()) : list)
  const fresh: string[] = []
  for (const raw of extra) {
    const value = raw.trim()
    const key = ignoreCase ? value.toLowerCase() : value
    if (!value || known.has(key)) continue
    known.add(key)
    fresh.push(value)
  }
  return fresh.length ? [...list, ...fresh].sort((a, b) => a.localeCompare(b)) : list
}

/**
 * The folder sidebar: docked beside the gallery on a wide screen. On a narrow one it
 * would leave the gallery no room, so it slides over it from the menu button instead.
 */
function SidebarFrame({ docked, open, onClose, children }: {
  docked: boolean
  open: boolean
  onClose: () => void
  children: React.ReactNode
}) {
  if (docked) {
    return (
      <Box sx={{
        width: 240, flexShrink: 0, bgcolor: 'background.paper',
        borderRight: '1px solid', borderColor: 'divider',
        display: 'flex', flexDirection: 'column'
      }}>
        {children}
      </Box>
    )
  }
  return (
    // Kept mounted so the folder tree remembers what was expanded between openings.
    // No elevation tint: the same colour as the docked sidebar.
    <Drawer open={open} onClose={onClose} ModalProps={{ keepMounted: true }}
      PaperProps={{ sx: { width: 280, maxWidth: '85vw', backgroundImage: 'none' } }}>
      {children}
    </Drawer>
  )
}

export default function App() {
  const { selectFolder } = useElectron()
  const [settings, setSettings] = useState<AppSettings>({ defaultFolder: '', recentFolders: [], libraryFolders: [] })
  const [rootPath, setRootPath] = useState('')
  const [pathDraft, setPathDraft] = useState('')
  const [folderTree, setFolderTree] = useState<FolderNode | null>(null)
  const [currentFolder, setCurrentFolder] = useState('')
  const [files, setFiles] = useState<MediaFile[]>([])
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const [lightboxFile, setLightboxFile] = useState<MediaFile | null>(null)
  const [lightboxFullscreen, setLightboxFullscreen] = useState(false)
  // Files waiting for the delete confirmation, from wherever it was asked for.
  const [deleteRequest, setDeleteRequest] = useState<MediaFile[] | null>(null)
  const [allTags, setAllTags] = useState<AllTagsResponse>({ people: [], groups: [], albums: [], places: [] })
  const [loadingFiles, setLoadingFiles] = useState(false)
  const [tab, setTab] = useState(0) // an index into VIEWS, or DUPLICATES_VIEW
  const [isSearching, setIsSearching] = useState(false)
  // The search on screen asks for favorites, so the count above the grid can say so.
  const [searchFavorites, setSearchFavorites] = useState(false)
  // Bumped to empty the search bar when the gallery leaves a search for a folder.
  const [searchBarKey, setSearchBarKey] = useState(0)
  // A file the gallery should scroll to and point out once it is listed.
  const [reveal, setReveal] = useState<{ path: string; at: number } | null>(null)
  const [recentAnchor, setRecentAnchor] = useState<null | HTMLElement>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null)
  const [moveTarget, setMoveTarget] = useState<MoveTarget | null>(null)
  const [sortFolder, setSortFolder] = useState<{ path: string; name: string } | null>(null)
  const [rulesOpen, setRulesOpen] = useState(false)
  // Below md the sidebar is a drawer, open only while a folder is being picked.
  // App sets up the theme itself, so it reads the breakpoints from it directly.
  const compact = useMediaQuery(darkTheme.breakpoints.down('md'), { noSsr: true })
  const phone = useMediaQuery(darkTheme.breakpoints.down('sm'), { noSsr: true })
  const [navOpen, setNavOpen] = useState(false)
  // Browsing a folder includes everything below it unless the user says otherwise.
  const [recursive, setRecursive] = useState(true)
  const [scan, setScan] = useState<ScanProgress | null>(null)
  const [sortField, setSortField] = useState<SortField>('dateTaken')
  // Oldest first: a capture-date view reads as a timeline running forwards.
  const [sortDir, setSortDir] = useState<SortDir>('asc')
  const [groupBy, setGroupBy] = useState<GroupField>('date')
  // Bumped on every tag change so views built from tags — the library counts, the
  // map pins — know their data is stale and can refetch when next shown.
  const [tagsVersion, setTagsVersion] = useState(0)
  const markTagsChanged = useCallback(() => setTagsVersion(v => v + 1), [])
  // Plain-HTTP localhost is open. An API on the network answers /health with auth:true and the window asks once.
  const [access, setAccess] = useState<'checking' | 'offline' | 'need-key' | 'ready'>(apiIsOpen ? 'ready' : 'checking')
  const [keyDraft, setKeyDraft] = useState('')
  const [keyError, setKeyError] = useState('')
  const [connectAttempt, setConnectAttempt] = useState(0)
  // Hearts and the favorites filter only where the API keeps the mark; an older one
  // would drop it and answer a favorites search with every file.
  const favorites = useFeature(FEATURES.favorites) === true
  const duplicates = useFeature(FEATURES.duplicates) === true
  const secretFolders = useFeature(FEATURES.secretFolders) === true
  const [makeSecret, setMakeSecret] = useState<FolderNode | null>(null)
  const [unlocking, setUnlocking] = useState<FolderNode | null>(null)
  // The one unlocked folder. Its key is nowhere else, so clearing this locks it.
  const [unlocked, setUnlocked] = useState<{ path: string; key: CryptoKey } | null>(null)
  // Why the last favorite change did not stick.
  const [favoriteError, setFavoriteError] = useState('')
  // People copied in a tags panel, to paste onto the next photos: beside the gallery or in the viewer.
  const [copiedPeople, setCopiedPeople] = useState<string[]>([])

  // Only poll while a load is in flight. The first scan of a large library reads
  // metadata from every file and takes seconds; cached ones finish before the first
  // tick, so the bar simply never appears.
  useEffect(() => {
    if (!loadingFiles) { setScan(null); return }
    let cancelled = false
    const tick = () => {
      mediaApi.getScanProgress()
        .then(r => { if (!cancelled) setScan(r.data.active ? r.data : null) })
        .catch(() => {})
    }
    const timer = setInterval(tick, SCAN_POLL_MS)
    tick()
    return () => { cancelled = true; clearInterval(timer) }
  }, [loadingFiles])

  // The selection is a set of paths; the file objects come from the current list, so
  // they stay fresh when tags change without anything having to re-point them.
  const selection = useMemo(() => {
    const chosen = new Set(selectedPaths)
    return files.filter(f => chosen.has(f.filePath))
  }, [files, selectedPaths])

  // One file with the panel open is a file looked at; the viewer notes its own.
  useNoteViewed(selection.length === 1 ? selection[0] : null)
  useRefreshedPlaceSource(files)

  // The open photo as the list has it now. Tags saved in the viewer's sidebar patch the
  // list, and the viewer's chips and the sidebar, coming back to a photo, must see them.
  const viewerFile = useMemo(
    () => (lightboxFile ? files.find(f => f.filePath === lightboxFile.filePath) ?? lightboxFile : null),
    [files, lightboxFile])

  // The order on screen. It lives here rather than in the gallery because the
  // lightbox has to step through photos in the same order the grid shows them.
  const sorted = useMemo(() => sortFiles(files, sortField, sortDir), [files, sortField, sortDir])
  const groups = useMemo(() => groupFiles(sorted, groupBy), [sorted, groupBy])
  const orderedFiles = useMemo(
    () => (groupBy === 'none' ? sorted : groups.flatMap(g => g.files)),
    [sorted, groups, groupBy]
  )
  const libraryRoots = useMemo(
    () => (settings.libraryFolders?.length ? settings.libraryFolders : (rootPath ? [rootPath] : [])),
    [settings.libraryFolders, rootPath]
  )
  // A subfolder is one place. Standing on a library root shows every library folder.
  const mapRoots = useMemo(() => {
    if (!libraryRoots.length) return []
    if (!currentFolder || libraryRoots.some(folder => folderKey(folder) === folderKey(currentFolder)))
      return libraryRoots
    return [currentFolder]
  }, [libraryRoots, currentFolder])

  const secretFolder = useMemo(() => {
    const node = findFolder(folderTree, currentFolder)
    return node?.secret ? node : null
  }, [folderTree, currentFolder])
  // Leaving the folder in any way locks it, and so does hiding the window.
  const secretOnScreen = tab === 0 && !isSearching ? secretFolder?.path : undefined
  const secretKey = unlocked && unlocked.path === secretOnScreen ? unlocked.key : null
  useEffect(() => {
    setUnlocked(prev => (prev && prev.path === secretOnScreen ? prev : null))
  }, [secretOnScreen])
  useEffect(() => {
    const onHide = () => { if (document.hidden) setUnlocked(null) }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [])

  useEffect(() => onAccessDenied(() => {
    setKeyError('Ключ не підходить')
    setAccess('need-key')
  }), [])

  // A local API skips the key gate, but still has to say which features it offers.
  useEffect(() => { if (apiIsLocal) void checkServer() }, [])

  useEffect(() => {
    if (apiIsOpen) return
    let cancelled = false
    setAccess('checking')
    checkServer().then(async state => {
      if (cancelled) return
      if (state === 'down') { setAccess('offline'); return }
      if (state === 'open') { setAccess('ready'); return }
      const saved = readAccessKey()
      if (!saved) { setAccess('need-key'); return }
      const result = await unlockServer(saved)
      if (cancelled) return
      if (result === 'ok') setAccess('ready')
      else if (result === 'down') setAccess('offline')
      else { setKeyError('Ключ не підходить'); setAccess('need-key') }
    })
    return () => { cancelled = true }
  }, [connectAttempt])

  useEffect(() => {
    if (access !== 'ready') return
    settingsApi.get().then(async res => {
      let s = res.data
      const saved = (s.libraryFolders ?? []).filter(Boolean)
      const folders = saved.length ? saved : [s.defaultFolder].filter(Boolean)
      if (!saved.length && folders.length) {
        s = { ...s, libraryFolders: folders }
        settingsApi.save(s).catch(() => {})
      }
      setSettings(s)
      // Prefer the pinned folder, then the others. Each is checked first: a library
      // on an external drive may simply not be plugged in today.
      const candidates = [s.defaultFolder, ...folders].filter(Boolean)
      const seen = new Set<string>()
      for (const candidate of candidates) {
        const key = folderKey(candidate)
        if (seen.has(key)) continue
        seen.add(key)
        const reachable = await mediaApi.folderExists(candidate)
          .then(r => r.data)
          // If the probe itself fails, trying the folder beats opening nothing.
          .catch(() => true)
        if (reachable) { openFolder(candidate, s); return }
      }
    }).catch(() => {})
  }, [access])

  const submitKey = async () => {
    const result = await unlockServer(keyDraft)
    if (result === 'ok') setAccess('ready')
    else if (result === 'rejected') setKeyError('Ключ не підходить')
    else setAccess('offline')
  }

  // Resolves once the server has the new settings, for whoever needs to see their effect.
  const saveSettings = useCallback((updated: AppSettings) => {
    setSettings(updated)
    return settingsApi.save(updated).catch(() => {})
  }, [])

  const addToRecent = useCallback((path: string, current: AppSettings): AppSettings => {
    const folder = normalizeFolder(path)

    // Keep the newest first, then everything else in order, skipping anything that
    // is the same folder written differently. This also clears out duplicates that
    // an earlier build may have left in the list.
    const seen = new Set([folderKey(folder)])
    const recent = [folder]
    for (const previous of current.recentFolders) {
      const key = folderKey(previous)
      if (seen.has(key)) continue
      seen.add(key)
      recent.push(previous)
    }

    return { ...current, recentFolders: recent.slice(0, MAX_RECENT) }
  }, [])

  const loadFolderTree = useCallback(async (path: string) => {
    const res = await mediaApi.getFolderTree(path)
    setFolderTree(res.data)
  }, [])

  // withSubfolders is passed explicitly so a toggle can load with the new value
  // without waiting for the state update to land.
  const loadFiles = useCallback(async (folder: string, withSubfolders = recursive) => {
    setLoadingFiles(true)
    setIsSearching(false)
    try {
      const res = await mediaApi.getFiles(folder, withSubfolders)
      setFiles(res.data)
      setSelectedPaths([])
    } finally {
      setLoadingFiles(false)
    }
  }, [recursive])

  const loadAllTags = useCallback(async (roots: string[]) => {
    if (!roots.length) { setAllTags({ people: [], groups: [], albums: [], places: [] }); return }
    const res = await mediaApi.getAllTags(roots)
    setAllTags(res.data)
  }, [])

  const openFolder = useCallback(async (path: string, currentSettings?: AppSettings) => {
    const folder = normalizeFolder(path)
    if (!folder) return
    const base = currentSettings ?? settings
    // The folder on screen is already a root, even when it was never written into
    // libraryFolders. Forgetting it here is what made a new path replace the old one,
    // and then face suggestions were learned from the new folder alone.
    const libraryFolders: string[] = []
    const carry = currentSettings ? [] : [rootPath]
    for (const item of [...(base.libraryFolders ?? []), ...carry, folder]) {
      const normalized = normalizeFolder(item)
      if (!normalized || libraryFolders.some(existing => folderKey(existing) === folderKey(normalized))) continue
      libraryFolders.push(normalized)
    }
    const next = { ...base, libraryFolders }
    // The API only serves folders that are in the library, so this one is saved before
    // anything is read from it.
    await saveSettings(addToRecent(folder, next))
    setRootPath(folder)
    setCurrentFolder(folder)
    loadFolderTree(folder)
    loadFiles(folder)
    loadAllTags(libraryFolders)
    facesApi.scan(libraryFolders).catch(() => {})
  }, [settings, rootPath, addToRecent, saveSettings, loadFolderTree, loadFiles, loadAllTags])

  const addRoot = (path: string) => openFolder(path)

  const removeRoot = (folder: string) => {
    const source = settings.libraryFolders?.length ? settings.libraryFolders : libraryRoots
    const libraryFolders = source.filter(item => folderKey(item) !== folderKey(folder))
    const updated = {
      ...settings,
      libraryFolders,
      defaultFolder: folderKey(settings.defaultFolder) === folderKey(folder) ? (libraryFolders[0] ?? '') : settings.defaultFolder
    }
    saveSettings(updated)
    if (folderKey(rootPath) !== folderKey(folder)) {
      facesApi.scan(libraryFolders).catch(() => {})
      loadAllTags(libraryFolders)
      return
    }
    if (libraryFolders[0]) openFolder(libraryFolders[0], updated)
    else {
      setRootPath('')
      setCurrentFolder('')
      setFolderTree(null)
      setFiles([])
      setAllTags({ people: [], groups: [], albums: [], places: [] })
    }
  }

  const handleRecursiveChange = (withSubfolders: boolean) => {
    setRecursive(withSubfolders)
    if (currentFolder) loadFiles(currentFolder, withSubfolders)
  }

  const handleSelectRoot = async () => {
    const path = await selectFolder()
    if (path) addRoot(path)
  }

  const handleDeleted = (paths: string[], complete: boolean) => {
    const gone = new Set(paths)
    // The viewer moves on to the next picture, as if the deleted one were never there.
    if (lightboxFile && gone.has(lightboxFile.filePath)) {
      const at = orderedFiles.findIndex(f => f.filePath === lightboxFile.filePath)
      const next = orderedFiles.slice(at + 1).find(f => !gone.has(f.filePath))
        ?? orderedFiles.slice(0, at).reverse().find(f => !gone.has(f.filePath))
      setLightboxFile(next ?? null)
    }
    setSelectedPaths(prev => prev.filter(p => !gone.has(p)))
    // Drop them from the list directly — re-reading the folder would blank the grid.
    setFiles(prev => prev.filter(f => !gone.has(f.filePath)))
    if (complete) setDeleteRequest(null)
    loadAllTags(libraryRoots)
    markTagsChanged()
  }

  // Files that stayed took over the tags of their deleted copies, the favorite mark included.
  const handleTagsMerged = useCallback((merged: Record<string, FileTags>) => {
    setFiles(prev => prev.map(f => (merged[f.filePath] ? { ...f, tags: merged[f.filePath] } : f)))
    markTagsChanged()
  }, [markTagsChanged])

  const handleRenamed = async (oldPath: string, result: RenameResponse) => {
    const to = result.path
    setSettings(result.settings)
    setRenameTarget(null)
    const nextRoot = mapStoredPath(rootPath, oldPath, to)
    const nextFolder = mapStoredPath(currentFolder, oldPath, to)
    setRootPath(nextRoot)
    setCurrentFolder(nextFolder)
    const openMoved = lightboxFile != null && mapStoredPath(lightboxFile.filePath, oldPath, to) !== lightboxFile.filePath
    const openNow = openMoved && lightboxFile ? mapStoredPath(lightboxFile.filePath, oldPath, to) : ''
    const openDir = openNow.replace(/[\\/][^\\/]+$/, '')
    const openStillListed = !openMoved || (recursive
      ? folderKey(openDir) === folderKey(nextFolder) || folderKey(openDir).startsWith(folderKey(nextFolder) + '\\')
      : folderKey(openDir) === folderKey(nextFolder))
    const folderToLoad = openStillListed ? nextFolder : openDir
    if (!openStillListed) setCurrentFolder(openDir)
    setLightboxFile(prev => {
      if (!prev) return prev
      const mapped = mapStoredPath(prev.filePath, oldPath, to)
      if (mapped === prev.filePath) return prev
      return { ...prev, filePath: mapped, fileName: mapped.split(/[/\\]/).pop() || prev.fileName }
    })
    const movedFile = renameTarget?.kind === 'file' ? renameTarget.path
      : moveTarget?.kind === 'file' ? moveTarget.path : ''
    const selected = movedFile ? [mapStoredPath(movedFile, oldPath, to)] : []
    if (nextRoot) loadFolderTree(nextRoot).catch(() => {})
    await loadFiles(folderToLoad)
    if (selected.length) setSelectedPaths(selected)
    const roots = result.settings.libraryFolders?.length
      ? result.settings.libraryFolders
      : (nextRoot ? [nextRoot] : [])
    loadAllTags(roots)
    facesApi.scan(roots).catch(() => {})
    markTagsChanged()
  }

  const handleSorted = (result: SortByDateResponse) => {
    setSettings(result.settings)
    setSortFolder(null)
    setLightboxFile(null)
    if (rootPath) loadFolderTree(rootPath).catch(() => {})
    if (currentFolder) void loadFiles(currentFolder)
    const roots = result.settings.libraryFolders?.length ? result.settings.libraryFolders : libraryRoots
    loadAllTags(roots)
    markTagsChanged()
  }

  /** What was at this path is encrypted now, in secretPath, so nothing may go on showing or remembering it. */
  const handleHidden = (path: string, secretPath: string) => {
    const hidden = (item: string) => isInFolder(item, path)
    void window.electronAPI?.clearHttpCache?.()
    forgetPlaceSource(hidden)
    setLightboxFile(null)
    setSelectedPaths([])
    setFiles(prev => prev.filter(f => !hidden(f.filePath)))
    if (hidden(currentFolder)) { setCurrentFolder(secretPath); setFiles([]) }
    if (rootPath) loadFolderTree(rootPath).catch(() => {})
    loadAllTags(libraryRoots)
    markTagsChanged()
  }

  const handleSelectFolder = (node: FolderNode) => {
    setNavOpen(false)
    setCurrentFolder(node.path)
    if (!node.secret) { loadFiles(node.path); return }
    setFiles([])
    setSelectedPaths([])
    setIsSearching(false)
    setTab(0)
    if (!secretKey || node.path !== currentFolder) setUnlocking(node)
  }

  // Delete in the gallery asks to delete whatever is selected. The viewer handles its
  // own Delete, and a key pressed while typing belongs to the field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' || tab !== 0 || lightboxFile || settingsOpen || rulesOpen || deleteRequest) return
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable="true"]')) return
      if (selection.length) setDeleteRequest(selection)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tab, lightboxFile, settingsOpen, rulesOpen, deleteRequest, selection])

  // "Показати в галереї" from the map, faces, memories or a search: the photo's own
  // folder opens in the gallery, scrolled to it. On a desktop it is selected too, so its
  // tags are beside it; on a phone the panel would cover the gallery, so it is only shown.
  const handleShowInApp = useCallback(async (file: MediaFile) => {
    const folder = file.filePath.replace(/[\/\\][^\/\\]+$/, '')
    // A photo from another library folder brings that folder's tree along.
    const root = libraryRoots.find(r =>
      folderKey(folder) === folderKey(r) || folderKey(folder).startsWith(folderKey(r) + '\\'))
    if (root && folderKey(root) !== folderKey(rootPath)) {
      setRootPath(root)
      loadFolderTree(root).catch(() => {})
    }
    setCurrentFolder(folder)
    setTab(0)
    setLightboxFile(null)
    // What is typed there describes the search being left, not the folder.
    setSearchBarKey(k => k + 1)
    try {
      await loadFiles(folder)
    } catch {
      return
    }
    if (!phone) setSelectedPaths([file.filePath])
    setReveal({ path: file.filePath, at: Date.now() })
  }, [libraryRoots, rootPath, loadFolderTree, loadFiles, phone])

  const handleSearch = async (req: SearchRequest | null) => {
    if (!req) { setIsSearching(false); loadFiles(currentFolder); return }
    setLoadingFiles(true)
    setIsSearching(true)
    setSearchFavorites(!!req.favorite)
    try {
      const res = await mediaApi.search({ ...req, rootPath: rootPath || currentFolder })
      setFiles(res.data)
    } finally {
      setLoadingFiles(false)
    }
  }

  // Newly used tags go straight into the suggestion lists. Asking the server to
  // recount the whole library after every chip would say the same thing, later.
  const rememberTags = useCallback((used: {
    people?: string[]; photographer?: string | null; groups?: string[]; albums?: string[]; place?: string
  }) => {
    setAllTags(prev => {
      // A photographer is a person too; blank values are skipped.
      const people = withSuggestions(prev.people, [...(used.people ?? []), used.photographer ?? ''])
      const groups = withSuggestions(prev.groups, used.groups ?? [])
      const albums = withSuggestions(prev.albums, used.albums ?? [])
      const places = withSuggestions(prev.places, used.place ? [used.place] : [], true)
      const unchanged = people === prev.people && groups === prev.groups
        && albums === prev.albums && places === prev.places
      return unchanged ? prev : { people, groups, albums, places }
    })
  }, [])

  // A bulk add is the same merge on every selected file, so it is applied to what
  // is already loaded instead of downloading the folder again. The groups rules added
  // differ from file to file and come separately.
  const handleTagsSaved = useCallback((applied: BulkTagsRequest, ruleGroups: Record<string, string[]> = {}) => {
    const touched = new Set([...applied.filePaths, ...Object.keys(ruleGroups)])
    const place = applied.place?.trim()
    const photographer = applied.photographer?.trim()
    setFiles(prev => prev.map(f => (touched.has(f.filePath)
      ? {
          ...f,
          tags: {
            ...f.tags,
            people: mergeTagList(f.tags.people, applied.people),
            groups: mergeTagList(f.tags.groups, [...applied.groups, ...(ruleGroups[f.filePath] ?? [])]),
            albums: mergeTagList(f.tags.albums, applied.albums),
            place: place || f.tags.place,
            photographer: photographer || f.tags.photographer
          }
        }
      : f)))
    rememberTags({ ...applied, groups: [...applied.groups, ...Object.values(ruleGroups).flat()] })
    // Groups the rules added are not the user's pick, so they do not move up.
    noteTagsUsed(applied)
    markTagsChanged()
  }, [rememberTags, markTagsChanged])

  // Rules run over the library touch only groups. An open tags panel hears of it from tagWrites.
  const handleRuleGroups = useCallback((change: GroupChange) => {
    setFiles(prev => prev.map(f => (change.removed[f.filePath]
      ? { ...f, tags: { ...f.tags, groups: regroup(f.tags.groups, f.filePath, change) } }
      : f)))
    handleTagsSaved({ filePaths: [], people: [], groups: [], albums: [] }, change.added)
  }, [handleTagsSaved])

  // A tag chip saved itself. Patch what is already loaded rather than reloading the
  // folder — loadFiles clears the selection, which would close the panel mid-edit.
  // The favorite mark is the server's own (a tags write keeps it), so the panel's copy
  // of it, which may be older than a heart clicked since, is not taken.
  const handleTagsAutoSaved = useCallback((filePath: string, updated: FileTags) => {
    setFiles(prev => prev.map(f => (f.filePath === filePath
      ? { ...f, tags: { ...updated, favorite: f.tags.favorite } }
      : f)))
    rememberTags(updated)
    markTagsChanged()
  }, [rememberTags, markTagsChanged])

  /** Puts the mark on what is loaded and on the open viewer, without asking the server. */
  const patchFavorite = useCallback((paths: string[], favorite: boolean) => {
    const touched = new Set(paths)
    const mark = (f: MediaFile) => (touched.has(f.filePath) && !!f.tags.favorite !== favorite
      ? { ...f, tags: { ...f.tags, favorite } }
      : f)
    setFiles(prev => prev.map(mark))
    setLightboxFile(prev => (prev ? mark(prev) : prev))
  }, [])

  // The heart answers at once; a write that fails puts it back and says why. A file
  // taken out of the favorites stays in a favorites search until the next one, so a
  // click by mistake can be undone where it happened.
  const handleFavorite = useCallback(async (paths: string[], favorite: boolean) => {
    if (!paths.length) return
    patchFavorite(paths, favorite)
    try {
      await mediaApi.setFavorite(paths, favorite)
      markTagsChanged()
    } catch (e) {
      patchFavorite(paths, !favorite)
      setFavoriteError(describeApiError(e, 'Не вдалося змінити «Улюблені»'))
    }
  }, [patchFavorite, markTagsChanged])
  const toggleFavorite = useCallback(
    (file: MediaFile) => { void handleFavorite([file.filePath], !file.tags.favorite) },
    [handleFavorite])

  const handleLibraryFilter = (req: SearchRequest) => {
    setTab(0)
    handleSearch(req)
  }

  // A renamed person is the same change on every photo that had one of the old names.
  const handlePeopleRenamed = useCallback((from: string[], to: string) => {
    const sources = new Set(from.map(n => n.toLowerCase()))
    const target = to.trim()
    setFiles(prev => prev.map(f => {
      if (!f.tags.people.some(p => sources.has(p.toLowerCase()))) return f
      const people: string[] = []
      let placed = false
      for (const person of f.tags.people) {
        if (sources.has(person.toLowerCase()) || person.toLowerCase() === target.toLowerCase()) {
          if (placed) continue
          people.push(target)
          placed = true
        } else people.push(person)
      }
      return { ...f, tags: { ...f.tags, people } }
    }))
    notePersonRenamed(from, target)
    setAllTags(prev => ({
      ...prev,
      people: withSuggestions(prev.people.filter(p => !sources.has(p.toLowerCase())), [target])
    }))
    markTagsChanged()
  }, [markTagsChanged])

  const isDefault = !!rootPath && folderKey(settings.defaultFolder) === folderKey(rootPath)
  const searchBar = <SearchBar key={searchBarKey} allTags={allTags} roots={libraryRoots} onSearch={handleSearch}
    favorites={favorites} />

  if (access !== 'ready') {
    return (
      <ThemeProvider theme={darkTheme}>
        <CssBaseline />
        <Box sx={{
          height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
          bgcolor: 'background.default', p: 2
        }}>
          <Box sx={{
            width: '100%', maxWidth: 380, p: 3, bgcolor: 'background.paper', borderRadius: 2,
            display: 'flex', flexDirection: 'column', gap: 1.5
          }}>
            <Typography variant="h6">Підключення до сервера</Typography>
            <ServerConnect />
            {access === 'checking' && (
              <Typography color="text.secondary">Перевірка сервера…</Typography>
            )}
            {access === 'offline' && (
              <>
                <Typography color="text.secondary">
                  Немає зв'язку з сервером. Перевірте, що API запущений і адреса починається з https://.
                </Typography>
                <Button variant="contained" onClick={() => setConnectAttempt(n => n + 1)}>Спробувати знову</Button>
              </>
            )}
            {access === 'need-key' && (
              <>
                <Typography color="text.secondary">
                  Сервер у мережі закритий ключем. Він написаний у консолі API і у файлі access-key.txt у каталозі кешу.
                </Typography>
                <TextField size="small" type="password" label="Ключ доступу" value={keyDraft} autoFocus
                  error={!!keyError} helperText={keyError}
                  onChange={e => { setKeyDraft(e.target.value); setKeyError('') }}
                  onKeyDown={e => { if (e.key === 'Enter' && keyDraft.trim()) submitKey() }} />
                <Button variant="contained" onClick={submitKey} disabled={!keyDraft.trim()}>Підключити</Button>
              </>
            )}
          </Box>
        </Box>
      </ThemeProvider>
    )
  }

  return (
    <ThemeProvider theme={darkTheme}>
      <CssBaseline />
      <Box sx={{
        display: 'flex', height: '100vh', overflow: 'hidden', bgcolor: 'background.default',
        // A phone's vh counts the space under its address bar, which cut off the bottom.
        '@supports (height: 100dvh)': { height: '100dvh' }
      }}>

        {/* Sidebar */}
        <SidebarFrame docked={!compact} open={navOpen} onClose={() => setNavOpen(false)}>
          <Box sx={{ p: 1.5, display: 'flex', alignItems: 'center', gap: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
            <PhotoLibraryIcon sx={{ color: 'primary.main', fontSize: 20 }} />
            <Typography variant="subtitle2" fontWeight={700} sx={{ flex: 1 }}>MediaTagger</Typography>
            <Tooltip title="Налаштування">
              <IconButton size="small" onClick={() => setSettingsOpen(true)} sx={{ color: 'text.secondary' }}>
                <SettingsIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Box>

          <Box sx={{ p: 1, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            {!remoteHides('select-library-folder', apiIsLocal) && (
              <Button fullWidth variant="outlined" size="small"
                startIcon={<FolderIcon />} onClick={handleSelectRoot}>
                {libraryRoots.length ? 'Додати папку' : 'Відкрити папку'}
              </Button>
            )}
            <TextField size="small" fullWidth placeholder="Додати шлях" value={pathDraft}
              onChange={e => setPathDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key !== 'Enter' || !pathDraft.trim()) return
                addRoot(pathDraft.trim())
                setPathDraft('')
                setNavOpen(false)
              }} />
            {settings.recentFolders.length > 0 && (
              <>
                <Button fullWidth variant="text" size="small"
                  startIcon={<HistoryIcon />}
                  onClick={e => setRecentAnchor(e.currentTarget)}
                  sx={{ justifyContent: 'flex-start', fontSize: '0.75rem', color: 'text.secondary' }}>
                  Нещодавні папки
                </Button>
                <Menu anchorEl={recentAnchor} open={!!recentAnchor}
                  onClose={() => setRecentAnchor(null)}
                  PaperProps={{ sx: { maxWidth: 360 } }}>
                  {settings.recentFolders.map(f => (
                    <MenuItem key={f} onClick={() => { openFolder(f); setRecentAnchor(null); setNavOpen(false) }}
                      sx={{ fontSize: '0.8rem' }}>
                      <FolderOpenIcon fontSize="small" sx={{ mr: 1, color: 'warning.main', flexShrink: 0 }} />
                      <Typography variant="body2" noWrap title={f}>{f}</Typography>
                      {settings.defaultFolder === f && (
                        <BookmarkIcon fontSize="small" sx={{ ml: 1, color: 'primary.main', flexShrink: 0 }} />
                      )}
                    </MenuItem>
                  ))}
                </Menu>
              </>
            )}
          </Box>

          {duplicates && libraryRoots.length > 0 && (
            <Box sx={{ px: 1, pb: 0.5 }}>
              <Button fullWidth size="small" variant="text" startIcon={<FileCopyIcon />}
                onClick={() => { setTab(DUPLICATES_VIEW); setNavOpen(false) }}
                sx={{
                  justifyContent: 'flex-start', fontSize: '0.75rem',
                  color: tab === DUPLICATES_VIEW ? 'primary.main' : 'text.secondary'
                }}>
                Дублікати
              </Button>
            </Box>
          )}

          {libraryRoots.length > 0 && (
            <Box sx={{ px: 1, pb: 0.5, display: 'flex', flexDirection: 'column', gap: 0.25 }}>
              {libraryRoots.map(folder => (
                <Box key={folderKey(folder)} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Button fullWidth size="small" variant="text"
                    onClick={() => { openFolder(folder); setNavOpen(false) }}
                    sx={{
                      justifyContent: 'flex-start', fontSize: '0.75rem', minWidth: 0,
                      color: folderKey(folder) === folderKey(rootPath) ? 'primary.main' : 'text.secondary',
                      fontWeight: folderKey(folder) === folderKey(rootPath) ? 700 : 400
                    }}>
                    <Typography variant="body2" noWrap title={folder}>{folder.split(/[\\/]/).pop()}</Typography>
                  </Button>
                  <IconButton size="small" title="Прибрати з бібліотеки" onClick={() => removeRoot(folder)}
                    sx={{ color: 'text.disabled' }}>
                    <Typography variant="caption">×</Typography>
                  </IconButton>
                </Box>
              ))}
            </Box>
          )}

          {rootPath && (
            <Box sx={{ px: 1, pb: 0.5, display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <Typography variant="caption" color="text.secondary" noWrap sx={{ flex: 1 }} title={rootPath}>
                {rootPath.split(/[\\/]/).pop()}
              </Typography>
              <Tooltip title={isDefault ? 'Прибрати як дефолтну' : 'Встановити як дефолтну'}>
                <IconButton size="small"
                  onClick={() => saveSettings({ ...settings, defaultFolder: isDefault ? '' : rootPath })}
                  sx={{ color: isDefault ? 'primary.main' : 'text.disabled' }}>
                  {isDefault ? <BookmarkIcon fontSize="small" /> : <BookmarkBorderIcon fontSize="small" />}
                </IconButton>
              </Tooltip>
            </Box>
          )}

          {!rootPath && settings.defaultFolder && (
            <Box sx={{ px: 1, pb: 1 }}>
              <Chip icon={<BookmarkIcon />}
                label={settings.defaultFolder.split(/[\\/]/).pop()}
                size="small" color="primary" variant="outlined"
                onClick={() => { openFolder(settings.defaultFolder); setNavOpen(false) }}
                title={settings.defaultFolder}
                sx={{ maxWidth: '100%', fontSize: '0.7rem' }} />
            </Box>
          )}

          <Box sx={{ flex: 1, overflowY: 'auto', py: 0.5 }}>
            {folderTree ? (
              <FolderTreeNode node={folderTree} selectedPath={currentFolder}
                onSelect={handleSelectFolder}
                onMakeSecret={secretFolders ? setMakeSecret : undefined}
                onRename={node => setRenameTarget({ path: node.path, name: node.name, kind: 'folder' })}
                onMove={node => setMoveTarget({ path: node.path, name: node.name, kind: 'folder' })}
                onSort={node => setSortFolder({ path: node.path, name: node.name })} />
            ) : (
              <Typography variant="caption" color="text.secondary" sx={{ p: 2, display: 'block' }}>
                Оберіть кореневу папку з медіафайлами
              </Typography>
            )}
          </Box>
        </SidebarFrame>

        {/* Main */}
        <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', borderBottom: '1px solid',
            borderColor: 'divider', bgcolor: 'background.paper' }}>
            {compact && (
              <IconButton aria-label="Папки" onClick={() => setNavOpen(true)} sx={{ mx: 0.5 }}>
                <MenuIcon />
              </IconButton>
            )}
            {/* Icons share a phone's width evenly; a little wider, the tabs scroll
                rather than push anything off the screen. */}
            <Tabs value={tab === DUPLICATES_VIEW ? false : tab} onChange={(_, v) => setTab(v)} sx={{ minHeight: 44, flex: phone ? 1 : undefined }}
              variant={phone ? 'fullWidth' : compact ? 'scrollable' : 'standard'} scrollButtons={false}>
              {VIEWS.map(view => (
                <Tab key={view.label} icon={view.icon} iconPosition="start" aria-label={view.label}
                  label={phone ? undefined : view.label}
                  sx={{ minHeight: 44, py: 0, minWidth: phone ? 0 : undefined }} />
              ))}
            </Tabs>
            {!compact && <Divider orientation="vertical" flexItem sx={{ mx: 1 }} />}
            {tab === 0 && !compact && (
              <Box sx={{ flex: 1 }}>
                {searchBar}
              </Box>
            )}
          </Box>
          {/* Beside the tabs a narrow screen has no room left for it */}
          {tab === 0 && compact && searchBar}

          {/* Indexing progress — the first scan of a folder is the slow one */}
          {scan && (
            <Box sx={{ px: 2, py: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
              <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, mb: 0.5 }}>
                <Typography variant="caption" color="text.secondary">
                  Індексація медіафайлів…
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
                  {scan.processed.toLocaleString('uk-UA')} / {scan.total.toLocaleString('uk-UA')}
                </Typography>
              </Box>
              <LinearProgress
                // Total is known up front, so this can show real progress rather than
                // an endless barber pole.
                variant={scan.total > 0 ? 'determinate' : 'indeterminate'}
                value={scan.total > 0 ? (scan.processed / scan.total) * 100 : 0}
                sx={{ height: 4, borderRadius: 2 }}
              />
            </Box>
          )}

          <Box sx={{ flex: 1, overflow: 'hidden', display: 'flex' }}>
            {/* On a desktop screen the tags panel is a column beside the content, so it
                takes its own room. Narrower, it slides in over the content: beside the
                gallery on a tablet, covering it on a phone, which keeps the gallery's
                place in the scroll for when the panel closes. */}
            <Box sx={{ flex: 1, minWidth: 0, overflow: 'auto', transition: 'margin-right 0.2s',
              mr: selection.length > 0 && compact && !phone ? '340px' : 0 }}>

              {/* Gallery — always mounted, hidden when not active. It fills the pane
                  and scrolls inside itself, which is what lets it draw only the
                  rows in view. */}
              <Box sx={{ display: tab === 0 ? 'flex' : 'none', flexDirection: 'column', height: '100%' }}>
                {currentFolder && (
                  <Typography variant="caption" color="text.secondary"
                    sx={{ px: 2, pt: 1, display: 'block', flexShrink: 0 }}>
                    {isSearching
                      ? `${searchFavorites ? 'Улюблені · ' : ''}Результати пошуку: ${files.length} файлів`
                      : currentFolder}
                  </Typography>
                )}
                {secretFolder && !isSearching ? (secretKey ? (
                  <SecretAlbum folderPath={secretFolder.path} vaultKey={secretKey} onLock={() => setUnlocked(null)} />
                ) : (
                  <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1.5 }}>
                    <LockIcon sx={{ fontSize: 48, color: 'text.disabled' }} />
                    <Typography color="text.secondary">Папка замкнена</Typography>
                    <Button variant="contained" onClick={() => setUnlocking(secretFolder)}>Відкрити</Button>
                  </Box>
                )) : <MediaGallery
                  groups={groups} orderedFiles={orderedFiles} loading={loadingFiles}
                  recursive={recursive} onRecursiveChange={handleRecursiveChange}
                  sortField={sortField} sortDir={sortDir} groupBy={groupBy}
                  onSortField={setSortField} onSortDir={setSortDir} onGroupBy={setGroupBy}
                  selectedPaths={selectedPaths}
                  onSelectionChange={setSelectedPaths}
                  onDoubleClick={file => {
                    setLightboxFullscreen(settings.doubleClickFullscreen !== false)
                    setLightboxFile(file)
                  }}
                  onDelete={file => setDeleteRequest([file])}
                  onRename={file => setRenameTarget({ path: file.filePath, name: file.fileName, kind: 'file' })}
                  onMove={file => setMoveTarget({ path: file.filePath, name: file.fileName, kind: 'file' })}
                  onToggleFavorite={favorites ? toggleFavorite : undefined}
                  // Search results come from many folders; each can be shown in its own.
                  onShowInFolder={isSearching ? handleShowInApp : undefined}
                  reveal={reveal}
                />}
              </Box>

              {/* Library — always mounted, hidden when not active */}
              <Box sx={{ display: tab === 1 ? 'block' : 'none', height: '100%' }}>
                <LibraryPanel roots={libraryRoots} refreshKey={tagsVersion}
                  active={tab === 1} onFilter={handleLibraryFilter} onPeopleRenamed={handlePeopleRenamed}
                  onOpenGroupRules={() => setRulesOpen(true)} />
              </Box>

              {/* Map — always mounted, hidden when not active — preserves zoom/pan state */}
              <Box sx={{ display: tab === 2 ? 'block' : 'none', height: '100%' }}>
                <MapView roots={mapRoots}
                  refreshKey={tagsVersion} active={tab === 2} onShowInApp={handleShowInApp}
                  closeViewerOnOutsideClick={!!settings.closeViewerOnOutsideClick}
                  copyPhoto={settings.copyPhotoOnCtrlC !== false} />
              </Box>

              {/* Faces — suggestions learned from the people already tagged */}
              <Box sx={{ display: tab === 3 ? 'block' : 'none', height: '100%' }}>
                <FacesPanel roots={libraryRoots} refreshKey={tagsVersion}
                  active={tab === 3} onTagsAdded={handleTagsSaved} onShowInApp={handleShowInApp}
                  doubleClickFullscreen={settings.doubleClickFullscreen !== false}
                  closeViewerOnOutsideClick={!!settings.closeViewerOnOutsideClick}
                  copyPhoto={settings.copyPhotoOnCtrlC !== false} />
              </Box>

              {/* Places — suggested from places already written on photos taken nearby */}
              <Box sx={{ display: tab === 4 ? 'block' : 'none', height: '100%' }}>
                <PlacesPanel roots={libraryRoots} refreshKey={tagsVersion}
                  active={tab === 4} onTagsAdded={handleTagsSaved} />
              </Box>

              <Box sx={{ display: tab === 5 ? 'block' : 'none', height: '100%' }}>
                <RecapsPanel roots={libraryRoots} active={tab === 5} onShowInApp={handleShowInApp}
                  closeViewerOnOutsideClick={!!settings.closeViewerOnOutsideClick}
                  copyPhoto={settings.copyPhotoOnCtrlC !== false} />
              </Box>

              {duplicates && (
                <Box sx={{ display: tab === DUPLICATES_VIEW ? 'block' : 'none', height: '100%' }}>
                  <DuplicatesPanel roots={libraryRoots} refreshKey={tagsVersion} active={tab === DUPLICATES_VIEW}
                    onDeleted={handleDeleted} onTagsMerged={handleTagsMerged} onShowInApp={handleShowInApp}
                    closeViewerOnOutsideClick={!!settings.closeViewerOnOutsideClick}
                    copyPhoto={settings.copyPhotoOnCtrlC !== false} />
                </Box>
              )}
            </Box>

            <TagsSidePanel
              // Under the viewer the panel lets go of its file. The viewer's sidebar may
              // change the tags meanwhile; coming back, the panel reads them afresh rather
              // than keep its older copy, whose next save would undo those changes.
              selection={lightboxFile ? NO_FILES : selection}
              docked={!compact}
              // The gallery keeps it open with nothing selected; the other tabs only for a selection.
              open={selection.length > 0 || (!compact && tab === 0 && !secretOnScreen)}
              onClose={() => setSelectedPaths([])}
              onSaved={handleTagsSaved}
              onAutoSaved={handleTagsAutoSaved}
              allTags={allTags}
              roots={libraryRoots}
              defaultPhotographer={settings.defaultPhotographer ?? ''}
              onDelete={setDeleteRequest}
              onMove={files => setMoveTarget({
                path: files[0].filePath, name: files[0].fileName, kind: 'file',
                files: files.map(file => ({ path: file.filePath, name: file.fileName }))
              })}
              onView={setLightboxFile}
              onFavorite={favorites ? handleFavorite : undefined}
              copiedPeople={copiedPeople}
              onCopyPeople={setCopiedPeople}
            />
          </Box>
        </Box>
      </Box>

      {/* Lightbox */}
      <LightboxViewer
        file={viewerFile}
        files={orderedFiles}
        onClose={() => { setLightboxFile(null); setLightboxFullscreen(false) }}
        fullscreen={lightboxFullscreen}
        copyPhoto={settings.copyPhotoOnCtrlC !== false}
        onNavigate={setLightboxFile}
        // The same panel as beside the gallery, for the photo on screen.
        renderInfo={(f, hide) => (
          <TagsSidePanel
            selection={[f]}
            docked
            open
            onClose={hide}
            onSaved={handleTagsSaved}
            onAutoSaved={handleTagsAutoSaved}
            allTags={allTags}
            roots={libraryRoots}
            defaultPhotographer={settings.defaultPhotographer ?? ''}
            onDelete={setDeleteRequest}
            onFavorite={favorites ? handleFavorite : undefined}
            copiedPeople={copiedPeople}
            onCopyPeople={setCopiedPeople}
          />
        )}
        onDelete={f => setDeleteRequest([f])}
        onRename={f => setRenameTarget({ path: f.filePath, name: f.fileName, kind: 'file' })}
        onMove={f => setMoveTarget({ path: f.filePath, name: f.fileName, kind: 'file' })}
        onToggleFavorite={favorites ? toggleFavorite : undefined}
        // In a folder the photo is in the gallery already.
        onShowInApp={isSearching ? handleShowInApp : undefined}
        closeOnOutsideClick={!!settings.closeViewerOnOutsideClick}
        paused={!!deleteRequest || !!renameTarget || !!moveTarget || !!sortFolder}
      />

      {/* Above the viewer, where a heart may have been clicked. A snackbar has no portal
          of its own, and this one is mounted only while it shows, so it goes inside the
          viewer whenever the viewer has the whole screen. */}
      {favoriteError && (
        <Portal container={overlayContainer}>
          <Snackbar open autoHideDuration={4000} onClose={() => setFavoriteError('')}
            message={favoriteError} sx={{ zIndex: 1400 }} />
        </Portal>
      )}

      <DeleteFilesDialog files={deleteRequest} onCancel={() => setDeleteRequest(null)} onDeleted={handleDeleted} />

      <RenameDialog target={renameTarget} onCancel={() => setRenameTarget(null)} onRenamed={handleRenamed} />

      <MoveDialog target={moveTarget} onCancel={() => setMoveTarget(null)}
        onMoved={(oldPath, result) => {
          setMoveTarget(null)
          if (!result.sealed) { void handleRenamed(oldPath, result); return }
          setSettings(result.settings)
          handleHidden(oldPath, result.path.replace(/[\\/][^\\/]+$/, ''))
        }}
        onMovedMany={(moved, done) => {
          if (done) setMoveTarget(null)
          const last = moved[moved.length - 1]
          if (last) setSettings(last.result.settings)
          const sealed = moved.filter(item => item.result.sealed)
          if (sealed.length) {
            const gone = new Set(sealed.map(item => item.oldPath))
            void window.electronAPI?.clearHttpCache?.()
            forgetPlaceSource(path => gone.has(path))
            setLightboxFile(prev => (prev && gone.has(prev.filePath) ? null : prev))
            setFiles(prev => prev.filter(file => !gone.has(file.filePath)))
          }
          if (done) setSelectedPaths([])
          if (sealed.length !== moved.length) {
            if (rootPath) loadFolderTree(rootPath).catch(() => {})
            if (currentFolder) void loadFiles(currentFolder)
          }
          loadAllTags(libraryRoots)
          markTagsChanged()
        }} />

      <MakeSecretDialog folder={makeSecret} onCancel={() => setMakeSecret(null)} onDone={path => handleHidden(path, path)} />

      <SecretUnlockDialog folder={unlocking} onCancel={() => setUnlocking(null)}
        onUnlocked={key => { setUnlocked({ path: unlocking!.path, key }); setUnlocking(null) }} />

      <SortFolderDialog folder={sortFolder} onCancel={() => setSortFolder(null)} onSorted={handleSorted} />

      <SettingsDialog open={settingsOpen} settings={settings} people={allTags.people}
        onChange={saveSettings} onClose={() => setSettingsOpen(false)}
        onOpenGroupRules={() => { setSettingsOpen(false); setRulesOpen(true) }} />

      <GroupRulesDialog open={rulesOpen} roots={libraryRoots} allTags={allTags}
        onApplied={handleRuleGroups} onClose={() => setRulesOpen(false)} />
    </ThemeProvider>
  )
}
