import React, { useEffect, useRef, useState } from 'react'
import {
  Box, Typography, Card, Button, Checkbox, IconButton, TextField,
  Tabs, Tab, Skeleton, Tooltip,
  Dialog, DialogTitle, DialogContent, DialogActions
} from '@mui/material'
import PeopleIcon from '@mui/icons-material/People'
import PhotoAlbumIcon from '@mui/icons-material/PhotoAlbum'
import LocationOnIcon from '@mui/icons-material/LocationOn'
import GroupsIcon from '@mui/icons-material/Groups'
import RuleIcon from '@mui/icons-material/Rule'
import VisibilityIcon from '@mui/icons-material/Visibility'
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff'
import FavoriteIcon from '@mui/icons-material/Favorite'
import {
  mediaApi, facesApi, LibraryStats, SearchRequest, FaceSuggestion, FavoritesStat, THUMB_SIZE, FEATURES
} from '../api/client'
import { Thumbnail } from './Thumbnail'
import { FaceAvatar } from './FaceAvatar'
import { FAVORITE_COLOR } from './FavoriteButton'
import { isHiddenAlbum } from '../utils/hiddenAlbums'
import { useFeature } from '../useFeature'

// Fixed-size squares: covers keep their shape whatever the panel width, and a wide
// window shows more of them instead of two stretched columns.
const TILE_SIZE = 150
const tileGrid = {
  display: 'grid',
  gridTemplateColumns: `repeat(auto-fill, ${TILE_SIZE}px)`,
  gap: 1.5
} as const

interface Props {
  roots: string[]
  /** Bumped whenever tags change anywhere, so the counts here can catch up. */
  refreshKey: number
  /** Only the visible tab refetches; a hidden one waits until it is opened. */
  active: boolean
  onFilter: (req: SearchRequest) => void
  /** Photo tags and confirmed faces were just rewritten to this name. */
  onPeopleRenamed: (from: string[], to: string) => void
  onOpenGroupRules: () => void
  /** Albums whose photos the gallery leaves out. */
  hiddenAlbums?: string[]
  /** Left out where the API cannot keep the choice. */
  onHideAlbum?: (album: string, hidden: boolean) => void
}

export function LibraryPanel({ roots, refreshKey, active, onFilter, onPeopleRenamed, onOpenGroupRules, hiddenAlbums, onHideAlbum }: Props) {
  const [stats, setStats] = useState<LibraryStats | null>(null)
  // A recent face per person (lower-cased name), once the face model has one; until
  // then, or for someone it does not know, the tile shows their latest photo.
  const [faces, setFaces] = useState<Map<string, FaceSuggestion>>(new Map())
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState(0)
  const [picked, setPicked] = useState<string[]>([])
  const [naming, setNaming] = useState<string[] | null>(null)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  // What the currently shown numbers were built from.
  const loadedFor = useRef<string | null>(null)
  const favoritesOffered = useFeature(FEATURES.favorites) === true

  useEffect(() => {
    if (!roots.length || !active) return

    // Tagging twenty photos and then opening this tab costs one refresh, not twenty.
    const signature = `${roots.join('\n')}|${refreshKey}`
    if (loadedFor.current === signature) return
    loadedFor.current = signature

    setLoading(true)
    mediaApi.getLibraryStats(roots)
      .then(r => setStats(r.data))
      // Let a failed load be retried rather than remembered as done.
      .catch(() => { loadedFor.current = null })
      .finally(() => setLoading(false))
    // Building the face model can take a while; the tiles do not wait for it.
    facesApi.people(roots)
      .then(r => setFaces(new Map(r.data.filter(p => p.cover).map(p => [p.name.toLowerCase(), p.cover!]))))
      .catch(() => {})
  }, [roots, refreshKey, active])

  useEffect(() => {
    const names = new Set((stats?.people ?? []).map(p => p.name.toLowerCase()))
    setPicked(prev => {
      const next = prev.filter(n => names.has(n.toLowerCase()))
      return next.length === prev.length ? prev : next
    })
  }, [stats])

  if (!roots.length) return (
    <Box sx={{ p: 3, textAlign: 'center' }}>
      <Typography color="text.secondary">Оберіть папку</Typography>
    </Box>
  )

  const tabs = [
    { label: 'Альбоми', icon: <PhotoAlbumIcon fontSize="small" />, items: stats?.albums ?? [], filterKey: 'albums' as const },
    { label: 'Люди',    icon: <PeopleIcon fontSize="small" />,     items: stats?.people ?? [], filterKey: 'people' as const },
    { label: 'Місця',   icon: <LocationOnIcon fontSize="small" />, items: stats?.places ?? [], filterKey: 'place' as const },
    { label: 'Компанії', icon: <GroupsIcon fontSize="small" />,     items: stats?.groups ?? [], filterKey: 'groups' as const },
  ]

  const current = tabs[tab]
  // Favorites lead the albums, the way a phone's gallery keeps them: one album the
  // library makes by itself. Shown even when empty, so the heart is found.
  const favorites = favoritesOffered && current.filterKey === 'albums' ? stats?.favorites ?? null : null

  const togglePicked = (name: string) => {
    const key = name.toLowerCase()
    setPicked(prev => prev.some(p => p.toLowerCase() === key)
      ? prev.filter(p => p.toLowerCase() !== key)
      : [...prev, name])
  }

  const openNaming = (names: string[]) => {
    const ranked = [...names].sort((a, b) =>
      (stats?.people.find(p => p.name === b)?.count ?? 0) - (stats?.people.find(p => p.name === a)?.count ?? 0))
    setDraft(ranked[0] ?? '')
    setSaveError('')
    setNaming(names)
  }

  const saveNaming = async () => {
    if (!naming) return
    const to = draft.trim()
    if (!to || (naming.length === 1 && to === naming[0])) return
    setSaving(true)
    setSaveError('')
    try {
      await facesApi.renamePeople(roots, naming, to)
      setPicked([])
      setNaming(null)
      onPeopleRenamed(naming, to)
    } catch {
      setSaveError('Не вдалося зберегти')
    } finally {
      setSaving(false)
    }
  }

  const handleItemClick = (name: string) => {
    const key = current.filterKey
    const search = { rootPath: roots[0], rootPaths: roots }
    if (key === 'albums') onFilter({ albums: [name], ...search })
    else if (key === 'people') onFilter({ people: [name], ...search })
    else if (key === 'place') onFilter({ place: name, ...search })
    else if (key === 'groups') onFilter({ groups: [name], ...search })
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <Tabs
        value={tab}
        onChange={(_, v) => setTab(v)}
        variant="fullWidth"
        sx={{ borderBottom: '1px solid', borderColor: 'divider', minHeight: 40 }}
      >
        {tabs.map((t, i) => (
          <Tab key={i} icon={t.icon} iconPosition="start" label={t.label}
            // A phone has no room for the pictures: the last name would be cut off.
            sx={{ minHeight: 40, fontSize: '0.75rem', py: 0, '& .MuiTab-iconWrapper': { display: { xs: 'none', sm: 'block' } } }} />
        ))}
      </Tabs>

      {current.filterKey === 'people' && picked.length > 0 && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 1, flexShrink: 0 }}>
          <Typography variant="body2">Обрано: {picked.length}</Typography>
          <Button size="small" disabled={picked.length !== 1} onClick={() => openNaming(picked)}>Перейменувати</Button>
          <Button size="small" disabled={picked.length < 2} onClick={() => openNaming(picked)}>Об'єднати</Button>
          <Button size="small" color="inherit" onClick={() => setPicked([])}>Скасувати</Button>
        </Box>
      )}

      {current.filterKey === 'groups' && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 1, flexShrink: 0 }}>
          <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
            Фото можуть потрапляти в компанії самі — за тим, хто на них є
          </Typography>
          <Button size="small" startIcon={<RuleIcon fontSize="small" />} onClick={onOpenGroupRules}>
            Правила компаній
          </Button>
        </Box>
      )}

      <Box className="mt-scroll" sx={{ flex: 1, overflowY: 'auto', p: 1.5 }}>
        {loading ? (
          <Box sx={tileGrid}>
            {Array.from({ length: 12 }).map((_, i) => (
              <Skeleton key={i} variant="rounded" width={TILE_SIZE} height={TILE_SIZE} />
            ))}
          </Box>
        ) : current.items.length === 0 && !favorites ? (
          <Typography color="text.secondary" variant="body2" sx={{ textAlign: 'center', mt: 4 }}>
            Немає даних
          </Typography>
        ) : (
          <Box sx={tileGrid}>
            {favorites && (
              <FavoritesTile stat={favorites}
                onOpen={() => onFilter({ favorite: true, rootPath: roots[0], rootPaths: roots })} />
            )}
            {current.items.map((item) => {
              const canHide = current.filterKey === 'albums' && !!onHideAlbum
              const hidden = canHide && isHiddenAlbum(item.name, hiddenAlbums)
              return (
              // The button lies beside the card, not in it, so only one of the two tooltips shows.
              <Box key={item.name} sx={{
                position: 'relative', width: TILE_SIZE, height: TILE_SIZE,
                // Shown on hover, and always where there is nothing to hover with.
                '& .mt-hide': { opacity: hidden ? 1 : 0, transition: 'opacity 0.15s' },
                '&:hover .mt-hide, & .mt-hide:focus-visible': { opacity: 1 },
                '@media (hover: none)': { '& .mt-hide': { opacity: 1 } }
              }}>
              <Tooltip title={`Показати всі (${item.count})`}>
                <Card
                  onClick={() => handleItemClick(item.name)}
                  sx={{
                    position: 'relative',
                    width: TILE_SIZE, height: TILE_SIZE,
                    cursor: 'pointer',
                    bgcolor: 'background.default',
                    border: '1px solid', borderColor: 'divider',
                    '&:hover': { borderColor: 'primary.main', transform: 'scale(1.02)' },
                    transition: 'all 0.15s'
                  }}
                >
                  {current.filterKey === 'people' && (
                    <Checkbox
                      size="small"
                      checked={picked.some(p => p.toLowerCase() === item.name.toLowerCase())}
                      onMouseDown={e => e.stopPropagation()}
                      onClick={e => e.stopPropagation()}
                      onChange={() => togglePicked(item.name)}
                      inputProps={{ 'aria-label': `Обрати ${item.name}` }}
                      sx={{
                        position: 'absolute', top: 4, left: 4, zIndex: 1, p: 0.25,
                        color: '#fff', bgcolor: 'rgba(0,0,0,0.45)', borderRadius: 1,
                        '&.Mui-checked': { color: 'primary.main' }
                      }}
                    />
                  )}
                  {current.filterKey === 'people' && faces.has(item.name.toLowerCase()) ? (
                    <FaceAvatar filePath={faces.get(item.name.toLowerCase())!.filePath}
                      box={faces.get(item.name.toLowerCase())!} size={TILE_SIZE} variant="square" />
                  ) : item.coverPath ? (
                    <Thumbnail
                      src={mediaApi.getThumbnailUrl(item.coverPath, THUMB_SIZE)}
                      alt={item.name}
                      iconSize={24}
                    />
                  ) : (
                    <Box sx={{ height: '100%', bgcolor: 'action.hover', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      {current.icon}
                    </Box>
                  )}
                  {/* Caption over the picture, so the tile stays square */}
                  <Box sx={{
                    position: 'absolute', left: 0, right: 0, bottom: 0,
                    px: 1, pt: 2, pb: 0.75,
                    background: 'linear-gradient(transparent, rgba(0,0,0,0.85))'
                  }}>
                    <Typography variant="caption" fontWeight={600} noWrap display="block" sx={{ color: '#fff' }}>
                      {item.name}
                    </Typography>
                    <Typography variant="caption" sx={{ color: 'rgba(255,255,255,0.7)' }}>
                      {item.count} фото{hidden && ' · не в галереї'}
                    </Typography>
                  </Box>
                </Card>
              </Tooltip>
              {canHide && (
                <Tooltip title={hidden ? 'Показувати ці фото в галереї' : 'Приховати ці фото з галереї'}>
                  <IconButton className="mt-hide" size="small" aria-pressed={hidden}
                    aria-label={`Приховати з галереї: ${item.name}`}
                    onClick={() => onHideAlbum!(item.name, !hidden)}
                    sx={{
                      position: 'absolute', top: 4, right: 4, p: 0.5, color: '#fff',
                      bgcolor: 'rgba(0,0,0,0.55)', '&:hover': { bgcolor: 'rgba(0,0,0,0.75)' }
                    }}>
                    {hidden ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}
                  </IconButton>
                </Tooltip>
              )}
              </Box>
              )
            })}
          </Box>
        )}
      </Box>

      <Dialog open={naming !== null} onClose={() => { if (!saving) setNaming(null) }} fullWidth maxWidth="xs">
        <DialogTitle>{naming && naming.length > 1 ? 'Об\'єднати людей' : 'Перейменувати'}</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus fullWidth size="small" margin="dense" label="Ім'я"
            value={draft} onChange={e => setDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') saveNaming() }}
            helperText={saveError || (naming && naming.length > 1 ? naming.join(', ') : 'Фото й підтверджені обличчя теж зміняться')}
            error={!!saveError}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setNaming(null)} disabled={saving}>Скасувати</Button>
          <Button onClick={saveNaming} disabled={saving || !draft.trim()
            || (naming?.length === 1 && draft.trim() === naming[0])}>
            Зберегти
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}

/** The favorites, as a tile like an album's; with none yet, it says how to add one. */
function FavoritesTile({ stat, onOpen }: { stat: FavoritesStat; onOpen: () => void }) {
  const empty = stat.count === 0
  return (
    <Tooltip title={empty ? 'Позначайте фото сердечком — вони збиратимуться тут' : `Показати всі (${stat.count})`}>
      <Card
        onClick={empty ? undefined : onOpen}
        sx={{
          position: 'relative',
          width: TILE_SIZE, height: TILE_SIZE,
          cursor: empty ? 'default' : 'pointer',
          bgcolor: 'background.default',
          border: '1px solid', borderColor: 'divider',
          '&:hover': empty ? undefined : { borderColor: FAVORITE_COLOR, transform: 'scale(1.02)' },
          transition: 'all 0.15s'
        }}
      >
        {stat.coverPath ? (
          <Thumbnail src={mediaApi.getThumbnailUrl(stat.coverPath, THUMB_SIZE)} alt="Улюблені" iconSize={24} />
        ) : (
          <Box sx={{ height: '100%', bgcolor: 'action.hover', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <FavoriteIcon sx={{ fontSize: 40, color: 'text.disabled' }} />
          </Box>
        )}
        <FavoriteIcon sx={{
          position: 'absolute', top: 6, right: 6, fontSize: 20, color: FAVORITE_COLOR,
          filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.8))'
        }} />
        <Box sx={{
          position: 'absolute', left: 0, right: 0, bottom: 0,
          px: 1, pt: 2, pb: 0.75,
          background: 'linear-gradient(transparent, rgba(0,0,0,0.85))'
        }}>
          <Typography variant="caption" fontWeight={600} noWrap display="block" sx={{ color: '#fff' }}>
            Улюблені
          </Typography>
          <Typography variant="caption" sx={{ color: 'rgba(255,255,255,0.7)' }}>
            {empty ? 'Ще немає' : `${stat.count} фото`}
          </Typography>
        </Box>
      </Card>
    </Tooltip>
  )
}
