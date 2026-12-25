import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  Alert, Box, Button, Checkbox, Chip, FormControlLabel, IconButton, LinearProgress, Tab, Tabs, Tooltip, Typography
} from '@mui/material'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import DoneAllIcon from '@mui/icons-material/DoneAll'
import FavoriteIcon from '@mui/icons-material/Favorite'
import FileCopyIcon from '@mui/icons-material/FileCopy'
import SearchIcon from '@mui/icons-material/Search'
import StopIcon from '@mui/icons-material/Stop'
import {
  duplicatesApi, mediaApi, DuplicateFile, DuplicateGroup, DuplicateKeepReason, DuplicateKind, DuplicateResults,
  DuplicateScanStatus, FileTags, MediaFile, THUMB_SIZE
} from '../api/client'
import { describeApiError } from '../utils/apiErrors'
import { captureDateMs } from '../utils/mediaOrder'
import {
  cleanupPlan, extraPaths, formatBytes, losesAll, lostTags, markedFiles, plural, remainingGroups
} from '../utils/duplicates'
import { DeleteFilesDialog } from './DeleteFilesDialog'
import { FAVORITE_COLOR } from './FavoriteButton'
import { useViewerHistory } from '../hooks/useAppHistory'
import { LightboxViewer } from './LightboxViewer'
import { Thumbnail } from './Thumbnail'

// Often enough that the counter visibly moves.
const STATUS_POLL_MS = 1000
const CARD_WIDTH = 208
const PREVIEW_HEIGHT = 150
// A group before it is measured: its header and one row of cards.
const GROUP_HEIGHT = 380
const OVERSCAN_GROUPS = 2
/** Tags shown on a card before the rest is folded into "+N". */
const MAX_TAGS = 5

const KEEP_REASONS: Record<DuplicateKeepReason, string> = {
  Resolution: 'Найбільша роздільність',
  Tags: 'Має більше тегів',
  Metadata: 'Зберегло дату зйомки чи координати',
  Original: 'Оригінал із камери, а не конвертована копія',
  Size: 'Більший файл: менше стиснення',
  Name: 'Назва оригіналу, а не копії',
  None: 'Файли рівноцінні; цей старіший або має коротший шлях'
}

interface Props {
  roots: string[]
  /** Bumped whenever tags or files change anywhere. */
  refreshKey: number
  /** Only the visible screen polls and refetches. */
  active: boolean
  onDeleted: (paths: string[], complete: boolean) => void
  /** Files that took over tags of their deleted copies, with the tags they have now. */
  onTagsMerged: (merged: Record<string, FileTags>) => void
  /** Opens the photo's folder in the gallery, with the photo in view. */
  onShowInApp?: (file: MediaFile) => void
  closeViewerOnOutsideClick?: boolean
  copyPhoto?: boolean
}

/** The folder as it reads inside the library: from the library folder's own name down. */
function folderLabel(file: MediaFile, roots: string[]): string {
  const folder = file.filePath.replace(/[\\/][^\\/]+$/, '')
  const root = roots.find(r => folder.toLowerCase().startsWith(r.replace(/[\\/]+$/, '').toLowerCase()))
  if (!root) return folder
  const parent = root.replace(/[\\/]+$/, '').replace(/[^\\/]+$/, '')
  return folder.slice(parent.length) || folder
}

function tagLabels(tags: FileTags): string[] {
  return [...tags.people, tags.place, ...tags.groups, ...tags.albums, tags.notes?.trim() ? 'нотатки' : ''].filter(Boolean)
}

function ScanProgress({ status, onStop }: { status: DuplicateScanStatus; onStop: () => void }) {
  const text = status.phase === 'Comparing'
    ? { label: 'Порівняння файлів однакового розміру…', of: `${formatBytes(status.processed)} / ${formatBytes(status.total)}` }
    : status.phase === 'Looking'
      ? { label: 'Порівняння самих фото…', of: `${status.processed.toLocaleString('uk-UA')} / ${status.total.toLocaleString('uk-UA')}` }
      : { label: 'Перегляд папок…', of: '' }
  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
        <Typography variant="caption" color="text.secondary">{text.label}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>{text.of}</Typography>
        <Tooltip title="Зупинити (пораховане збережеться, наступний пошук продовжить)">
          <IconButton size="small" aria-label="Зупинити пошук" onClick={onStop}><StopIcon fontSize="small" /></IconButton>
        </Tooltip>
      </Box>
      <LinearProgress variant={status.total > 0 ? 'determinate' : 'indeterminate'}
        value={status.total > 0 ? Math.min(100, (status.processed / status.total) * 100) : 0}
        sx={{ height: 4, borderRadius: 2 }} />
    </>
  )
}

function FileCard({ item, roots, suggested, reason, twin, marked, onMark, onOpen }: {
  item: DuplicateFile
  roots: string[]
  suggested: boolean
  reason: DuplicateKeepReason
  /** An exact copy of a file earlier in the group. */
  twin: boolean
  marked: boolean
  onMark: (on: boolean) => void
  onOpen: () => void
}) {
  const { file, width, height } = item
  const tags = tagLabels(file.tags)
  const date = captureDateMs(file)
  const folder = folderLabel(file, roots)
  return (
    <Box sx={{
      width: { xs: 'calc(50% - 4px)', sm: CARD_WIDTH }, borderRadius: 1, overflow: 'hidden',
      bgcolor: 'background.paper', border: '2px solid', borderColor: marked ? 'error.main' : suggested ? 'success.main' : 'divider',
      display: 'flex', flexDirection: 'column'
    }}>
      <Box onClick={onOpen} sx={{ position: 'relative', height: PREVIEW_HEIGHT, cursor: 'pointer', opacity: marked ? 0.45 : 1 }}>
        <Thumbnail src={mediaApi.getThumbnailUrl(file.filePath, THUMB_SIZE, null, file.modified)}
          alt={file.fileName} type={file.type} objectFit="contain" />
        {suggested && (
          <Tooltip title={KEEP_REASONS[reason]}>
            <Chip size="small" color="success" label="Радимо лишити"
              sx={{ position: 'absolute', top: 6, left: 6, height: 20, fontSize: '0.7rem' }} />
          </Tooltip>
        )}
        {file.tags.favorite && (
          <FavoriteIcon titleAccess="Улюблене" sx={{
            position: 'absolute', top: 6, right: 6, fontSize: 18, color: FAVORITE_COLOR,
            filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.8))'
          }} />
        )}
      </Box>
      <Box sx={{ px: 1, pt: 0.75, flex: 1, minWidth: 0 }}>
        <Typography variant="body2" noWrap title={file.fileName}>{file.fileName}</Typography>
        {/* The end of a path says more than its start, so that is the part that stays in view. */}
        <Typography variant="caption" color="text.secondary" noWrap title={file.filePath}
          sx={{ display: 'block', direction: 'rtl', textAlign: 'left' }}>
          <bdi dir="ltr">{folder}</bdi>
        </Typography>
        <Typography variant="caption" sx={{ display: 'block' }}>
          {width > 0 && `${width}×${height} · `}{formatBytes(file.size)}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          {date ? new Date(date).toLocaleString('uk-UA', { dateStyle: 'medium', timeStyle: 'short' }) : 'Без дати'}
        </Typography>
        {twin && <Typography variant="caption" color="info.main" sx={{ display: 'block' }}>Точна копія сусіднього</Typography>}
        {tags.length > 0 && (
          <Tooltip title={tags.length > MAX_TAGS ? tags.join(', ') : ''}>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
              {tags.slice(0, MAX_TAGS).map((tag, i) => (
                <Chip key={`${i}:${tag}`} size="small" variant="outlined" label={tag} sx={{ height: 20, fontSize: '0.7rem', maxWidth: '100%' }} />
              ))}
              {tags.length > MAX_TAGS && <Typography variant="caption">+{tags.length - MAX_TAGS}</Typography>}
            </Box>
          </Tooltip>
        )}
      </Box>
      <FormControlLabel sx={{ mx: 0, px: 0.25 }}
        control={<Checkbox size="small" color="error" checked={marked} onChange={e => onMark(e.target.checked)} />}
        label={<Typography variant="body2" color={marked ? 'error.main' : 'text.secondary'}>Видалити</Typography>} />
    </Box>
  )
}

function GroupCard({ group, roots, marked, onMark, onOpen }: {
  group: DuplicateGroup
  roots: string[]
  marked: Set<string>
  onMark: (paths: string[], on: boolean) => void
  onOpen: (file: MediaFile) => void
}) {
  const extras = extraPaths(group)
  const some = group.files.some(f => marked.has(f.file.filePath))
  const all = losesAll(group, marked)
  const lost = lostTags(group, marked)
  const saved = group.files.slice(1).reduce((sum, f) => sum + f.file.size, 0)
  const count = group.kind === 'Exact'
    ? plural(group.files.length, 'однаковий файл', 'однакові файли', 'однакових файлів')
    : plural(group.files.length, 'схоже фото', 'схожі фото', 'схожих фото')
  return (
    <Box sx={{ pb: 2.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.75, flexWrap: 'wrap' }}>
        <Typography variant="subtitle2">{count}</Typography>
        <Typography variant="caption" color="text.secondary">зайві займають {formatBytes(saved)}</Typography>
        <Box sx={{ flex: 1 }} />
        {some && <Button size="small" color="inherit" onClick={() => onMark(group.files.map(f => f.file.filePath), false)}>Зняти позначки</Button>}
        <Button size="small" variant="outlined"
          onClick={() => { onMark([group.files[0].file.filePath], false); onMark(extras, true) }}>
          Позначити всі, крім поради
        </Button>
      </Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        {group.files.map((item, i) => (
          <FileCard key={item.file.filePath} item={item} roots={roots}
            suggested={i === 0} reason={group.reason}
            twin={group.kind === 'Similar' && group.files.findIndex(f => f.content === item.content) < i}
            marked={marked.has(item.file.filePath)}
            onMark={on => onMark([item.file.filePath], on)}
            onOpen={() => onOpen(item.file)} />
        ))}
      </Box>
      {all ? (
        <Alert severity="error" variant="outlined" sx={{ mt: 1, py: 0 }}>
          Позначено всі копії. Після видалення це {group.files[0].file.type === 'video' ? 'відео' : 'фото'} зникне з бібліотеки зовсім.
        </Alert>
      ) : (lost.missing.length > 0 || lost.conflicts.length > 0) && (
        <Alert severity={lost.conflicts.length ? 'warning' : 'info'} variant="outlined" sx={{ mt: 1, py: 0 }}>
          {lost.missing.length > 0 && <>Лише на позначених: {lost.missing.join(', ')}. Ці теги можна перенести під час видалення. </>}
          {lost.conflicts.length > 0 && <>Відрізняється і не перенесеться: {lost.conflicts.join(', ')}.</>}
        </Alert>
      )}
    </Box>
  )
}

/** Only the groups in view are mounted; each is measured, since tags and warnings change its height. */
function GroupList({ groups, ...rest }: {
  groups: DuplicateGroup[]
  roots: string[]
  marked: Set<string>
  onMark: (paths: string[], on: boolean) => void
  onOpen: (group: DuplicateGroup, file: MediaFile) => void
}) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const virtualizer = useVirtualizer({
    count: groups.length,
    getScrollElement: () => scroller,
    estimateSize: () => GROUP_HEIGHT,
    getItemKey: index => groups[index].id,
    overscan: OVERSCAN_GROUPS
  })
  return (
    <Box className="mt-scroll" ref={setScroller} sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: { xs: 1, sm: 2 }, pt: 1.5 }}>
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map(row => {
          const group = groups[row.index]
          return group && (
            <div key={row.key} data-index={row.index} ref={virtualizer.measureElement}
              style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${row.start}px)` }}>
              <GroupCard {...rest} group={group} onOpen={file => rest.onOpen(group, file)} />
            </div>
          )
        })}
      </div>
    </Box>
  )
}

/**
 * Copies in the library, found on request. The best of each group is pointed out, but
 * nothing is marked until the user marks it, and deleting goes through the usual dialog.
 */
export function DuplicatesPanel({
  roots, refreshKey, active, onDeleted, onTagsMerged, onShowInApp, closeViewerOnOutsideClick, copyPhoto
}: Props) {
  const [status, setStatus] = useState<DuplicateScanStatus | null>(null)
  const [results, setResults] = useState<DuplicateResults | null>(null)
  const [error, setError] = useState('')
  const [kind, setKind] = useState<DuplicateKind>('Exact')
  const [marked, setMarked] = useState<Set<string>>(new Set())
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState<MediaFile[] | null>(null)
  const [mergeTags, setMergeTags] = useState(true)
  const [agreed, setAgreed] = useState(false)
  const [open, setOpen] = useState<{ files: MediaFile[]; file: MediaFile } | null>(null)
  useViewerHistory('duplicates', open, setOpen)
  // An answer to an older question must not replace a newer one.
  const asked = useRef(0)

  const load = useCallback(() => {
    if (!roots.length) return
    const question = ++asked.current
    duplicatesApi.results(roots)
      .then(r => { if (question === asked.current) { setResults(r.data); setError('') } })
      .catch(e => { if (question === asked.current) setError(describeApiError(e, 'Не вдалося завантажити дублікати')) })
  }, [roots])

  // Another library: what was marked belongs to the old one.
  useEffect(() => { setResults(null); setMarked(new Set()); setGone(new Set()) }, [roots])

  const version = status?.version
  useEffect(() => { if (active && version !== undefined) load() }, [active, version, refreshKey, load])

  const searching = !!status?.active
  useEffect(() => {
    if (!active) return
    let cancelled = false
    const tick = () => duplicatesApi.status().then(r => { if (!cancelled) setStatus(r.data) }).catch(() => {})
    void tick()
    if (!searching) return () => { cancelled = true }
    const timer = setInterval(tick, STATUS_POLL_MS)
    return () => { cancelled = true; clearInterval(timer) }
  }, [active, searching])

  const start = () => {
    setError('')
    // A file brought back from the Recycle Bin is found again.
    setGone(new Set())
    duplicatesApi.scan(roots)
      .then(r => setStatus(r.data))
      .catch(e => setError(describeApiError(e, 'Не вдалося почати пошук')))
  }
  const stop = () => { duplicatesApi.stop().then(r => setStatus(r.data)).catch(() => {}) }

  const all = useMemo(() => remainingGroups(results?.groups ?? [], gone), [results, gone])
  const exact = useMemo(() => all.filter(g => g.kind === 'Exact'), [all])
  const similar = useMemo(() => all.filter(g => g.kind === 'Similar'), [all])
  const groups = kind === 'Exact' ? exact : similar
  // Only what is marked on the list in view is deleted: the other one may have been forgotten.
  const chosen = useMemo(() => markedFiles(groups, marked), [groups, marked])
  const chosenBytes = chosen.reduce((sum, f) => sum + f.size, 0)

  const mark = useCallback((paths: string[], on: boolean) => setMarked(prev => {
    const next = new Set(prev)
    for (const path of paths) { if (on) next.add(path); else next.delete(path) }
    return next
  }), [])

  const touched = useMemo(() => groups.filter(g => g.files.some(f => marked.has(f.file.filePath))), [groups, marked])
  const lostWhole = touched.filter(g => losesAll(g, marked)).length
  const lost = touched.map(g => lostTags(g, marked))
  const withMissing = lost.filter(l => l.missing.length > 0).length
  const withConflicts = lost.filter(l => l.conflicts.length > 0).length

  const askDelete = () => {
    setAgreed(false)
    setMergeTags(true)
    setDeleting(chosen)
  }

  const prepare = async (): Promise<string | null> => {
    try {
      const res = await duplicatesApi.prepare(cleanupPlan(groups, marked), mergeTags && withMissing > 0)
      if (Object.keys(res.data.merged).length) onTagsMerged(res.data.merged)
      return null
    } catch (e) {
      return describeApiError(e, 'Не вдалося перевірити файли перед видаленням, тож нічого не видалено')
    }
  }

  const handleDeleted = (paths: string[], complete: boolean) => {
    setGone(prev => new Set([...prev, ...paths]))
    mark(paths, false)
    if (complete) setDeleting(null)
    onDeleted(paths, complete)
  }

  if (!roots.length) return (
    <Box sx={{ p: 3, textAlign: 'center' }}><Typography color="text.secondary">Оберіть папку</Typography></Box>
  )

  const searched = !!results?.at
  const message = (text: string) => (
    <Typography color="text.secondary" variant="body2" sx={{ textAlign: 'center', mt: 4, px: 4 }}>{text}</Typography>
  )
  // Until the photos have been compared, "0" would read as an answer.
  const label = (title: string, list: DuplicateGroup[], known: boolean) => (known ? `${title} (${list.length.toLocaleString('uk-UA')})` : title)

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <Box className="mt-bar" sx={{ px: 2, py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
        {searching ? <ScanProgress status={status!} onStop={stop} /> : (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <FileCopyIcon fontSize="small" sx={{ color: 'text.secondary' }} />
            <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
              {searched
                ? `Перевірено файлів: ${results!.files.toLocaleString('uk-UA')}` +
                  (results!.unreadable ? ` · не вдалося прочитати: ${results!.unreadable.toLocaleString('uk-UA')}` : '') +
                  (results!.complete ? '' : ' · пошук схожих фото зупинено')
                : 'Дублікати'}
            </Typography>
            {searched && (
              <Button size="small" startIcon={<SearchIcon />} onClick={start}>
                {results!.complete ? 'Шукати знову' : 'Продовжити пошук'}
              </Button>
            )}
          </Box>
        )}
        {(error || status?.error) && !searching && (
          <Alert severity="error" variant="outlined" sx={{ mt: 1 }}>{error || `Пошук перервався: ${status!.error}`}</Alert>
        )}
      </Box>

      {!searched ? (
        !searching && results && (
          <Box sx={{ maxWidth: 560, mx: 'auto', mt: 5, px: 3, textAlign: 'center' }}>
            <Typography variant="h6" sx={{ mb: 1 }}>Пошук дублікатів</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Знаходить однакові файли в усіх папках бібліотеки, а також те саме фото, збережене інакше:
              зменшене, стиснене чи конвертоване з HEIC у JPG. Перший пошук у великій бібліотеці триває довго,
              але працює у фоні, і його можна зупинити. Нічого не видаляється без вас.
            </Typography>
            <Button variant="contained" startIcon={<SearchIcon />} onClick={start}>Почати пошук</Button>
          </Box>
        )
      ) : (
        <>
          <Tabs value={kind} onChange={(_, v: DuplicateKind) => setKind(v)} variant="fullWidth"
            sx={{ borderBottom: '1px solid', borderColor: 'divider', minHeight: 40, flexShrink: 0 }}>
            <Tab value="Exact" label={label('Точні копії', exact, searched)} sx={{ minHeight: 40, fontSize: '0.75rem', py: 0 }} />
            <Tab value="Similar" label={label('Схожі фото', similar, similar.length > 0 || !!results?.complete)} sx={{ minHeight: 40, fontSize: '0.75rem', py: 0 }} />
          </Tabs>

          {groups.length > 0 && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: { xs: 1, sm: 2 }, py: 1, flexWrap: 'wrap', borderBottom: '1px solid', borderColor: 'divider' }}>
              <Typography variant="caption" color="text.secondary" sx={{ flex: '1 1 240px' }}>
                {kind === 'Exact'
                  ? 'Файли, однакові до останнього байта. Різнитися можуть лише теги, назва й папка.'
                  : 'Це припущення: програма порівнює вигляд фото. Перегляньте кожну групу, перш ніж видаляти.'}
              </Typography>
              {/* Similar photos are a guess, so those are gone through group by group. */}
              {kind === 'Exact' && (
                <Button size="small" startIcon={<DoneAllIcon />}
                  onClick={() => { mark(groups.map(g => g.files[0].file.filePath), false); mark(groups.flatMap(extraPaths), true) }}>
                  Позначити зайві всюди
                </Button>
              )}
              {chosen.length > 0 && (
                <Button size="small" color="inherit" onClick={() => mark(chosen.map(f => f.filePath), false)}>Зняти всі</Button>
              )}
              <Button size="small" variant="contained" color="error" startIcon={<DeleteOutlineIcon />}
                disabled={!chosen.length} onClick={askDelete}>
                {chosen.length ? `Видалити ${chosen.length.toLocaleString('uk-UA')} (${formatBytes(chosenBytes)})` : 'Видалити позначені'}
              </Button>
            </Box>
          )}

          {!active ? null : groups.length > 0 ? (
            <GroupList key={kind} groups={groups} roots={roots} marked={marked} onMark={mark}
              onOpen={(group, file) => setOpen({ files: group.files.map(f => f.file), file })} />
          ) : kind === 'Exact' ? message('Однакових файлів немає')
            : results!.complete ? message('Схожих фото не знайдено')
            : message(searching ? 'Фото ще порівнюються' : 'Пошук зупинено, перш ніж фото порівнялися')}
        </>
      )}

      <DeleteFilesDialog files={deleting} onCancel={() => setDeleting(null)} onDeleted={handleDeleted}
        beforeDelete={prepare} blocked={lostWhole > 0 && !agreed}>
        {lostWhole > 0 && (
          <Alert severity="error" sx={{ mt: 1.5 }}>
            {lostWhole === 1 ? 'В одній групі' : `У групах (${lostWhole})`} позначено всі копії. Після видалення цих фото в бібліотеці не лишиться.
            <FormControlLabel sx={{ display: 'flex', mt: 0.5 }}
              control={<Checkbox size="small" color="error" checked={agreed} onChange={e => setAgreed(e.target.checked)} />}
              label={<Typography variant="body2">Так, видалити всі копії</Typography>} />
          </Alert>
        )}
        {withMissing > 0 && (
          <Alert severity={mergeTags ? 'info' : 'warning'} sx={{ mt: 1.5 }}>
            {mergeTags ? 'Теги, які є лише на видалених копіях, отримають файли, що лишаються.'
              : 'Теги, які є лише на видалених копіях, буде втрачено.'} Груп із такими тегами: {withMissing}.
            <FormControlLabel sx={{ display: 'flex', mt: 0.5 }}
              control={<Checkbox size="small" checked={mergeTags} onChange={e => setMergeTags(e.target.checked)} />}
              label={<Typography variant="body2">Перенести теги</Typography>} />
          </Alert>
        )}
        {withConflicts > 0 && (
          <Alert severity="warning" sx={{ mt: 1.5 }}>
            Груп, де місце, фотограф або дата на копіях різні: {withConflicts}. Лишиться те, що стоїть на файлі, який не видаляється.
          </Alert>
        )}
      </DeleteFilesDialog>

      <LightboxViewer
        file={open?.file ?? null}
        files={open?.files ?? []}
        onClose={() => setOpen(null)}
        onNavigate={file => setOpen(prev => (prev ? { ...prev, file } : null))}
        onOpenTags={() => setOpen(null)}
        onShowInApp={onShowInApp}
        closeOnOutsideClick={closeViewerOnOutsideClick}
        copyPhoto={copyPhoto}
      />
    </Box>
  )
}
