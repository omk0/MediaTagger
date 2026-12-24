import { memo, useCallback, useEffect, useState } from 'react'
import { Alert, Box, ButtonBase, Button, Chip, CircularProgress, Dialog, IconButton, Typography } from '@mui/material'
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import CloseIcon from '@mui/icons-material/Close'
import FavoriteIcon from '@mui/icons-material/Favorite'
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined'
import LockIcon from '@mui/icons-material/Lock'
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline'
import { secretApi } from '../api/client'
import { SecretMeta, decryptStream, openMeta } from '../secret/secretCrypto'
import { describeApiError } from '../utils/apiErrors'
import { FAVORITE_COLOR } from './FavoriteButton'
import { NotSealed } from './MakeSecretDialog'
import { Thumbnail } from './Thumbnail'

const DECRYPT_AT_ONCE = 4

interface Item { id: string; fileKey: CryptoKey; meta: SecretMeta }

const dateOf = (meta: SecretMeta) => meta.taken ?? meta.modified
const previewOf = (meta: SecretMeta) => ['480', '160'].find(kind => meta.thumbs.includes(kind))

/** What to show on the whole screen: a browser opens neither HEIC nor TIFF, and videos are not played here. */
function viewOf(meta: SecretMeta): string | undefined {
  if (meta.thumbs.includes('full')) return 'full'
  return meta.type === 'image' && !/\.(tiff?|hei[cf])$/i.test(meta.name) ? 'original' : previewOf(meta)
}

/** Every tag there is, one line each; they can be read here but not changed. */
function tagLines({ tags }: SecretMeta): string[] {
  const line = (label: string, value?: string | null) => (value?.trim() ? `${label}: ${value.trim()}` : '')
  return [
    tags.favorite ? 'Улюблене' : '',
    line('Люди', tags.people.join(', ')),
    line('Фотограф', tags.photographer),
    line('Місце', tags.place),
    line('Компанії', tags.groups.join(', ')),
    line('Альбоми', tags.albums.join(', ')),
    line('Координати', tags.coordinates && `${tags.coordinates.lat}, ${tags.coordinates.lng}`),
    line('Нотатки', tags.notes)
  ].filter(Boolean)
}

async function pictureUrl(folderPath: string, item: Item, kind: string): Promise<string> {
  const { data } = await secretApi.blob(folderPath, item.id, kind)
  return URL.createObjectURL(new Blob([await decryptStream(item.fileKey, kind, data)]))
}

const Tile = memo(function Tile({ item, index, url, onOpen }: {
  item: Item; index: number; url?: string; onOpen: (index: number) => void
}) {
  const { meta } = item
  // People first; albums only when nobody is tagged. Same two-name limit as the gallery.
  const labels = meta.tags.people.length > 0 ? meta.tags.people : meta.tags.albums
  return (
    <ButtonBase onClick={() => onOpen(index)} title={meta.path} aria-label={meta.name}
      sx={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', minWidth: 0, borderRadius: 1 }}>
      <Box sx={{ position: 'relative', aspectRatio: '4 / 3', borderRadius: 1, overflow: 'hidden', bgcolor: 'action.hover' }}>
        {url && <Thumbnail src={url} alt={meta.name} type={meta.type === 'video' ? 'video' : 'image'} />}
        {!url && !previewOf(meta) && (
          <Box sx={{ p: 1, minWidth: 0, textAlign: 'center' }}>
            <InsertDriveFileOutlinedIcon sx={{ color: 'text.disabled' }} />
            <Typography variant="caption" noWrap sx={{ display: 'block' }}>{meta.name}</Typography>
          </Box>
        )}
        {meta.type === 'video' && (
          <PlayCircleOutlineIcon sx={{
            position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
            fontSize: 40, color: 'rgba(255,255,255,0.92)', filter: 'drop-shadow(0 2px 6px rgba(0,0,0,0.7))', pointerEvents: 'none'
          }} />
        )}
        {labels.length > 0 && (
          <Box sx={{
            position: 'absolute', bottom: 0, left: 0, right: 0,
            background: 'linear-gradient(transparent, rgba(0,0,0,0.75))',
            p: 0.8, pr: meta.tags.favorite ? 4 : 0.8, display: 'flex', flexWrap: 'wrap', gap: 0.3
          }}>
            {labels.slice(0, 2).map(label => (
              <Chip key={label} label={label} size="small"
                sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'rgba(255,255,255,0.15)', color: 'white' }} />
            ))}
            {labels.length > 2 && (
              <Chip label={`+${labels.length - 2}`} size="small"
                sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'rgba(255,255,255,0.1)', color: 'white' }} />
            )}
          </Box>
        )}
        {meta.tags.favorite && (
          <FavoriteIcon aria-label="Улюблене" sx={{
            position: 'absolute', bottom: 2, right: 2, fontSize: 18, color: FAVORITE_COLOR,
            filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.8))'
          }} />
        )}
      </Box>
      <Typography variant="caption" noWrap sx={{ display: 'block', px: 0.5, pt: 0.4 }}>{meta.name}</Typography>
    </ButtonBase>
  )
})

function Viewer({ folderPath, item, preview, onStep, onClose }: {
  folderPath: string
  item: Item
  preview?: string
  onStep: (by: number) => void
  onClose: () => void
}) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const { meta } = item
  const kind = viewOf(meta)

  useEffect(() => {
    setUrl('')
    setFailed(false)
    if (!kind) return
    let made = ''
    let gone = false
    pictureUrl(folderPath, item, kind)
      .then(next => { if (gone) URL.revokeObjectURL(next); else setUrl(made = next) })
      .catch(() => { if (!gone) setFailed(true) })
    return () => { gone = true; if (made) URL.revokeObjectURL(made) }
  }, [folderPath, item, kind])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') onStep(-1)
      if (e.key === 'ArrowRight') onStep(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onStep])

  const shown = url || preview
  const when = new Date(dateOf(meta)).toLocaleString('uk-UA')
  const lines = tagLines(meta)
  return (
    <Dialog open fullScreen onClose={onClose} aria-label={meta.name} PaperProps={{ sx: {
      '&&': { background: '#000', color: '#fff' },
      // Black in every look, so the dark text and buttons of a light one would vanish on it.
      '&& .MuiIconButton-root.MuiIconButton-root': { color: '#fff' },
      '& .MuiTypography-root.MuiTypography-root': { color: 'rgba(255,255,255,0.7)' },
      '& .MuiTypography-body2.MuiTypography-body2': { color: '#fff' }
    } }}>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, p: 1 }}>
        <Box sx={{ minWidth: 0, flex: 1, maxHeight: '28vh', overflow: 'auto' }}>
          <Typography variant="body2" noWrap title={meta.path}>{meta.name}</Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{when}</Typography>
          {meta.path !== meta.name && (
            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{meta.path}</Typography>
          )}
          {lines.map(line => (
            <Typography key={line} variant="caption" color="text.secondary" sx={{ display: 'block' }}>{line}</Typography>
          ))}
        </Box>
        {kind && !url && !failed && <CircularProgress size={18} />}
        <IconButton aria-label="Закрити" onClick={onClose}><CloseIcon /></IconButton>
      </Box>
      {failed && <Alert severity="error">Файл не вдалося розшифрувати: його пошкоджено або сервер недоступний.</Alert>}
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center' }}>
        <IconButton aria-label="Попереднє" onClick={() => onStep(-1)}><ChevronLeftIcon /></IconButton>
        <Box sx={{ flex: 1, minWidth: 0, height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {shown
            ? <Thumbnail src={shown} alt={meta.name} objectFit="contain" loading="eager" sx={{ bgcolor: 'transparent' }} />
            : !kind && <Typography color="text.secondary">Цей файл тут не показати</Typography>}
        </Box>
        <IconButton aria-label="Наступне" onClick={() => onStep(1)}><ChevronRightIcon /></IconButton>
      </Box>
    </Dialog>
  )
}

/**
 * The photos of an unlocked secret folder. Everything decrypted lives in this component and
 * goes with it, so locking the folder is taking the album off the screen.
 */
export function SecretAlbum({ folderPath, vaultKey, onLock }: {
  folderPath: string
  vaultKey: CryptoKey
  onLock: () => void
}) {
  const [items, setItems] = useState<Item[] | null>(null)
  const [previews, setPreviews] = useState<Record<string, string>>({})
  const [unsealed, setUnsealed] = useState<string[]>([])
  const [damaged, setDamaged] = useState(0)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<number | null>(null)

  useEffect(() => {
    let gone = false
    const urls: string[] = []

    const load = async () => {
      const { data } = await secretApi.items(folderPath)
      const opened = await Promise.all(data.items.map(({ id, meta }) =>
        openMeta(vaultKey, meta).then(result => ({ id, ...result }), () => null)))
      if (gone) return
      const found = opened.filter((item): item is Item => item !== null)
        .sort((a, b) => new Date(dateOf(a.meta)).getTime() - new Date(dateOf(b.meta)).getTime())
      setItems(found)
      setUnsealed(data.failed)
      setDamaged(opened.length - found.length)

      // shortcut: every preview is decrypted up front and kept, about 50 KB each. Decrypt on
      // scroll, as the gallery loads, once albums reach thousands of photos.
      const queue = found.filter(item => previewOf(item.meta))
      const work = async () => {
        for (let item = queue.shift(); item && !gone; item = queue.shift()) {
          const { id } = item
          const url = await pictureUrl(folderPath, item, previewOf(item.meta)!).catch(() => '')
          if (gone) { URL.revokeObjectURL(url); return }
          if (!url) continue
          urls.push(url)
          setPreviews(prev => ({ ...prev, [id]: url }))
        }
      }
      await Promise.all(Array.from({ length: DECRYPT_AT_ONCE }, work))
    }
    load().catch(err => { if (!gone) setError(describeApiError(err, 'Не вдалося відкрити папку')) })

    return () => { gone = true; urls.forEach(url => URL.revokeObjectURL(url)) }
  }, [folderPath, vaultKey])

  const count = items?.length ?? 0
  const step = useCallback((by: number) => {
    setOpen(at => (at === null ? at : Math.min(Math.max(at + by, 0), count - 1)))
  }, [count])
  const close = useCallback(() => setOpen(null), [])

  return (
    <Box className="mt-scroll" sx={{ flex: 1, minHeight: 0, overflow: 'auto', p: 2, pt: 1 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>{items && `Файлів: ${count}`}</Typography>
        <Button size="small" startIcon={<LockIcon />} onClick={onLock}>Замкнути</Button>
      </Box>
      {error && <Alert severity="error">{error}</Alert>}
      {damaged > 0 && <Alert severity="error" sx={{ mb: 1 }}>Не вдалося розшифрувати файлів: {damaged}.</Alert>}
      <NotSealed files={unsealed} />
      {!items && !error && <CircularProgress sx={{ display: 'block', mx: 'auto', mt: 6 }} />}
      {items && !count && <Typography color="text.secondary">Тут порожньо. Перемістіть сюди фото — вони зашифруються.</Typography>}
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 1, mt: 1 }}>
        {items?.map((item, index) =>
          <Tile key={item.id} item={item} index={index} url={previews[item.id]} onOpen={setOpen} />)}
      </Box>
      {items && open !== null && (
        <Viewer folderPath={folderPath} item={items[open]} preview={previews[items[open].id]} onStep={step} onClose={close} />
      )}
    </Box>
  )
}
