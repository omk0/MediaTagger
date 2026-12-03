import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  Box, Typography, Button, IconButton, Tooltip, LinearProgress, Chip, Alert, Skeleton, Tabs, Tab,
  Menu, MenuItem, ListItemIcon, ListItemText, Dialog, DialogTitle, DialogContent, DialogActions
} from '@mui/material'
import CheckIcon from '@mui/icons-material/Check'
import CloseIcon from '@mui/icons-material/Close'
import DoneAllIcon from '@mui/icons-material/DoneAll'
import RefreshIcon from '@mui/icons-material/Refresh'
import StopIcon from '@mui/icons-material/Stop'
import UndoIcon from '@mui/icons-material/Undo'
import MoreVertIcon from '@mui/icons-material/MoreVert'
import ReplayIcon from '@mui/icons-material/Replay'
import ManageSearchIcon from '@mui/icons-material/ManageSearch'
import FaceRetouchingNaturalIcon from '@mui/icons-material/FaceRetouchingNatural'
import {
  facesApi, mediaApi, FaceScanStatus, FaceScanKind, FaceScanPlan, FaceSuggestionsResponse, FaceSuggestion,
  PersonSuggestions, BulkTagsRequest, MediaFile, THUMB_SIZE, FEATURES, FEATURE_UNSUPPORTED
} from '../api/client'
import { isFeatureUnsupported } from '../features'
import { useFeature } from '../useFeature'
import { FaceAvatar } from './FaceAvatar'
import { LightboxViewer } from './LightboxViewer'
import { UnnamedFaces } from './UnnamedFaces'

// Often enough that the counter visibly moves, rare enough to stay out of the scan's way.
const STATUS_POLL_MS = 1500
const CARD_SIZE = 104
const CARD_GAP = 8
const HEADER_HEIGHT = 48
// Card plus the filename under it, and a little air before the next row.
const CARD_ROW_HEIGHT = CARD_SIZE + 22
const OVERSCAN_ROWS = 3
// "Add to all" only takes matches this close; weaker ones are left to be checked one by one.
const CONFIDENT_SCORE = 0.55

const SCAN_LABELS: Record<FaceScanKind, string> = {
  New: 'Пошук облич у бібліотеці…',
  All: 'Пересканування всієї бібліотеки…',
  Deep: 'Глибокий пошук на фото без облич…'
}

type SuggestionGroup = { person: string; total: number; items: FaceSuggestion[] }
type FaceRow =
  | { kind: 'header'; key: string; group: SuggestionGroup; remaining: number }
  | { kind: 'cards'; key: string; person: string; items: FaceSuggestion[] }
type View = 'suggestions' | 'rejected'

function buildFaceRows(groups: SuggestionGroup[], columns: number, sent: Map<string, number>): FaceRow[] {
  const rows: FaceRow[] = []
  const perRow = Math.max(1, columns)
  for (const group of groups) {
    const answered = (sent.get(group.person) ?? group.items.length) - group.items.length
    rows.push({ kind: 'header', key: `h:${group.person}`, group, remaining: group.total - answered })
    for (let i = 0; i < group.items.length; i += perRow) {
      const items = group.items.slice(i, i + perRow)
      // One face can be turned down as several people, so the person is part of the key.
      rows.push({ kind: 'cards', key: `c:${group.person}:${items[0].faceId}`, person: group.person, items })
    }
  }
  return rows
}

/** By name, not by how many are left: each answer changes the counts, and groups would swap places under the cursor. */
const byName = (a: SuggestionGroup, b: SuggestionGroup) => a.person.localeCompare(b.person, 'uk', { sensitivity: 'base' })

/** A rejection is a face and the person it is not. */
const rejectionKey = (item: FaceSuggestion, person: string) => `${item.faceId}|${person.toLowerCase()}`

interface Props {
  roots: string[]
  /** Bumped whenever tags change anywhere — a new tag is new training data. */
  refreshKey: number
  /** Only the visible tab polls and refetches. */
  active: boolean
  /** Fired after suggestions were accepted, with the tags the server added and, by file, the groups rules added. */
  onTagsAdded: (applied: BulkTagsRequest, ruleGroups?: Record<string, string[]>) => void
  /** Double-click opens the photo on the whole screen. */
  doubleClickFullscreen?: boolean
  closeViewerOnOutsideClick?: boolean
  copyPhoto?: boolean
  /** Opens the photo's folder in the gallery, with the photo in view. */
  onShowInApp?: (file: MediaFile) => void
}

function faceFile(item: FaceSuggestion): MediaFile {
  return {
    fileName: item.fileName, filePath: item.filePath, relativePath: '',
    type: item.type, size: 0, modified: '',
    tags: { people: [], place: '', groups: [], albums: [], notes: '' }
  }
}

/** Similarity → how the card is outlined. ArcFace scores above ~0.6 are near-certain. */
function scoreColor(score: number): string {
  if (score >= CONFIDENT_SCORE) return 'success.main'
  if (score >= 0.5) return 'warning.main'
  return 'divider'
}

/** The whole photo (or the video frame the face was seen in) with the face marked, so a crop can be judged in context. */
function FaceContext({ item }: { item: FaceSuggestion }) {
  return (
    <Box sx={{ position: 'relative', width: 260 }}>
      <Box component="img" src={mediaApi.getThumbnailUrl(item.filePath, THUMB_SIZE, item.time)} alt={item.fileName}
        crossOrigin="anonymous" sx={{ width: '100%', display: 'block', borderRadius: 0.5 }} />
      <Box sx={{
        position: 'absolute',
        left: `${item.x * 100}%`, top: `${item.y * 100}%`,
        width: `${item.w * 100}%`, height: `${item.h * 100}%`,
        border: '2px solid', borderColor: 'warning.main', borderRadius: 0.5
      }} />
      <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>
        {item.fileName} · схожість {Math.round(item.score * 100)}%
      </Typography>
    </Box>
  )
}

function CardAction({ title, color, onClick, children }: {
  title: string
  color: 'success' | 'error' | 'info'
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Tooltip title={title}>
      <IconButton size="small" onClick={onClick}
        sx={{ bgcolor: `${color}.dark`, p: 0.25, '&:hover': { bgcolor: `${color}.main` } }}>
        {children}
      </IconButton>
    </Tooltip>
  )
}

/** One face, with its answers shown on hover. A double-click opens the photo, so a match can be checked. */
function FaceCard({ item, onOpen, children }: {
  item: FaceSuggestion
  onOpen: (item: FaceSuggestion) => void
  children: React.ReactNode
}) {
  return (
    <Box onDoubleClick={() => onOpen(item)} sx={{
      position: 'relative', width: CARD_SIZE, flexShrink: 0, cursor: 'pointer',
      '&:hover .face-actions': { opacity: 1 }
    }}>
      <Tooltip title={<FaceContext item={item} />} placement="top" enterDelay={500}
        componentsProps={{ tooltip: { sx: { maxWidth: 'none', p: 1 } } }}>
        <Box>
          <FaceAvatar filePath={item.filePath} box={item} size={CARD_SIZE} variant="rounded"
            sx={{ border: '2px solid', borderColor: scoreColor(item.score) }} />
        </Box>
      </Tooltip>
      <Box className="face-actions" onDoubleClick={e => e.stopPropagation()} sx={{
        position: 'absolute', top: 4, right: 4, display: 'flex', gap: 0.5,
        opacity: 0, transition: 'opacity 0.15s'
      }}>
        {children}
      </Box>
      <Typography variant="caption" color="text.secondary" noWrap
        sx={{ display: 'block', fontSize: '0.65rem' }} title={item.fileName}>
        {item.fileName}
      </Typography>
    </Box>
  )
}

/** Faces under a header per person. Only the rows on screen are mounted — the same idea as the photo gallery. */
function FaceGroups({ groups, sent, header, card }: {
  groups: SuggestionGroup[]
  /** How many cards each person had when loaded, so a header can count what is left. */
  sent: Map<string, number>
  header: (group: SuggestionGroup, remaining: number) => React.ReactNode
  card: (item: FaceSuggestion, person: string) => React.ReactNode
}) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)

  const columns = Math.max(1, Math.floor((width + CARD_GAP) / (CARD_SIZE + CARD_GAP)))
  const rows = useMemo(() => buildFaceRows(groups, columns, sent), [groups, columns, sent])

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller,
    estimateSize: index => rows[index]?.kind === 'header' ? HEADER_HEIGHT : CARD_ROW_HEIGHT,
    overscan: OVERSCAN_ROWS
  })

  useLayoutEffect(() => {
    if (!scroller) return
    const measure = () => { if (scroller.clientWidth > 0) setWidth(scroller.clientWidth) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [scroller])

  useLayoutEffect(() => { virtualizer.measure() }, [virtualizer, rows, columns])

  return (
    <Box ref={setScroller} sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: 2, pt: 1 }}>
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
        {virtualizer.getVirtualItems().map(virtualRow => {
          const row = rows[virtualRow.index]
          if (!row) return null
          return (
            <div key={row.key} style={{
              position: 'absolute', top: 0, left: 0, width: '100%',
              height: virtualRow.size, transform: `translateY(${virtualRow.start}px)`
            }}>
              {row.kind === 'header' ? header(row.group, row.remaining) : (
                <Box sx={{ display: 'flex', gap: `${CARD_GAP}px` }}>
                  {row.items.map(item => (
                    <React.Fragment key={item.faceId}>{card(item, row.person)}</React.Fragment>
                  ))}
                </Box>
              )}
            </div>
          )
        })}
      </div>
    </Box>
  )
}

/** Asks before a pass that takes a while, saying how many files it will go over. */
function ScanConfirmDialog({ kind, plan, onCancel, onStart }: {
  kind: 'All' | 'Deep' | null
  /** Null while it is being counted; negative counts mean it could not be. */
  plan: FaceScanPlan | null
  onCancel: () => void
  onStart: () => void
}) {
  const count = kind === 'All' ? plan?.all : plan?.deep
  const known = count !== undefined && count >= 0
  const files = known ? count.toLocaleString('uk-UA') : '…'
  const resume = kind === 'All' && !!plan?.rescanPending
  return (
    <Dialog open={!!kind} onClose={onCancel} maxWidth="sm" fullWidth>
      <DialogTitle>
        {kind === 'Deep' ? 'Глибокий пошук облич' : resume ? 'Продовжити пересканування?' : 'Пересканувати всю бібліотеку?'}
      </DialogTitle>
      <DialogContent>
        {kind === 'All' ? (
          resume ? (
            <Typography variant="body2">
              Попереднє пересканування зупинилося на півдорозі. Залишилось файлів: <b>{files}</b>.
              Уже переглянуті вдруге пропускаються.
            </Typography>
          ) : (
            <>
              <Typography variant="body2" sx={{ mb: 1 }}>
                Обличчя буде знайдено заново в усіх файлах бібліотеки: <b>{files}</b>.
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Підтверджені й відхилені обличчя збережуться. Це триває приблизно стільки ж, скільки перший пошук;
                можна зупинити й потім продовжити з того ж місця. Файли, переглянуті глибоким пошуком, знову
                переглядаються глибоко.
              </Typography>
            </>
          )
        ) : (
          <>
            <Typography variant="body2" sx={{ mb: 1 }}>
              Файли, де не знайдено жодного чіткого обличчя: <b>{files}</b>. Кожен буде переглянуто ще раз, ретельніше:
            </Typography>
            <Box component="ul" sx={{ m: 0, pl: 2.5, mb: 1, typography: 'body2' }}>
              <li>у більшій роздільності — дрібні обличчя на групових і далеких фото;</li>
              <li>з вирівняною яскравістю — темні кадри й обличчя проти світла;</li>
              <li>повернутим на 90°, 180° і 270° — фото, збережені боком, і люди, що лежать;</li>
              <li>у відео — кадр щосекунди, а не раз на дві.</li>
            </Box>
            <Typography variant="body2" color="text.secondary">
              Це в кілька разів повільніше за звичайний пошук (на процесорі — близько півтори секунди на фото).
              Файли, вже переглянуті глибоко, пропускаються, тож зупинений пошук продовжиться з того ж місця.
            </Typography>
            {known && count === 0 && (
              <Alert severity="info" variant="outlined" sx={{ mt: 1.5 }}>
                Усі файли без облич уже переглянуто глибоко.
              </Alert>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Скасувати</Button>
        <Button variant="contained" onClick={onStart} disabled={!plan || count === 0}>
          {resume ? 'Продовжити' : 'Почати'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

export function FacesPanel({
  roots, refreshKey, active, onTagsAdded, doubleClickFullscreen = true,
  closeViewerOnOutsideClick, copyPhoto, onShowInApp
}: Props) {
  const [status, setStatus] = useState<FaceScanStatus | null>(null)
  const [data, setData] = useState<FaceSuggestionsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  // Faces already answered. A refetch that started before the answer would otherwise
  // bring the card back for a moment.
  const [decided, setDecided] = useState<Set<number>>(new Set())
  const [applyingAll, setApplyingAll] = useState(false)
  const [openFile, setOpenFile] = useState<MediaFile | null>(null)
  // Off until asked: the unnamed queue is a separate request and is not part of the suggestion load.
  const [nameUnknown, setNameUnknown] = useState(false)
  const [openFullscreen, setOpenFullscreen] = useState(false)
  const applyingAllRef = useRef(false)
  const loadedFor = useRef<string | null>(null)
  const scanWasActive = useRef(false)

  const [view, setView] = useState<View>('suggestions')
  const viewRef = useRef<View>('suggestions')
  viewRef.current = view
  const [rejected, setRejected] = useState<PersonSuggestions[] | null>(null)
  const [rejectedLoading, setRejectedLoading] = useState(false)
  // An older API keeps no list of the faces answered "no", or cannot rescan everything;
  // the first is explained on its tab, the second is not offered at all.
  const rejections = useFeature(FEATURES.faceRejections)
  const [rejectedUnsupported, setRejectedUnsupported] = useState(false)
  const rescan = useFeature(FEATURES.faceRescan)
  // Rejections answered on the rejected tab; the same idea as `decided`.
  const [restored, setRestored] = useState<Set<string>>(new Set())
  // A face given back to the suggestions may now be suggested again.
  const suggestionsStale = useRef(false)

  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)
  const [confirmKind, setConfirmKind] = useState<'All' | 'Deep' | null>(null)
  const [plan, setPlan] = useState<FaceScanPlan | null>(null)

  const load = useCallback((quiet = false) => {
    if (!roots.length) return
    if (!quiet) setLoading(true)
    facesApi.suggestions(roots)
      .then(r => setData(r.data))
      .catch(() => { loadedFor.current = null })
      .finally(() => setLoading(false))
  }, [roots])

  const loadRejected = useCallback(() => {
    if (!roots.length || rejections !== true) return
    setRejectedLoading(true)
    facesApi.rejections(roots)
      .then(r => setRejected(r.data))
      .catch(error => { if (isFeatureUnsupported(error)) setRejectedUnsupported(true) })
      .finally(() => setRejectedLoading(false))
  }, [roots, rejections])

  useEffect(() => {
    if (!roots.length || !active) return
    const signature = `${roots.join('\n')}|${refreshKey}`
    if (loadedFor.current === signature) return
    // A refetch after an accept keeps the cards on screen instead of flashing skeletons.
    const quiet = loadedFor.current?.startsWith(`${roots.join('\n')}|`) ?? false
    loadedFor.current = signature
    load(quiet)
  }, [roots, refreshKey, active, load])

  // Opening the tab, or a tag change while on it: rejections made elsewhere show up.
  useEffect(() => {
    if (active && view === 'rejected') loadRejected()
  }, [active, view, refreshKey, loadRejected])

  // Different library, different faces.
  useEffect(() => {
    setData(null)
    setDecided(new Set())
    setRejected(null)
    setRestored(new Set())
  }, [roots])

  useEffect(() => {
    if (!active) return
    let cancelled = false
    const tick = () => facesApi.status()
      .then(r => {
        if (cancelled) return
        setStatus(r.data)
        // The scan just finished: everything it found can now be suggested.
        if (scanWasActive.current && !r.data.active) {
          load(true)
          if (viewRef.current === 'rejected') loadRejected()
        }
        scanWasActive.current = r.data.active
      })
      .catch(() => {})
    tick()
    const timer = setInterval(tick, STATUS_POLL_MS)
    return () => { cancelled = true; clearInterval(timer) }
  }, [active, load, loadRejected])

  // The server answers at once from the model it has, and says when a newer one is on its way.
  const building = !!data?.building
  useEffect(() => {
    if (!active || !building) return
    const timer = setTimeout(() => load(true), 3000)
    return () => clearTimeout(timer)
  }, [active, building, load, data])

  const openFace = (item: FaceSuggestion) => {
    setOpenFullscreen(doubleClickFullscreen)
    setOpenFile(faceFile(item))
  }

  const switchView = (next: View) => {
    if (next === view) return
    if (next === 'rejected') setRestored(new Set())
    else if (suggestionsStale.current) {
      suggestionsStale.current = false
      load(true)
    }
    setView(next)
  }

  const markDecided = (items: FaceSuggestion[]) =>
    setDecided(prev => { const next = new Set(prev); items.forEach(i => next.add(i.faceId)); return next })

  const accept = async (person: string, items: FaceSuggestion[]) => {
    if (!items.length) return
    markDecided(items)
    try {
      const res = await facesApi.accept(items.map(i => ({ faceId: i.faceId, filePath: i.filePath, person })))
      onTagsAdded({ filePaths: items.map(i => i.filePath), people: [person], groups: [], albums: [] }, res.data.ruleGroups)
    } catch {
      // Put the cards back so the answer can be given again.
      setDecided(prev => { const next = new Set(prev); items.forEach(i => next.delete(i.faceId)); return next })
    }
  }

  const reject = async (person: string, items: FaceSuggestion[]) => {
    if (!items.length) return
    markDecided(items)
    try {
      await facesApi.reject(items.map(i => ({ faceId: i.faceId, filePath: i.filePath, person })))
    } catch {
      setDecided(prev => { const next = new Set(prev); items.forEach(i => next.delete(i.faceId)); return next })
    }
  }

  const markRestored = (person: string, items: FaceSuggestion[], on: boolean) =>
    setRestored(prev => {
      const next = new Set(prev)
      for (const item of items) {
        if (on) next.add(rejectionKey(item, person))
        else next.delete(rejectionKey(item, person))
      }
      return next
    })

  /** "It is them after all": confirms the face, which also lifts the rejection, and tags the file. */
  const acceptRejected = async (person: string, items: FaceSuggestion[]) => {
    if (!items.length) return
    markRestored(person, items, true)
    try {
      const res = await facesApi.accept(items.map(i => ({ faceId: i.faceId, filePath: i.filePath, person })))
      onTagsAdded({ filePaths: items.map(i => i.filePath), people: [person], groups: [], albums: [] }, res.data.ruleGroups)
    } catch {
      markRestored(person, items, false)
    }
  }

  /** Takes the "no" back: the face may be suggested as that person again. */
  const unreject = async (person: string, items: FaceSuggestion[]) => {
    if (!items.length) return
    markRestored(person, items, true)
    try {
      await facesApi.unreject(items.map(i => ({ faceId: i.faceId, filePath: i.filePath, person })))
      suggestionsStale.current = true
      // Answered on the suggestions tab once; it may come back there now.
      setDecided(prev => { const next = new Set(prev); items.forEach(i => next.delete(i.faceId)); return next })
    } catch {
      markRestored(person, items, false)
    }
  }

  const startScan = (kind: FaceScanKind = 'New') => {
    facesApi.scan(roots, kind).then(r => { setStatus(r.data); scanWasActive.current = r.data.active }).catch(() => {})
  }

  const askScan = (kind: 'All' | 'Deep') => {
    setMenuAnchor(null)
    setPlan(null)
    setConfirmKind(kind)
    facesApi.plan(roots)
      .then(r => setPlan(r.data))
      // Not knowing how many is no reason to refuse.
      .catch(() => setPlan({ all: -1, deep: -1, rescanPending: false }))
  }

  const people = useMemo(() => (data?.people ?? [])
    .map(p => ({ ...p, items: p.items.filter(i => !decided.has(i.faceId)) }))
    .filter(p => p.items.length > 0)
    .sort(byName), [data, decided])
  const sent = useMemo(() => new Map((data?.people ?? []).map(p => [p.person, p.items.length])), [data])

  const rejectedGroups = useMemo(() => (rejected ?? [])
    .map(p => ({ ...p, items: p.items.filter(i => !restored.has(rejectionKey(i, p.person))) }))
    .filter(p => p.items.length > 0)
    .sort(byName), [rejected, restored])
  const rejectedSent = useMemo(() => new Map((rejected ?? []).map(p => [p.person, p.items.length])), [rejected])
  const rejectedCount = rejectedGroups.reduce((n, g) => n + g.items.length, 0)

  // The percent is what the tooltip shows, so 80.4% (shown as 80) stays for a manual check.
  const above80 = people.reduce((n, g) => n + g.items.filter(i => Math.round(i.score * 100) > 80).length, 0)

  const acceptAbove80 = async () => {
    if (applyingAllRef.current) return
    applyingAllRef.current = true
    setApplyingAll(true)
    try {
      for (const group of people) {
        const high = group.items.filter(i => Math.round(i.score * 100) > 80)
        if (high.length) await accept(group.person, high)
      }
    } finally {
      applyingAllRef.current = false
      setApplyingAll(false)
    }
  }

  const coverOf = (person: string) =>
    data?.learned.find(l => l.name.toLowerCase() === person.toLowerCase())?.cover

  if (!roots.length) return (
    <Box sx={{ p: 3, textAlign: 'center' }}>
      <Typography color="text.secondary">Оберіть папку</Typography>
    </Box>
  )

  const skeletons = (
    <Box sx={{ flex: 1, minHeight: 0, px: 2, pt: 1, display: 'flex', flexWrap: 'wrap', alignContent: 'flex-start', gap: 1 }}>
      {Array.from({ length: 12 }).map((_, i) => (
        <Skeleton key={i} variant="rounded" width={CARD_SIZE} height={CARD_SIZE} />
      ))}
    </Box>
  )

  const message = (text: React.ReactNode) => (
    <Typography color="text.secondary" variant="body2" sx={{ textAlign: 'center', mt: 4, px: 4 }}>{text}</Typography>
  )

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {/* Scan state */}
      <Box sx={{ px: 2, py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
        {status && !status.available ? (
          <Alert severity="warning" variant="outlined">
            Розпізнавання облич недоступне: моделі не вдалося завантажити. Деталі — у журналі API.
          </Alert>
        ) : status?.active ? (
          <>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
              <Typography variant="caption" color="text.secondary">
                {SCAN_LABELS[status.kind] ?? SCAN_LABELS.New}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
                {status.processed.toLocaleString('uk-UA')} / {status.total.toLocaleString('uk-UA')}
              </Typography>
              <Tooltip title={status.kind === 'New'
                ? 'Зупинити (знайдене збережеться)'
                : 'Зупинити (знайдене збережеться, потім можна продовжити)'}>
                <IconButton size="small" onClick={() => facesApi.stop().then(r => setStatus(r.data)).catch(() => {})}>
                  <StopIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Box>
            <LinearProgress
              variant={status.total > 0 ? 'determinate' : 'indeterminate'}
              value={status.total > 0 ? (status.processed / status.total) * 100 : 0}
              sx={{ height: 4, borderRadius: 2 }}
            />
          </>
        ) : (
          <>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <FaceRetouchingNaturalIcon fontSize="small" sx={{ color: 'text.secondary' }} />
              <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
                {data ? `Облич у бібліотеці: ${data.facesTotal.toLocaleString('uk-UA')}` : 'Обличчя'}
              </Typography>
              <Button size="small" onClick={() => startScan()}>Шукати нові фото</Button>
              <Button size="small" variant={nameUnknown ? 'contained' : 'text'}
                onClick={() => setNameUnknown(v => !v)}>
                Безіменні
              </Button>
              {rescan === true && (
                <Tooltip title="Пересканування">
                  <IconButton size="small" onClick={e => setMenuAnchor(e.currentTarget)}>
                    <MoreVertIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
              <Tooltip title="Оновити">
                <IconButton size="small" onClick={() => { load(); if (view === 'rejected') loadRejected() }}>
                  <RefreshIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Box>
            {status?.rescanPending && rescan === true && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5 }}>
                <Typography variant="caption" color="warning.main" sx={{ flex: 1 }}>
                  Пересканування зупинено, переглянуто не все
                </Typography>
                <Button size="small" onClick={() => askScan('All')}>Продовжити</Button>
              </Box>
            )}
          </>
        )}
      </Box>

      <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)}>
        <MenuItem onClick={() => askScan('All')}>
          <ListItemIcon><ReplayIcon fontSize="small" /></ListItemIcon>
          <ListItemText
            primary={status?.rescanPending ? 'Продовжити пересканування' : 'Пересканувати все'}
            secondary="Знайти обличчя заново в усіх файлах" />
        </MenuItem>
        <MenuItem onClick={() => askScan('Deep')}>
          <ListItemIcon><ManageSearchIcon fontSize="small" /></ListItemIcon>
          <ListItemText
            primary="Глибокий пошук на фото без облич"
            secondary="Повільніше, зате бачить дрібні, темні й повернуті обличчя" />
        </MenuItem>
      </Menu>

      <ScanConfirmDialog kind={confirmKind} plan={plan}
        onCancel={() => setConfirmKind(null)}
        onStart={() => { if (confirmKind) startScan(confirmKind); setConfirmKind(null) }} />

      <Tabs value={view} onChange={(_, v: View) => switchView(v)} variant="fullWidth"
        sx={{ borderBottom: '1px solid', borderColor: 'divider', minHeight: 40, flexShrink: 0 }}>
        <Tab value="suggestions" label="Підказки" sx={{ minHeight: 40, fontSize: '0.75rem', py: 0 }} />
        <Tab value="rejected" label={rejected ? `Відхилені (${rejectedCount})` : 'Відхилені'}
          sx={{ minHeight: 40, fontSize: '0.75rem', py: 0 }} />
      </Tabs>

      {nameUnknown && (
        <UnnamedFaces roots={roots} names={(data?.learned ?? []).map(p => p.name)}
          onNamed={(filePath, person, ruleGroups) => onTagsAdded({
            filePaths: [filePath], people: [person], groups: [], albums: []
          }, ruleGroups)} />
      )}

      {view === 'suggestions' ? (
        <>
          {/* Who the model has learned so far */}
          {data && data.learned.length > 0 && (
            <Box sx={{ px: 2, py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                Впізнає за вашими тегами: {data.learned.length}
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                {data.learned.map(p => (
                  <Tooltip key={p.name} title={`Відомих облич: ${p.faces}`}>
                    <Chip
                      size="small"
                      variant="outlined"
                      label={p.name}
                      avatar={p.cover ? <FaceAvatar filePath={p.cover.filePath} box={p.cover} size={24} /> : undefined}
                    />
                  </Tooltip>
                ))}
              </Box>
            </Box>
          )}

          {above80 > 0 && (
            <Box sx={{ px: 2, pt: 1.5, flexShrink: 0 }}>
              <Button size="small" variant="contained" startIcon={<DoneAllIcon />}
                disabled={applyingAll} onClick={acceptAbove80}>
                Застосувати всі понад 80% ({above80})
              </Button>
            </Box>
          )}

          {!active ? null : loading && !data ? skeletons : data && data.learned.length === 0 ? message(
            <>
              Позначте людей у полі «Люди» хоча б на кількох фото — бажано там, де людина одна в кадрі.
              Програма навчиться впізнавати їх і підкаже, на яких ще фото вони є.
            </>
          ) : data && people.length === 0 ? message('Нових підказок немає') : (
            <FaceGroups groups={people} sent={sent}
              header={(group, remaining) => {
                const cover = coverOf(group.person)
                const confident = group.items.filter(i => i.score >= CONFIDENT_SCORE)
                return (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, height: HEADER_HEIGHT }}>
                    {cover && <FaceAvatar filePath={cover.filePath} box={cover} size={32} />}
                    <Typography variant="subtitle2" fontWeight={600}>{group.person}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      можливо ще на {remaining} фото
                    </Typography>
                    <Box sx={{ flex: 1 }} />
                    <Button size="small" color="inherit" onClick={() => reject(group.person, group.items)}
                      sx={{ color: 'text.secondary' }}>
                      Відхилити всі
                    </Button>
                    <Tooltip title="Лише збіги з високою схожістю (зелена рамка); решту перевірте поштучно">
                      <span>
                        <Button size="small" variant="outlined" startIcon={<DoneAllIcon />}
                          disabled={confident.length === 0}
                          onClick={() => accept(group.person, confident)}>
                          Додати на впевнені ({confident.length})
                        </Button>
                      </span>
                    </Tooltip>
                  </Box>
                )
              }}
              card={(item, person) => (
                <FaceCard item={item} onOpen={openFace}>
                  <CardAction title={`Так, це ${person}`} color="success" onClick={() => accept(person, [item])}>
                    <CheckIcon sx={{ fontSize: 16 }} />
                  </CardAction>
                  <CardAction title="Ні" color="error" onClick={() => reject(person, [item])}>
                    <CloseIcon sx={{ fontSize: 16 }} />
                  </CardAction>
                </FaceCard>
              )} />
          )}
        </>
      ) : (
        <>
          {rejectedGroups.length > 0 && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', px: 2, pt: 1.5, flexShrink: 0 }}>
              Обличчя, на які ви відповіли «Ні». Найсхожіші на людину — першими: серед них найімовірніші помилки.
              «Повернути» знову дозволяє підказувати це обличчя як цю людину.
            </Typography>
          )}
          {!active ? null : rejections === false || rejectedUnsupported ? message(FEATURE_UNSUPPORTED)
            : rejectedLoading && !rejected ? skeletons
            : rejected && rejectedGroups.length === 0 ? message('Відхилених облич немає') : (
            <FaceGroups groups={rejectedGroups} sent={rejectedSent}
              header={(group, remaining) => {
                const cover = coverOf(group.person)
                return (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, height: HEADER_HEIGHT }}>
                    {cover && <FaceAvatar filePath={cover.filePath} box={cover} size={32} />}
                    <Typography variant="subtitle2" fontWeight={600}>{group.person}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      відхилено: {remaining}
                    </Typography>
                    <Box sx={{ flex: 1 }} />
                    <Tooltip title="Ці обличчя знову зможуть з'являтися в підказках">
                      <Button size="small" color="inherit" startIcon={<UndoIcon />}
                        onClick={() => unreject(group.person, group.items)} sx={{ color: 'text.secondary' }}>
                        Повернути всі
                      </Button>
                    </Tooltip>
                  </Box>
                )
              }}
              card={(item, person) => (
                <FaceCard item={item} onOpen={openFace}>
                  <CardAction title={`Усе ж таки це ${person}`} color="success"
                    onClick={() => acceptRejected(person, [item])}>
                    <CheckIcon sx={{ fontSize: 16 }} />
                  </CardAction>
                  <CardAction title="Повернути в підказки" color="info" onClick={() => unreject(person, [item])}>
                    <UndoIcon sx={{ fontSize: 16 }} />
                  </CardAction>
                </FaceCard>
              )} />
          )}
        </>
      )}
      <LightboxViewer
        file={openFile}
        files={openFile ? [openFile] : []}
        onClose={() => setOpenFile(null)}
        onNavigate={setOpenFile}
        onOpenTags={() => setOpenFile(null)}
        onShowInApp={onShowInApp}
        fullscreen={openFullscreen}
        closeOnOutsideClick={closeViewerOnOutsideClick}
        copyPhoto={copyPhoto}
      />
    </Box>
  )
}
