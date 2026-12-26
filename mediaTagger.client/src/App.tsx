import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import {
  Box, CssBaseline, ThemeProvider, LinearProgress,
  Typography, Tabs, Tab, Divider, Button, TextField,
  Menu, MenuItem, Tooltip, IconButton, Drawer, Snackbar, Portal, useMediaQuery
} from '@mui/material'
import MenuIcon from '@mui/icons-material/Menu'
import FolderIcon from '@mui/icons-material/Folder'
import CreateNewFolderOutlinedIcon from '@mui/icons-material/CreateNewFolderOutlined'
import FolderOpenIcon from '@mui/icons-material/FolderOpen'
import MapIcon from '@mui/icons-material/Map'
import MapOutlinedIcon from '@mui/icons-material/MapOutlined'
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibrary'
import PhotoLibraryOutlinedIcon from '@mui/icons-material/PhotoLibraryOutlined'
import HistoryIcon from '@mui/icons-material/History'
import PhotoAlbumIcon from '@mui/icons-material/PhotoAlbum'
import VisibilityIcon from '@mui/icons-material/Visibility'
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff'
import PhotoAlbumOutlinedIcon from '@mui/icons-material/PhotoAlbumOutlined'
import FaceIcon from '@mui/icons-material/Face'
import FaceOutlinedIcon from '@mui/icons-material/FaceOutlined'
import AddLocationAltIcon from '@mui/icons-material/AddLocationAlt'
import AddLocationAltOutlinedIcon from '@mui/icons-material/AddLocationAltOutlined'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined'
import FileCopyIcon from '@mui/icons-material/FileCopy'
import FileCopyOutlinedIcon from '@mui/icons-material/FileCopyOutlined'
import SettingsIcon from '@mui/icons-material/Settings'
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined'
import AddPhotoAlternateIcon from '@mui/icons-material/AddPhotoAlternate'
import LockIcon from '@mui/icons-material/Lock'
import { FolderRow, FolderTreeNode } from './components/FolderTree'
import { MediaGallery } from './components/MediaGallery'
import { PANEL_WIDTH, TagsSidePanel } from './components/TagsSidePanel'
import { GlassLens } from './components/GlassLens'
import { SearchBar } from './components/SearchBar'
import { MapView } from './components/MapView'
import { LibraryPanel } from './components/LibraryPanel'
import { LightboxViewer } from './components/LightboxViewer'
import { DeleteFilesDialog } from './components/DeleteFilesDialog'
import { RenameDialog, RenameTarget } from './components/RenameDialog'
import { MoveDialog, MoveTarget, SortFolderDialog } from './components/MoveDialog'
import { HistoryButtons } from './components/HistoryButtons'
import { UploadDialog } from './components/UploadDialog'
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
  MediaFile, FileTags, FolderNode, AllTagsResponse, SearchRequest, BulkTagsRequest, FileDate, SortByDateResponse,
  checkServer, unlockServer, onAccessDenied, readAccessKey, FEATURES
} from './api/client'
import { remoteHides } from './remoteUi'
import { useFeature } from './useFeature'
import { forgetPlaceSource, useNoteViewed, useRefreshedPlaceSource } from './hooks/usePlaceSource'
import { describeApiError } from './utils/apiErrors'
import {
  folderKey, folderName, isInside, isListed, mergeListings, normalizeFolder, outerFolders, uniqueFolders
} from './utils/library'
import { GroupChange, regroup } from './utils/tagWrites'
import { TurnDegrees, canTurn, describeRotateFailures, turnedPatch } from './utils/rotate'
import { hiddenFiles, NONE_HIDDEN } from './utils/hiddenAlbums'
import { sortFiles, groupFiles, newestAtEnd, GalleryOrder } from './utils/mediaOrder'
import { GalleryAnchor } from './utils/galleryLayout'
import { Place, Search, TrailEntry, sameFiles } from './utils/trail'
import {
  forgetOpened, isCurrentStep, redirectFolders, usePlaceHistory, useViewerHistory
} from './hooks/useAppHistory'
import { useElectron } from './hooks/useElectron'
import { useGalleryOrders } from './hooks/useGalleryOrders'
import { useLook, useMacLayout } from './hooks/useLook'
import { notePersonRenamed, noteTagsUsed } from './hooks/useTagOrder'
import { browserBarColor, hasCaption, hasOutlineIcons, hasViewList, isApple } from './utils/look'
import { overlayContainer, themeFor } from './theme'
import { TAB_BAR_HEIGHT } from './theme/shared'

// The tabs in order, along the top or, in the iOS looks, the bottom. On top a phone has
// room for the icons only.
const VIEWS = [
  { label: 'Галерея', icon: <PhotoLibraryIcon fontSize="small" />, outline: <PhotoLibraryOutlinedIcon fontSize="small" /> },
  { label: 'Бібліотека', icon: <PhotoAlbumIcon fontSize="small" />, outline: <PhotoAlbumOutlinedIcon fontSize="small" /> },
  { label: 'Мапа', icon: <MapIcon fontSize="small" />, outline: <MapOutlinedIcon fontSize="small" /> },
  { label: 'Обличчя', icon: <FaceIcon fontSize="small" />, outline: <FaceOutlinedIcon fontSize="small" /> },
  { label: 'Місця', icon: <AddLocationAltIcon fontSize="small" />, outline: <AddLocationAltOutlinedIcon fontSize="small" /> },
  { label: 'Спогади', icon: <AutoAwesomeIcon fontSize="small" />, outline: <AutoAwesomeOutlinedIcon fontSize="small" /> }
]

// Opened from the sidebar rather than a tab: it is for tidying up now and then, and a
// phone's row of tabs has no room for a seventh.
const DUPLICATES_VIEW = VIEWS.length
const DUPLICATES = { label: 'Дублікати', icon: <FileCopyIcon fontSize="small" />, outline: <FileCopyOutlinedIcon fontSize="small" /> }

const MAX_RECENT = 8
const NO_FILES: MediaFile[] = []
// Often enough to look live, rare enough to stay out of the scan's way.
const SCAN_POLL_MS = 300

/** The folder as the trees of the library have it. */
function findFolder(nodes: (FolderNode | null | undefined)[], path: string): FolderNode | undefined {
  for (const node of nodes) {
    // Only the branch that leads there; a library has thousands of folders.
    if (!node || !isInside(path, node.path)) continue
    if (folderKey(node.path) === folderKey(path)) return node
    const found = findFolder(node.children, path)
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
      <Box className="mt-sidebar" sx={{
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
      PaperProps={{ className: 'mt-sidebar', sx: { width: 280, maxWidth: '85vw', backgroundImage: 'none' } }}>
      {children}
    </Drawer>
  )
}

export default function App() {
  const { selectFolder: pickFolder } = useElectron()
  const [settings, setSettings] = useState<AppSettings>({ defaultFolder: '', recentFolders: [], libraryFolders: [] })
  const [pathDraft, setPathDraft] = useState('')
  // By folderKey. A library folder that is not there has null: its drive may not be plugged in today.
  const [folderTrees, setFolderTrees] = useState<Record<string, FolderNode | null>>({})
  // Empty is the whole library: the photos of every folder in it as one gallery.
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
  // What the gallery shows the results of, or null when it lists a folder.
  const [search, setSearch] = useState<Search | null>(null)
  const isSearching = search !== null
  // Bumped when the gallery goes to a folder or another search, for the search bar to follow.
  const [searchBarKey, setSearchBarKey] = useState(0)
  // A file the gallery should scroll to and point out once it is listed.
  const [reveal, setReveal] = useState<{ path: string; at: number; offset?: number; end?: boolean } | null>(null)
  // The app has just started and is to show the newest photos once the library is listed.
  const [startAtNewest, setStartAtNewest] = useState(false)
  // Bumped to show the open folder in the tree again, also when its branch was closed since.
  const [treeReveal, setTreeReveal] = useState(0)
  const treeRef = useRef<HTMLElement>(null)
  // The picture the gallery is scrolled to.
  const galleryAnchor = useRef<GalleryAnchor | null>(null)
  const [recentAnchor, setRecentAnchor] = useState<null | HTMLElement>(null)
  const [uploadAnchor, setUploadAnchor] = useState<null | HTMLElement>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null)
  const [moveTarget, setMoveTarget] = useState<MoveTarget | null>(null)
  const [sortFolder, setSortFolder] = useState<{ path: string; name: string } | null>(null)
  const [rulesOpen, setRulesOpen] = useState(false)
  // The folder photos from this device are being added to.
  const [uploadFolder, setUploadFolder] = useState<string | null>(null)
  // Below md the sidebar is a drawer, open only while a folder is being picked.
  // App sets up the theme itself, so it reads the breakpoints from it directly.
  const look = useLook()
  const ios = isApple(look.look)
  const mac = useMacLayout()
  // The views are a list in the sidebar, and the bar over the page has its title instead of the tabs.
  const listed = hasViewList(look.look)
  const side = mac || listed
  const outlined = hasOutlineIcons(look.look)
  // The bars of iOS 26 float over the page instead of taking a strip of it.
  const floating = look.look === 'ios26' && !mac
  const theme = themeFor(look, mac)
  // The mobile layout keeps it a drawer in a window of any width.
  const narrow = useMediaQuery(theme.breakpoints.down('md'), { noSsr: true })
  const compact = narrow || look.layout === 'mobile'
  const phone = useMediaQuery(theme.breakpoints.down('sm'), { noSsr: true })
  const [navOpen, setNavOpen] = useState(false)
  // Browsing a folder includes everything below it unless the user says otherwise.
  const [recursive, setRecursive] = useState(true)
  const [scan, setScan] = useState<ScanProgress | null>(null)
  // The files listed are of one folder, not of the whole library or a search over it. Set with
  // the listing, not taken from currentFolder: that one changes while the old files are still shown.
  const [folderListed, setFolderListed] = useState(false)
  const [orders, setOrder] = useGalleryOrders()
  const orderOf = folderListed && settings.separateSorting !== false ? 'folder' : 'gallery'
  const { sortField, sortDir, groupBy } = orders[orderOf]
  const changeOrder = (patch: Partial<GalleryOrder>) => setOrder(orderOf, patch)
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
  const canUpload = useFeature(FEATURES.upload) === true
  const canUngroup = useFeature(FEATURES.removeGroups) === true
  const secretFolders = useFeature(FEATURES.secretFolders) === true
  const canRotate = useFeature(FEATURES.rotate) === true
  const canDate = useFeature(FEATURES.bulkDates) === true
  const canHideAlbums = useFeature(FEATURES.hiddenAlbums) === true
  // Photos of hidden albums are in the gallery for now, until the button over it or a restart.
  const [showHidden, setShowHidden] = useState(false)
  const [makeSecret, setMakeSecret] = useState<FolderNode | null>(null)
  const [unlocking, setUnlocking] = useState<FolderNode | null>(null)
  // The one unlocked folder. Its key is nowhere else, so clearing this locks it.
  const [unlocked, setUnlocked] = useState<{ path: string; key: CryptoKey } | null>(null)
  // Why the last favorite change, or hiding an album, did not stick.
  const [favoriteError, setFavoriteError] = useState('')
  const [rotateError, setRotateError] = useState('')
  // People copied in a tags panel, to paste onto the next photos: beside the gallery or in the viewer.
  const [copiedPeople, setCopiedPeople] = useState<string[]>([])

  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', browserBarColor(look))
  }, [look])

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

  // Photos of hidden albums are left out of folders, not of what was searched for.
  const hiddenPaths = useMemo(
    () => (isSearching ? NONE_HIDDEN : hiddenFiles(files, settings.hiddenAlbums)),
    [files, settings.hiddenAlbums, isSearching])
  // One being worked on stays until it is let go: Delete must not take photos nobody sees, and
  // the one just put into such an album would vanish from under its open panel or viewer.
  const inUse = [...selectedPaths, lightboxFile?.filePath, reveal && reveal.offset === undefined && !reveal.end ? reveal.path : undefined]
    .filter((path): path is string => !!path && hiddenPaths.has(path)).join('\n')
  const inGallery = useMemo(() => {
    if (showHidden || !hiddenPaths.size) return files
    const kept = new Set(inUse.split('\n'))
    return files.filter(f => !hiddenPaths.has(f.filePath) || kept.has(f.filePath))
  }, [files, hiddenPaths, showHidden, inUse])
  // The order on screen. It lives here rather than in the gallery because the
  // lightbox has to step through photos in the same order the grid shows them.
  const sorted = useMemo(() => sortFiles(inGallery, sortField, sortDir), [inGallery, sortField, sortDir])
  const groups = useMemo(() => groupFiles(sorted, groupBy), [sorted, groupBy])
  const orderedFiles = useMemo(
    () => (groupBy === 'none' ? sorted : groups.flatMap(g => g.files)),
    [sorted, groups, groupBy]
  )
  useEffect(() => {
    if (!startAtNewest) return
    // Another place was asked for before the library had loaded.
    if (currentFolder || isSearching) { setStartAtNewest(false); return }
    if (loadingFiles || !sorted.length) return
    setStartAtNewest(false)
    const newest = newestAtEnd(sorted, sortField, sortDir)
    if (newest) setReveal({ path: newest.filePath, at: Date.now(), end: true })
  }, [startAtNewest, currentFolder, isSearching, loadingFiles, sorted, sortField, sortDir])
  const libraryFolders = useMemo(() => settings.libraryFolders ?? [], [settings.libraryFolders])
  // The server turns down a request that names a folder it cannot find, so one drive left
  // unplugged would take the search, the map and the tags of all the others with it.
  const libraryRoots = useMemo(
    () => libraryFolders.filter(folder => folderTrees[folderKey(folder)] !== null),
    [libraryFolders, folderTrees])
  const mapRoots = useMemo(() => (currentFolder ? [currentFolder] : libraryRoots), [libraryRoots, currentFolder])

  const secretFolder = useMemo(() => {
    const node = currentFolder ? findFolder(Object.values(folderTrees), currentFolder) : undefined
    return node?.secret ? node : null
  }, [folderTrees, currentFolder])
  // The tree opens its branch by itself; here the row is brought into view. Not with
  // scrollIntoView, which on a phone would drag the closed drawer onto the screen.
  useEffect(() => {
    const tree = treeRef.current
    const row = currentFolder && !isSearching ? tree?.querySelector('.mt-on') : null
    if (!tree || !row) return
    const pane = tree.getBoundingClientRect()
    const { top, bottom } = row.getBoundingClientRect()
    if (top < pane.top || bottom > pane.bottom) tree.scrollTop += (top + bottom - pane.top - pane.bottom) / 2
  }, [currentFolder, isSearching, treeReveal])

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
      const saved = res.data
      const folders = uniqueFolders(saved.libraryFolders?.length ? saved.libraryFolders : [saved.defaultFolder])
      const next = { ...saved, libraryFolders: folders }
      if (folders.length && !saved.libraryFolders?.length) await saveSettings(next)
      else setSettings(next)
      setStartAtNewest(!!saved.openAtNewest)
      await openLibrary(folders)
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

  /** Answers with the library folders that are there, and reads their trees without waiting for them. */
  const loadFolderTrees = useCallback(async (folders: string[]) => {
    const there = await Promise.all(folders.map(folder =>
      // If the probe itself fails, trying the folder beats giving it up.
      mediaApi.folderExists(folder).then(r => r.data).catch(() => true)))
    // A tree read before stays on screen until the new one comes.
    setFolderTrees(prev => {
      const next: Record<string, FolderNode | null> = {}
      folders.forEach((folder, i) => {
        const key = folderKey(folder)
        if (!there[i]) next[key] = null
        else if (prev[key]) next[key] = prev[key]
      })
      return next
    })
    const roots = folders.filter((_, i) => there[i])
    for (const folder of roots) {
      mediaApi.getFolderTree(folder)
        .then(r => r.data)
        .catch((): FolderNode => ({ name: folderName(folder), path: folder, children: [] }))
        .then(tree => setFolderTrees(prev => ({ ...prev, [folderKey(folder)]: tree })))
    }
    return roots
  }, [])

  // The whole library takes longer to read than one folder. Whatever was asked for last is
  // what the gallery shows, even when an earlier answer comes after it.
  const listing = useRef(0)
  const list = useCallback(async (ofFolder: boolean, read: () => Promise<MediaFile[]>) => {
    const turn = ++listing.current
    setLoadingFiles(true)
    setFolderListed(ofFolder)
    setReveal(null)
    try {
      const found = await read()
      if (turn === listing.current) setFiles(found)
    } catch (e) {
      // The files of the folder before would pass for this one's.
      if (turn === listing.current) setFiles([])
      throw e
    } finally {
      if (turn === listing.current) setLoadingFiles(false)
    }
  }, [])

  // withSubfolders and roots are passed explicitly by who has just changed them, to load
  // with the new value without waiting for the state update to land.
  const loadFiles = useCallback(async (
    folder: string,
    { withSubfolders = recursive, roots = libraryRoots }: { withSubfolders?: boolean; roots?: string[] } = {}
  ) => {
    setSearch(null)
    setSelectedPaths([])
    await list(!!folder, async () => {
      if (folder) return (await mediaApi.getFiles(folder, withSubfolders)).data
      const places = withSubfolders ? outerFolders(roots) : roots
      const read = await Promise.allSettled(places.map(place => mediaApi.getFiles(place, withSubfolders)))
      const failed = read.find(r => r.status === 'rejected')
      // One folder that cannot be read does not hide the rest.
      if (failed && read.every(r => r.status === 'rejected')) throw failed.reason
      return mergeListings(read.map(r => (r.status === 'fulfilled' ? r.value.data : [])), roots)
    })
  }, [recursive, libraryRoots, list])

  const loadAllTags = useCallback(async (roots: string[]) => {
    if (!roots.length) { setAllTags({ people: [], groups: [], albums: [], places: [] }); return }
    const res = await mediaApi.getAllTags(roots)
    setAllTags(res.data)
  }, [])

  /** Shows the photos of the whole library, after its list of folders changed. */
  const openLibrary = useCallback(async (folders: string[]) => {
    setCurrentFolder('')
    setSearch(null)
    const roots = await loadFolderTrees(folders)
    loadFiles('', { roots }).catch(() => {})
    loadAllTags(roots).catch(() => {})
    if (roots.length) facesApi.scan(roots).catch(() => {})
  }, [loadFolderTrees, loadFiles, loadAllTags])

  /** Shows one folder of the library, or with an empty path all of it. */
  const showFolder = useCallback((path: string) => {
    setCurrentFolder(path)
    // What is typed there describes the search being left, not the folder.
    if (isSearching) setSearchBarKey(k => k + 1)
    loadFiles(path).catch(() => {})
  }, [isSearching, loadFiles])

  /** A folder that is in the library already is shown; a new one joins the photos of the others. */
  const openFolder = async (path: string) => {
    const folder = normalizeFolder(path)
    if (!folder) return
    const updated = addToRecent(folder, settings)
    if (libraryRoots.some(root => isInside(folder, root))) {
      saveSettings(updated)
      setTab(0)
      setSearchBarKey(k => k + 1)
      setCurrentFolder(folder)
      loadFiles(folder).catch(() => {})
      return
    }
    const folders = uniqueFolders([...libraryFolders, folder])
    // The API only serves folders that are in the library, so this one is saved before
    // anything is read from it.
    await saveSettings({ ...updated, libraryFolders: folders })
    setTab(0)
    setSearchBarKey(k => k + 1)
    await openLibrary(folders)
  }

  const removeRoot = async (folder: string) => {
    const folders = libraryFolders.filter(item => folderKey(item) !== folderKey(folder))
    await saveSettings({
      ...settings,
      libraryFolders: folders,
      // The server counts it as part of the library too.
      defaultFolder: folderKey(settings.defaultFolder) === folderKey(folder) ? '' : settings.defaultFolder
    })
    // Steps to it lead to what is left.
    redirectFolders(path => (folders.some(root => isInside(path, root)) ? path : ''))
    setSearchBarKey(k => k + 1)
    await openLibrary(folders)
  }

  const handleRecursiveChange = (withSubfolders: boolean) => {
    setRecursive(withSubfolders)
    loadFiles(currentFolder, { withSubfolders }).catch(() => {})
  }

  const selectFolder = (path: string) => {
    showFolder(path)
    setNavOpen(false)
    // The map shows the folder too; from any other view the list leads to its photos.
    if (side && VIEWS[tab]?.label !== 'Мапа') setTab(0)
  }

  const handleSelectRoot = async () => {
    const path = await pickFolder()
    if (path) openFolder(path)
  }

  const handleDeleted = (paths: string[], complete: boolean) => {
    forgetOpened()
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
    const folders = uniqueFolders(result.settings.libraryFolders ?? [])
    const nextFolder = mapStoredPath(currentFolder, oldPath, to)
    forgetOpened()
    redirectFolders(folder => mapStoredPath(folder, oldPath, to))
    setCurrentFolder(nextFolder)
    const openMoved = lightboxFile != null && mapStoredPath(lightboxFile.filePath, oldPath, to) !== lightboxFile.filePath
    const openNow = openMoved && lightboxFile ? mapStoredPath(lightboxFile.filePath, oldPath, to) : ''
    const openDir = openNow.replace(/[\\/][^\\/]+$/, '')
    const openStillListed = !openMoved || isListed(openNow, nextFolder, folders, recursive)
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
    const roots = await loadFolderTrees(folders)
    await loadFiles(folderToLoad, { roots }).catch(() => {})
    if (selected.length) setSelectedPaths(selected)
    loadAllTags(roots)
    facesApi.scan(roots).catch(() => {})
    markTagsChanged()
  }

  const handleSorted = async (result: SortByDateResponse) => {
    forgetOpened()
    setSettings(result.settings)
    setSortFolder(null)
    setLightboxFile(null)
    const roots = await loadFolderTrees(uniqueFolders(result.settings.libraryFolders ?? []))
    loadFiles(currentFolder, { roots }).catch(() => {})
    loadAllTags(roots)
    markTagsChanged()
  }

  const handleUploaded = async (added: string[]) => {
    const folder = uploadFolder
    setUploadFolder(null)
    if (!folder || !added.length) return
    // Photos bring coordinates of their own, and faces to look for.
    markTagsChanged()
    facesApi.scan(libraryRoots).catch(() => {})
    try {
      await loadFiles(currentFolder)
    } catch {
      return
    }
    setReveal({ path: added[0], at: Date.now() })
  }

  /** What was at this path is encrypted now, in secretPath, so nothing may go on showing or remembering it. */
  const handleHidden = (path: string, secretPath: string) => {
    const hidden = (item: string) => isInside(item, path)
    void window.electronAPI?.clearHttpCache?.()
    forgetPlaceSource(hidden)
    forgetOpened()
    redirectFolders(folder => (hidden(folder) ? secretPath : folder))
    setLightboxFile(null)
    setSelectedPaths([])
    setFiles(prev => prev.filter(f => !hidden(f.filePath)))
    if (currentFolder && hidden(currentFolder)) { setCurrentFolder(secretPath); setFiles([]) }
    void loadFolderTrees(libraryFolders)
    loadAllTags(libraryRoots).catch(() => {})
    markTagsChanged()
  }

  const handleSelectFolder = (node: FolderNode) => {
    // The server lists nothing of a secret folder, so reading it only empties the gallery.
    selectFolder(node.path)
    if (!node.secret) return
    setTab(0)
    if (!secretKey || node.path !== secretFolder?.path) setUnlocking(node)
  }

  // Delete in the gallery asks to delete whatever is selected. The viewer handles its
  // own Delete, and a key pressed while typing or in a dialog belongs there.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' || tab !== 0 || lightboxFile || settingsOpen || rulesOpen || deleteRequest || uploadFolder) return
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable="true"], .MuiModal-root')) return
      if (selection.length) setDeleteRequest(selection)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tab, lightboxFile, settingsOpen, rulesOpen, deleteRequest, uploadFolder, selection])

  // "Показати в галереї" from the map, faces, memories or a search: the photo's own
  // folder opens in the gallery, scrolled to it. On a desktop it is selected too, so its
  // tags are beside it; on a phone the panel would cover the gallery, so it is only shown.
  const handleShowInApp = useCallback(async (file: MediaFile) => {
    const folder = file.filePath.replace(/[\/\\][^\/\\]+$/, '')
    setCurrentFolder(folder)
    setTreeReveal(n => n + 1)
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
  }, [loadFiles, phone])

  const handleSearch = async (req: SearchRequest | null) => {
    if (!req) { loadFiles(currentFolder).catch(() => {}); return }
    // Asked of the library as it is now, also when it is an earlier search come back to.
    const { rootPath: _root, rootPaths: _roots, ...asked } = req
    setSearch(asked)
    await list(false, async () => {
      if (!libraryRoots.length) return []
      const res = await mediaApi.search({ ...req, rootPath: libraryRoots[0], rootPaths: libraryRoots })
      return mergeListings([res.data], libraryRoots)
    }).catch(() => {})
  }

  // The photo open in the viewer, and the place under it, are steps of the history.
  useViewerHistory('gallery', lightboxFile, file => { setLightboxFile(file); setLightboxFullscreen(false) })
  const place = useMemo<Place>(() => ({ tab, folder: currentFolder, search }), [tab, currentFolder, search])
  const restorePlace = async ({ id, place: asked, spot }: TrailEntry) => {
    if (access !== 'ready') return
    // A folder taken out of the library since is not served any more.
    const folder = libraryFolders.some(root => isInside(asked.folder, root)) ? asked.folder : ''
    if (folder !== asked.folder) redirectFolders(path => (path === asked.folder ? '' : path))
    setTab(asked.tab === DUPLICATES_VIEW && !duplicates ? 0 : asked.tab)
    setNavOpen(false)
    if (sameFiles(place, { ...asked, folder })) return
    setCurrentFolder(folder)
    setSelectedPaths([])
    setSearchBarKey(k => k + 1)
    try {
      if (asked.search) await handleSearch({ ...asked.search, rootPath: '' })
      else await loadFiles(folder)
    } catch {
      return
    }
    if (spot && isCurrentStep(id)) setReveal({ ...spot, at: Date.now() })
  }
  // While files are being read the gallery stands nowhere, and what is known is of the step before.
  usePlaceHistory(place, () => (loadingFiles ? undefined : galleryAnchor.current), entry => void restorePlace(entry))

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

  // Rules run over the library, and a group taken off a selection, touch only groups. An open tags panel hears of it from tagWrites.
  const handleRuleGroups = useCallback((change: GroupChange) => {
    setFiles(prev => prev.map(f => (change.removed[f.filePath]
      ? { ...f, tags: { ...f.tags, groups: regroup(f.tags.groups, f.filePath, change) } }
      : f)))
    handleTagsSaved({ filePaths: [], people: [], groups: [], albums: [] }, change.added)
  }, [handleTagsSaved])

  // With no date of its own in the tags a file goes by the one in its metadata, as the server lists it.
  const handleDated = useCallback((dates: FileDate[]) => {
    const byPath = new Map(dates.map(d => [d.filePath, d.date]))
    setFiles(prev => prev.map(f => (byPath.has(f.filePath)
      ? { ...f, tags: { ...f.tags, dateTaken: byPath.get(f.filePath) ?? f.exif?.dateTaken } }
      : f)))
    markTagsChanged()
  }, [markTagsChanged])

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

  // Turned one after another: a second click while the first turn is being written is
  // another turn, not the same one.
  const turning = useRef<Promise<void>>(Promise.resolve())
  const handleRotate = useCallback((targets: MediaFile[], degrees: TurnDegrees) => {
    const paths = targets.filter(canTurn).map(f => f.filePath)
    if (!paths.length) return
    turning.current = turning.current.then(async () => {
      try {
        const { rotated, failed } = (await mediaApi.rotate(paths, degrees)).data
        const patch = turnedPatch(rotated)
        setFiles(prev => prev.map(patch))
        setLightboxFile(prev => (prev ? patch(prev) : prev))
        setRotateError(describeRotateFailures(failed))
        if (!rotated.length) return
        markTagsChanged()
        // A face missed on a photo lying on its side may be found now.
        facesApi.scan(libraryRoots).catch(() => {})
      } catch (e) {
        setRotateError(describeApiError(e, 'Не вдалося повернути фото'))
      }
    })
  }, [libraryRoots, markTagsChanged])
  const rotateOne = useCallback(
    (file: MediaFile, degrees: TurnDegrees) => handleRotate([file], degrees), [handleRotate])

  const handleHideAlbum = async (album: string, hidden: boolean) => {
    try {
      const { data } = await settingsApi.hideAlbum(album, hidden)
      setSettings(prev => ({ ...prev, hiddenAlbums: data }))
      if (hidden) letGoOfHidden(data)
    } catch (e) {
      setFavoriteError(describeApiError(e, hidden ? 'Не вдалося приховати альбом' : 'Не вдалося показати альбом'))
    }
  }

  /** Photos selected before their album was hidden would stay in the gallery as being worked on. */
  const letGoOfHidden = (albums?: string[]) => {
    const gone = hiddenFiles(files, albums)
    setSelectedPaths(prev => prev.filter(path => !gone.has(path)))
    setReveal(null)
  }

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

  const searchBar = <SearchBar key={searchBarKey} initial={search} allTags={allTags} roots={libraryRoots} onSearch={handleSearch}
    favorites={favorites} />

  // Icons share a phone's width evenly; a little wider, the tabs scroll rather than push
  // anything off the screen. The bar of iOS has every icon over its name, on a phone too, and
  // so has the toolbar of Windows 98 where there is room; the headings of Windows 8 are names alone.
  const plainTabs = look.look === 'win8'
  const viewTabs = (
    <Tabs value={tab === DUPLICATES_VIEW ? false : tab} onChange={(_, v) => setTab(v)} sx={{ minHeight: 44, flex: phone ? 1 : undefined }}
      variant={phone && !plainTabs ? 'fullWidth' : compact && !ios ? 'scrollable' : 'standard'} scrollButtons={false}>
      {VIEWS.map(view => (
        <Tab key={view.label} icon={plainTabs ? undefined : view.icon} iconPosition={ios || look.look === 'win98' ? 'top' : 'start'}
          aria-label={view.label} label={phone && !ios && !plainTabs ? undefined : view.label}
          sx={{ minHeight: 44, py: 0, minWidth: phone ? 0 : undefined }} />
      ))}
    </Tabs>
  )
  // The gallery keeps the panel open with nothing selected; the other tabs only for a selection.
  const panelOpen = selection.length > 0 || (!compact && tab === 0 && !secretOnScreen)
  // With the margins it has in the look where it is a pane of its own.
  const panelRoom = PANEL_WIDTH + (floating ? 16 : 0)
  // On macOS 26 the photos go on under the toolbar. While a folder is read, its progress is there instead.
  const under = mac && look.look === 'ios26' && tab === 0 && !scan && !secretOnScreen
  // An encrypted folder takes no uploads: they would lie in it readable.
  const uploadRoots = libraryRoots.filter(folder => !folderTrees[folderKey(folder)]?.secret)
  const galleryHeader = libraryRoots.length > 0 && (
    <Box className="mt-bar" sx={{ px: 2, pt: 1, display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
      <Typography variant="caption" color="text.secondary" sx={{ flex: 1, minWidth: 0, wordBreak: 'break-word' }}>
        {isSearching
          ? `${search.favorite ? 'Улюблені · ' : ''}Результати пошуку: ${files.length} файлів`
          : currentFolder || (libraryRoots.length === 1 ? libraryRoots[0]
            : `Усі папки: ${libraryRoots.map(folderName).join(', ')}`)}
      </Typography>
      {hiddenPaths.size > 0 && (
        <Tooltip title="Фото з альбомів, прихованих на вкладці «Бібліотека»">
          <Button size="small" color="inherit" startIcon={showHidden ? <VisibilityIcon /> : <VisibilityOffIcon />}
            onClick={() => { if (showHidden) letGoOfHidden(settings.hiddenAlbums); setShowHidden(!showHidden) }}
            sx={{ flexShrink: 0, py: 0, textTransform: 'none', color: 'text.secondary' }}>
            {showHidden ? `Сховати ${hiddenPaths.size}` : `Приховано ${hiddenPaths.size} · Показати`}
          </Button>
        </Tooltip>
      )}
      {canUpload && !isSearching && !secretFolder && (currentFolder || uploadRoots.length > 0) && (
        <Tooltip title={`Додати фото й відео з цього пристрою ${currentFolder ? 'в цю папку' : 'в папку бібліотеки'}`}>
          <Button size="small" startIcon={<AddPhotoAlternateIcon />}
            onClick={e => {
              const folder = currentFolder || (uploadRoots.length === 1 ? uploadRoots[0] : '')
              if (folder) setUploadFolder(folder)
              else setUploadAnchor(e.currentTarget)
            }}
            sx={{ flexShrink: 0, py: 0, textTransform: 'none' }}>
            Додати
          </Button>
        </Tooltip>
      )}
    </Box>
  )
  const viewTitle = tab === DUPLICATES_VIEW ? 'Дублікати'
    : tab !== 0 ? VIEWS[tab].label
      : isSearching ? 'Результати пошуку'
        : currentFolder ? folderName(currentFolder) : VIEWS[0].label

  if (access !== 'ready') {
    return (
      <ThemeProvider theme={theme}>
        <CssBaseline enableColorScheme={look.look !== 'standard'} />
        <Box className="mt-gate" sx={{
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
    <ThemeProvider theme={theme}>
      <CssBaseline enableColorScheme={look.look !== 'standard'} />
      {hasCaption(look.look) && (
        <Box className="mt-caption"><PhotoLibraryIcon /><span>{viewTitle} — MediaTagger</span></Box>
      )}
      <Box className="mt-app" sx={{
        display: 'flex', height: '100vh', overflow: 'hidden', bgcolor: 'background.default',
        pb: ios && !floating && !mac ? `${TAB_BAR_HEIGHT}px` : undefined,
        // A phone's vh counts the space under its address bar, which cut off the bottom.
        '@supports (height: 100dvh)': { height: '100dvh' }
      }}>

        {/* Sidebar */}
        <SidebarFrame docked={!compact} open={navOpen} onClose={() => setNavOpen(false)}>
          {!listed && (
            <Box className="mt-nav" sx={{ p: 1.5, display: 'flex', alignItems: 'center', gap: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
              <PhotoLibraryIcon sx={{ color: 'primary.main', fontSize: 20 }} />
              {/* Under a bar with the name of the app this one says what the pane holds. */}
              <Typography className="mt-nav-title" variant="subtitle2" fontWeight={700} sx={{ flex: 1 }}>
                {hasCaption(look.look) ? 'Папки' : 'MediaTagger'}
              </Typography>
              <Tooltip title="Налаштування">
                <IconButton size="small" onClick={() => setSettingsOpen(true)} sx={{ color: 'text.secondary' }}>
                  <SettingsIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Box>
          )}

          {/* On a Mac and in most of Windows the views are a list here. The gallery is the whole library, so with one of the
              folders open that row is the chosen one, not the gallery's. */}
          {side && (
            <Box className="mt-views" component="nav">
              <Typography className="mt-heading">Фототека</Typography>
              {[...VIEWS, ...(duplicates && libraryRoots.length > 0 ? [DUPLICATES] : [])].map((view, i) => {
                const chosen = tab === i && (i !== 0 || isSearching || !currentFolder)
                return (
                  <Button key={view.label} className={chosen ? 'mt-row mt-on' : 'mt-row'} fullWidth size="small" variant="text"
                    startIcon={outlined ? view.outline : view.icon} aria-current={tab === i ? 'page' : undefined}
                    onClick={() => {
                      // Back from another view the search is still there; the folder gives way to all of them.
                      if (i === 0 && (tab === 0 ? currentFolder || isSearching : currentFolder && !isSearching)) showFolder('')
                      setTab(i)
                      setNavOpen(false)
                    }} sx={{ justifyContent: 'flex-start' }}>
                    {view.label}
                  </Button>
                )
              })}
              <Typography className="mt-heading">Папки</Typography>
            </Box>
          )}

          <Box className="mt-add" sx={{ p: 1, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            {!remoteHides('select-library-folder', apiIsLocal) && (
              // In a list of rows it is one more row, not a button across the whole pane.
              <Button className={listed ? 'mt-row' : undefined} fullWidth variant={listed ? 'text' : 'outlined'} size="small"
                startIcon={outlined ? <CreateNewFolderOutlinedIcon /> : <FolderIcon />} onClick={handleSelectRoot}
                sx={listed ? { justifyContent: 'flex-start' } : undefined}>
                Додати папку
              </Button>
            )}
            <TextField size="small" fullWidth placeholder="Додати шлях" value={pathDraft}
              onChange={e => setPathDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key !== 'Enter' || !pathDraft.trim()) return
                openFolder(pathDraft.trim())
                setPathDraft('')
                setNavOpen(false)
              }} />
            {settings.recentFolders.length > 0 && (
              <>
                <Button className="mt-row" fullWidth variant="text" size="small"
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
                    </MenuItem>
                  ))}
                </Menu>
              </>
            )}
          </Box>

          {!side && duplicates && libraryRoots.length > 0 && (
            <Box sx={{ px: 1, pb: 0.5 }}>
              <Button className={tab === DUPLICATES_VIEW ? 'mt-row mt-on' : 'mt-row'} fullWidth size="small" variant="text" startIcon={<FileCopyIcon />}
                onClick={() => { setTab(DUPLICATES_VIEW); setNavOpen(false) }}
                sx={{
                  justifyContent: 'flex-start', fontSize: '0.75rem',
                  color: tab === DUPLICATES_VIEW ? 'primary.main' : 'text.secondary'
                }}>
                Дублікати
              </Button>
            </Box>
          )}

          <Box ref={treeRef} className={side && (tab !== 0 || isSearching) ? 'mt-tree mt-dim' : 'mt-tree'} sx={{ flex: 1, overflowY: 'auto', py: 0.5 }}>
            {libraryFolders.length > 0 && (
              // In the list of views the row «Галерея» above is lit for the same photos, so this one is only tinted.
              <Box className={side ? 'mt-dim' : undefined}>
                <FolderRow name="Усі папки" icon={<PhotoLibraryIcon />} selected={!currentFolder && !isSearching}
                  onSelect={() => selectFolder('')} />
              </Box>
            )}
            {libraryFolders.map(folder => {
              const node = folderTrees[folderKey(folder)]
              const remove = () => { void removeRoot(folder) }
              return node ? (
                <FolderTreeNode key={folderKey(folder)} node={node} selectedPath={isSearching ? '' : currentFolder}
                  startExpanded={libraryFolders.length === 1}
                  revealed={treeReveal}
                  onSelect={handleSelectFolder}
                  onMakeSecret={secretFolders ? setMakeSecret : undefined}
                  onRename={n => setRenameTarget({ path: n.path, name: n.name, kind: 'folder' })}
                  onMove={n => setMoveTarget({ path: n.path, name: n.name, kind: 'folder' })}
                  onSort={n => setSortFolder({ path: n.path, name: n.name })}
                  onRemove={remove} />
              ) : (
                // Still being read, or its drive is not there.
                <FolderRow key={folderKey(folder)} name={folderName(folder)} onRemove={remove} disabled
                  title={node === null ? `${folder} — недоступна` : folder} />
              )
            })}
            {libraryFolders.length === 0 && (
              <Typography variant="caption" color="text.secondary" sx={{ p: 2, display: 'block' }}>
                Додайте папку з фото й відео. Папок може бути кілька — вони зливаються в одну галерею.
              </Typography>
            )}
          </Box>

          {/* The last item of a navigation pane, under everything that leads to photos. */}
          {listed && (
            <Box className="mt-foot">
              <Button className="mt-row" fullWidth size="small" variant="text" startIcon={outlined ? <SettingsOutlinedIcon /> : <SettingsIcon />}
                onClick={() => { setSettingsOpen(true); setNavOpen(false) }} sx={{ justifyContent: 'flex-start' }}>
                Налаштування
              </Button>
            </Box>
          )}
        </SidebarFrame>

        {/* Main */}
        <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' }}>
          <Box className={under ? 'mt-nav mt-under' : 'mt-nav'} sx={{ display: 'flex', alignItems: 'center', borderBottom: '1px solid',
            borderColor: 'divider', bgcolor: 'background.paper', right: under && panelOpen ? panelRoom : 0 }}>
            {compact && (
              <IconButton aria-label="Папки" onClick={() => setNavOpen(true)} sx={{ mx: 0.5 }}>
                <MenuIcon />
              </IconButton>
            )}
            {/* A phone has a button or a swipe of its own for it, and no room here. */}
            {!phone && <HistoryButtons />}
            {!ios && !listed && viewTabs}
            {(ios || listed) && <Typography className="mt-nav-title" component="h1">{viewTitle}</Typography>}
            {(mac || (listed && !phone)) && tab === 0 && searchBar}
            {!compact && !ios && !listed && <Divider orientation="vertical" flexItem sx={{ mx: 1 }} />}
            {tab === 0 && !compact && !ios && !listed && (
              <Box sx={{ flex: 1 }}>
                {searchBar}
              </Box>
            )}
          </Box>
          {/* Beside the tabs a narrow screen has no room left for it; iOS keeps it under the title */}
          {tab === 0 && (listed ? phone : (compact || ios) && !floating && !mac) && searchBar}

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

          <Box className="mt-page" sx={{ flex: 1, overflow: 'hidden', display: 'flex', position: 'relative' }}>
            {/* On a desktop screen the tags panel is a column beside the content, so it
                takes its own room. Narrower, it slides in over the content: beside the
                gallery on a tablet, covering it on a phone, which keeps the gallery's
                place in the scroll for when the panel closes. */}
            <Box sx={{ flex: 1, minWidth: 0, overflow: 'auto', transition: 'margin-right 0.2s',
              mr: selection.length > 0 && compact && !phone ? `${panelRoom}px` : 0 }}>

              {/* Gallery — always mounted, hidden when not active. It fills the pane
                  and scrolls inside itself, which is what lets it draw only the
                  rows in view. */}
              <Box className="mt-gallery" sx={{ display: tab === 0 ? 'flex' : 'none', flexDirection: 'column', height: '100%' }}>
                {secretFolder && !isSearching ? (
                  <>
                    {galleryHeader}
                    {secretKey ? (
                      <SecretAlbum folderPath={secretFolder.path} vaultKey={secretKey} onLock={() => setUnlocked(null)} />
                    ) : (
                      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1.5 }}>
                        <LockIcon sx={{ fontSize: 48, color: 'text.disabled' }} />
                        <Typography color="text.secondary">Папка замкнена</Typography>
                        <Button variant="contained" onClick={() => setUnlocking(secretFolder)}>Відкрити</Button>
                      </Box>
                    )}
                  </>
                ) : <MediaGallery
                  under={under}
                  header={galleryHeader}
                  groups={groups} orderedFiles={orderedFiles} loading={loadingFiles}
                  recursive={recursive} onRecursiveChange={handleRecursiveChange}
                  sortField={sortField} sortDir={sortDir} groupBy={groupBy}
                  onSortField={value => changeOrder({ sortField: value })}
                  onSortDir={value => changeOrder({ sortDir: value })}
                  onGroupBy={value => changeOrder({ groupBy: value })}
                  selectedPaths={selectedPaths}
                  onSelectionChange={setSelectedPaths}
                  onDoubleClick={file => {
                    setLightboxFullscreen(settings.doubleClickFullscreen !== false)
                    setLightboxFile(file)
                  }}
                  onDelete={file => setDeleteRequest([file])}
                  onRename={file => setRenameTarget({ path: file.filePath, name: file.fileName, kind: 'file' })}
                  onMove={file => setMoveTarget({ path: file.filePath, name: file.fileName, kind: 'file' })}
                  onRotate={canRotate ? rotateOne : undefined}
                  onToggleFavorite={favorites ? toggleFavorite : undefined}
                  // These come from many folders; each can be shown in its own.
                  onShowInFolder={isSearching || !currentFolder ? handleShowInApp : undefined}
                  library={!currentFolder}
                  reveal={reveal}
                  anchor={galleryAnchor}
                />}
              </Box>

              {/* Library — always mounted, hidden when not active */}
              <Box sx={{ display: tab === 1 ? 'block' : 'none', height: '100%' }}>
                <LibraryPanel roots={libraryRoots} refreshKey={tagsVersion}
                  active={tab === 1} onFilter={handleLibraryFilter} onPeopleRenamed={handlePeopleRenamed}
                  hiddenAlbums={settings.hiddenAlbums} onHideAlbum={canHideAlbums ? handleHideAlbum : undefined}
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
              open={panelOpen}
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
              onRotate={canRotate ? handleRotate : undefined}
              onView={setLightboxFile}
              onFavorite={favorites ? handleFavorite : undefined}
              onRegrouped={canUngroup ? handleRuleGroups : undefined}
              onDated={canDate ? handleDated : undefined}
              copiedPeople={copiedPeople}
              onCopyPeople={setCopiedPeople}
            />

            {floating && (
              <Box className="mt-float" sx={{ right: panelOpen && !phone ? panelRoom : 0 }}>
                <Box className="mt-tabbar" component="nav"><GlassLens />{viewTabs}</Box>
                {tab === 0 && <Box className="mt-float-search"><GlassLens />{searchBar}</Box>}
              </Box>
            )}
          </Box>
        </Box>

        {ios && !floating && !mac && (
          <Box className="mt-tabbar" component="nav">
            {/* The pictures of iOS 6 are filled with light from above, the chosen one with blue. */}
            {look.look === 'ios6' && (
              <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
                <defs>
                  <linearGradient id="mt-lit" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#d5ecfc" /><stop offset="1" stopColor="#2084e4" />
                  </linearGradient>
                  <linearGradient id="mt-unlit" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#a8a8a8" /><stop offset="1" stopColor="#6a6a6a" />
                  </linearGradient>
                </defs>
              </svg>
            )}
            {viewTabs}
          </Box>
        )}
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
        onRotate={canRotate ? rotateOne : undefined}
        onToggleFavorite={favorites ? toggleFavorite : undefined}
        // In a folder the photo is in the gallery already.
        onShowInApp={isSearching ? handleShowInApp : undefined}
        closeOnOutsideClick={!!settings.closeViewerOnOutsideClick}
        paused={!!deleteRequest || !!renameTarget || !!moveTarget || !!sortFolder}
      />

      {/* Above the viewer, where a heart or a turn may have been clicked. A snackbar has no portal
          of its own, and this one is mounted only while it shows, so it goes inside the
          viewer whenever the viewer has the whole screen. */}
      {(favoriteError || rotateError) && (
        <Portal container={overlayContainer}>
          <Snackbar open autoHideDuration={4000} onClose={() => { setFavoriteError(''); setRotateError('') }}
            message={rotateError || favoriteError} sx={{ zIndex: 1400 }} />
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
          forgetOpened()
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
            loadFiles(currentFolder).catch(() => {})
          }
          loadAllTags(libraryRoots).catch(() => {})
          markTagsChanged()
        }} />

      <MakeSecretDialog folder={makeSecret} onCancel={() => setMakeSecret(null)} onDone={path => handleHidden(path, path)} />

      <SecretUnlockDialog folder={unlocking} onCancel={() => setUnlocking(null)}
        onUnlocked={key => { setUnlocked({ path: unlocking!.path, key }); setUnlocking(null) }} />

      <SortFolderDialog folder={sortFolder} onCancel={() => setSortFolder(null)} onSorted={handleSorted} />

      {/* The gallery of all the folders does not say which one the photos are for. */}
      <Menu anchorEl={uploadAnchor} open={!!uploadAnchor} onClose={() => setUploadAnchor(null)}
        PaperProps={{ sx: { maxWidth: 360 } }}>
        {uploadRoots.map(folder => (
          <MenuItem key={folder} title={folder} onClick={() => { setUploadAnchor(null); setUploadFolder(folder) }}>
            <FolderIcon fontSize="small" sx={{ mr: 1, color: 'warning.main', flexShrink: 0 }} />
            <Typography variant="body2" noWrap>{folderName(folder)}</Typography>
          </MenuItem>
        ))}
      </Menu>

      <UploadDialog folder={uploadFolder} onClose={added => void handleUploaded(added)} />

      <SettingsDialog open={settingsOpen} settings={settings} people={allTags.people}
        onChange={saveSettings} onClose={() => setSettingsOpen(false)}
        onOpenGroupRules={() => { setSettingsOpen(false); setRulesOpen(true) }} />

      <GroupRulesDialog open={rulesOpen} roots={libraryRoots} allTags={allTags}
        onApplied={handleRuleGroups} onClose={() => setRulesOpen(false)} />
    </ThemeProvider>
  )
}
