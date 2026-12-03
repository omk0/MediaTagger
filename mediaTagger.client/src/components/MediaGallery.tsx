import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Box, Typography, Chip,
  Skeleton, IconButton, Menu, MenuItem, Select,
  FormControl, Checkbox, FormControlLabel, Tooltip, Divider,
  Button, Popover, Stack
} from '@mui/material'
import { styled } from '@mui/material/styles'
import { useVirtualizer } from '@tanstack/react-virtual'
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline'
import DragIndicatorIcon from '@mui/icons-material/DragIndicator'
import MoreVertIcon from '@mui/icons-material/MoreVert'
import DeleteIcon from '@mui/icons-material/Delete'
import SortIcon from '@mui/icons-material/Sort'
import GroupWorkIcon from '@mui/icons-material/GroupWork'
import OpenInNewIcon from '@mui/icons-material/OpenInNew'
import FolderOpenIcon from '@mui/icons-material/FolderOpen'
import DriveFileRenameOutlineIcon from '@mui/icons-material/DriveFileRenameOutline'
import DriveFileMoveIcon from '@mui/icons-material/DriveFileMove'
import FavoriteIcon from '@mui/icons-material/Favorite'
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder'
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibrary'
import { MediaFile, apiIsLocal, mediaApi, THUMB_SIZE } from '../api/client'
import { remoteHides } from '../remoteUi'
import { FileGroup, GroupField, SortDir, SortField } from '../utils/mediaOrder'
import { Thumbnail } from './Thumbnail'
import { FAVORITE_COLOR, favoriteLabel } from './FavoriteButton'
import { useElectron } from '../hooks/useElectron'
import { usePhoneLayout } from '../hooks/usePhoneLayout'

// Tiles keep this shape at every window size — widening the window adds columns
// rather than stretching the previews.
const TILE_ASPECT = 4 / 3
// Columns are laid out from this width, so tiles stay roughly the same size
// whether the window is narrow or maximised.
const TILE_MIN_WIDTH = 200
// A phone would get a single column at the desktop size; this gives it three.
const TILE_MIN_WIDTH_PHONE = 100
const GRID_GAP = 8
const GRID_PADDING = 16
const GROUP_HEADER_HEIGHT = 48
// Rows kept mounted beyond each edge of the viewport, so a normal scroll never
// outruns the tiles.
const OVERSCAN_ROWS = 3
// Matches the size the main process shrinks drag icons to.
const DRAG_ICON_SIZE = 64
// How long a tile the gallery was asked to show stays outlined.
const REVEAL_MS = 1800

interface Props {
  /** Already sorted and grouped — the order here is the order on screen. */
  groups: FileGroup[]
  /** The same files as one run, for range selection. */
  orderedFiles: MediaFile[]
  loading: boolean
  recursive: boolean
  onRecursiveChange: (value: boolean) => void
  sortField: SortField
  sortDir: SortDir
  groupBy: GroupField
  onSortField: (value: SortField) => void
  onSortDir: (value: SortDir) => void
  onGroupBy: (value: GroupField) => void
  selectedPaths: string[]
  onSelectionChange: (paths: string[]) => void
  onDoubleClick: (file: MediaFile) => void
  /** Asks to delete the file; the confirmation is the app's. */
  onDelete: (file: MediaFile) => void
  onRename: (file: MediaFile) => void
  onMove: (file: MediaFile) => void
  /** Marks the file as a favorite or takes the mark off. Without it the tiles show no heart. */
  onToggleFavorite?: (file: MediaFile) => void
  /** Opens the file's own folder with it in view; offered while the grid shows search results. */
  onShowInFolder?: (file: MediaFile) => void
  /** Scroll to this file once it is listed and outline it for a moment. A new `at` asks again. */
  reveal?: { path: string; at: number } | null
}

/**
 * Grabs the tile's already-decoded preview as a data URL for the OS drag icon.
 * Electron cannot decode HEIC or video itself, and startDrag has to happen inside
 * the gesture, so the pixels have to come from the DOM rather than another request.
 */
function captureDragPreview(tile: Element): string | undefined {
  const img = tile.querySelector('img')
  if (!img?.complete || !img.naturalWidth) return undefined
  try {
    const scale = DRAG_ICON_SIZE / Math.max(img.naturalWidth, img.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } catch {
    // Tainted canvas — the main process falls back to a generic icon.
    return undefined
  }
}

/** What the scroller lays out: a group heading, or one line of tiles. */
type Row =
  | { kind: 'header'; key: string; group: FileGroup }
  | { kind: 'tiles'; key: string; files: MediaFile[] }

function buildRows(groups: FileGroup[], columns: number): Row[] {
  const rows: Row[] = []
  for (const group of groups) {
    if (group.label) rows.push({ kind: 'header', key: `h:${group.label}`, group })
    for (let i = 0; i < group.files.length; i += columns) {
      const files = group.files.slice(i, i + columns)
      rows.push({ kind: 'tiles', key: `t:${files[0].filePath}`, files })
    }
  }
  return rows
}

// Plain CSS rather than sx: these styles are identical for every tile, and sx would
// work them out again for each one on each render.
const TileRoot = styled('div')(({ theme }) => ({
  cursor: 'pointer',
  borderRadius: theme.shape.borderRadius,
  overflow: 'hidden',
  position: 'relative',
  height: '100%',
  minWidth: 0,
  outline: '2px solid transparent',
  outlineOffset: 2,
  transition: 'transform 0.15s, outline-color 0.15s, opacity 0.15s',
  // A touch screen keeps :hover on whatever was tapped last, so it gets none of this.
  // An empty heart waits for the pointer; a favorite's stays in view.
  '& .fav-btn[data-on="false"]': { opacity: 0 },
  '@media (hover: hover)': {
    '&:hover': { transform: 'scale(1.02)' },
    '&:hover .drag-hint, &:hover .menu-btn, &:hover .fav-btn': { opacity: 1 }
  },
  // Never shown there, the menu button would still catch taps meant for the photo.
  // What it offers is in the viewer and the tags panel. The heart only says which
  // photos are favorites; it is changed in the viewer or the panel too.
  '@media (hover: none)': {
    '& .menu-btn, & .fav-btn[data-on="false"]': { display: 'none' },
    '& .fav-btn': { pointerEvents: 'none' }
  },
  '&[data-selected="true"]': { outlineColor: theme.palette.primary.main },
  // Brighter than a selection, and drawn last so it wins over one; it fades when dropped.
  '&[data-revealed="true"]': { outlineColor: theme.palette.warning.main, outlineWidth: 3 },
  '&[data-dragging="true"]': { opacity: 0.5 }
}))

interface TileProps {
  file: MediaFile
  selected: boolean
  dragging: boolean
  onClick: (e: React.MouseEvent, file: MediaFile) => void
  onDoubleClick: (file: MediaFile) => void
  onDragStart: (e: React.DragEvent, file: MediaFile) => void
  onMenu: (e: React.MouseEvent<HTMLElement>, file: MediaFile) => void
  onFavorite?: (file: MediaFile) => void
  revealed: boolean
  canDrag: boolean
}

// Memoised so that selecting one photo re-renders that tile, not the whole screen.
const Tile = memo(function Tile({ file, selected, dragging, onClick, onDoubleClick, onDragStart, onMenu, onFavorite, revealed, canDrag }: TileProps) {
  const labels = file.tags.people.length > 0 ? file.tags.people : file.tags.albums
  const favorite = !!file.tags.favorite
  return (
    <TileRoot
      draggable={canDrag}
      data-selected={selected}
      data-revealed={revealed}
      data-dragging={dragging}
      onDragStart={e => { if (canDrag) onDragStart(e, file) }}
      onClick={e => onClick(e, file)}
      onDoubleClick={() => onDoubleClick(file)}
    >
      <Thumbnail
        src={mediaApi.getThumbnailUrl(file.filePath, THUMB_SIZE, null, file.modified)}
        alt={file.fileName}
        type={file.type}
        iconSize={40}
      />

      {/* Play badge — the frame alone does not read as a video */}
      {file.type === 'video' && (
        <Box sx={{
          position: 'absolute', inset: 0, pointerEvents: 'none',
          display: 'flex', alignItems: 'center', justifyContent: 'center'
        }}>
          <PlayCircleOutlineIcon sx={{
            fontSize: 48, color: 'rgba(255,255,255,0.92)',
            filter: 'drop-shadow(0 2px 6px rgba(0,0,0,0.7))'
          }} />
        </Box>
      )}

      {canDrag && (
        <Box className="drag-hint" sx={{
          position: 'absolute', top: 4, left: 4,
          opacity: 0, transition: 'opacity 0.2s',
          bgcolor: 'rgba(0,0,0,0.6)', borderRadius: 1, p: 0.3
        }}>
          <DragIndicatorIcon sx={{ fontSize: 16, color: 'white' }} />
        </Box>
      )}

      {/* Context menu button */}
      <IconButton
        className="menu-btn"
        size="small"
        onClick={e => onMenu(e, file)}
        sx={{
          position: 'absolute', top: 2, right: 2,
          opacity: 0, transition: 'opacity 0.2s',
          bgcolor: 'rgba(0,0,0,0.6)', color: 'white', p: 0.3,
          '&:hover': { bgcolor: 'rgba(0,0,0,0.85)' }
        }}
      >
        <MoreVertIcon sx={{ fontSize: 16 }} />
      </IconButton>

      {/* People first; albums only when nobody is tagged. Same two-name limit. */}
      {labels.length > 0 && (
        <Box sx={{
          position: 'absolute', bottom: 0, left: 0, right: 0,
          background: 'linear-gradient(transparent, rgba(0,0,0,0.75))',
          p: 0.8, pr: onFavorite ? 4 : 0.8, display: 'flex', flexWrap: 'wrap', gap: 0.3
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

      {/* Clicking it changes the mark only: the tile is neither selected nor opened. */}
      {onFavorite && (
        <IconButton
          className="fav-btn"
          data-on={favorite}
          size="small"
          title={favoriteLabel(favorite)}
          aria-label={favoriteLabel(favorite)}
          aria-pressed={favorite}
          onClick={e => { e.stopPropagation(); onFavorite(file) }}
          onDoubleClick={e => e.stopPropagation()}
          sx={{
            position: 'absolute', bottom: 2, right: 2, p: 0.4,
            transition: 'opacity 0.2s',
            color: favorite ? FAVORITE_COLOR : 'white',
            filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.8))',
            '&:hover': { bgcolor: 'rgba(0,0,0,0.35)' }
          }}
        >
          {favorite ? <FavoriteIcon sx={{ fontSize: 18 }} /> : <FavoriteBorderIcon sx={{ fontSize: 18 }} />}
        </IconButton>
      )}
    </TileRoot>
  )
})

export function MediaGallery({
  groups, orderedFiles, loading, recursive, onRecursiveChange,
  sortField, sortDir, groupBy, onSortField, onSortDir, onGroupBy,
  selectedPaths, onSelectionChange, onDoubleClick, onDelete, onRename, onMove, onToggleFavorite,
  onShowInFolder, reveal
}: Props) {
  const { startNativeDrag, isElectron, revealInExplorer, openFile } = useElectron()
  const canDrag = !remoteHides('native-drag', apiIsLocal)
  const canOpenFile = !remoteHides('open-local-file', apiIsLocal)
  const canReveal = !remoteHides('reveal-in-explorer', apiIsLocal)
  const phone = usePhoneLayout()
  const [draggingPath, setDraggingPath] = useState<string | null>(null)
  const [menuAnchor, setMenuAnchor] = useState<{ el: HTMLElement; file: MediaFile } | null>(null)
  // Held in state, not a ref: the scroller only exists once there are files to show,
  // and both the virtualizer and the width observer need to hear about it arriving.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)

  const selectedSet = useMemo(() => new Set(selectedPaths), [selectedPaths])
  // Anchor for range selection: the last tile picked without shift.
  const anchor = useRef<string | null>(null)

  useLayoutEffect(() => {
    if (!scroller) return
    const measure = () => {
      // A hidden tab measures as zero; keep the last real width so the layout is
      // still there when the tab comes back.
      if (scroller.clientWidth > 0) setWidth(scroller.clientWidth)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [scroller])

  const tileMinWidth = phone ? TILE_MIN_WIDTH_PHONE : TILE_MIN_WIDTH
  const columns = Math.max(1, Math.floor((width - 2 * GRID_PADDING + GRID_GAP) / (tileMinWidth + GRID_GAP)))
  const tileWidth = Math.max(0, (width - 2 * GRID_PADDING - GRID_GAP * (columns - 1)) / columns)
  const tileHeight = Math.round(tileWidth / TILE_ASPECT)
  const rows = useMemo(() => buildRows(groups, columns), [groups, columns])

  // Only the rows near the viewport are mounted. Every row's height is known up
  // front, so the scrollbar is exact without measuring anything.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller,
    estimateSize: index => (rows[index].kind === 'header' ? GROUP_HEADER_HEIGHT : tileHeight + GRID_GAP),
    overscan: OVERSCAN_ROWS,
    paddingStart: groupBy === 'none' ? GRID_PADDING : 0,
    paddingEnd: GRID_PADDING
  })

  // Row heights follow the window width and the grouping, so cached positions
  // have to be thrown away when either changes.
  useLayoutEffect(() => { virtualizer.measure() }, [virtualizer, rows, tileHeight])

  // A file asked for from elsewhere is scrolled to once its folder is listed, the
  // scroller is back (loading swaps it for skeletons) and the grid knows its width —
  // before that, its row is not where it will end up.
  const [revealedPath, setRevealedPath] = useState<string | null>(null)
  const revealHandled = useRef<number | null>(null)
  useEffect(() => {
    if (!reveal || revealHandled.current === reveal.at || loading || !scroller || width === 0) return
    const index = rows.findIndex(row => row.kind === 'tiles' && row.files.some(f => f.filePath === reveal.path))
    if (index === -1) return
    revealHandled.current = reveal.at
    virtualizer.scrollToIndex(index, { align: 'center' })
    setRevealedPath(reveal.path)
  }, [reveal, rows, loading, scroller, width, virtualizer])
  useEffect(() => {
    if (!revealedPath) return
    const timer = setTimeout(() => setRevealedPath(null), REVEAL_MS)
    return () => clearTimeout(timer)
  }, [revealedPath])

  // The tile callbacks below must keep their identity or every tile re-renders, so
  // they read whatever is current from here instead of closing over it.
  const latest = useRef({ selectedPaths, selectedSet, orderedFiles, onSelectionChange, isElectron, startNativeDrag, phone, onDoubleClick })
  latest.current = { selectedPaths, selectedSet, orderedFiles, onSelectionChange, isElectron, startNativeDrag, phone, onDoubleClick }

  const handleTileClick = useCallback((e: React.MouseEvent, file: MediaFile) => {
    const { selectedPaths, selectedSet, orderedFiles, onSelectionChange, phone, onDoubleClick } = latest.current
    const path = file.filePath

    // A phone taps to look, as in any gallery; selecting would bury the grid under
    // the tags panel. The tags are one button away in the viewer.
    if (phone) {
      onDoubleClick(file)
      return
    }

    if (e.shiftKey && anchor.current) {
      // Shift-select follows the order the tiles are actually drawn in, which is
      // the sorted list after grouping — not the order the server returned.
      const from = orderedFiles.findIndex(f => f.filePath === anchor.current)
      const to = orderedFiles.findIndex(f => f.filePath === path)
      if (from !== -1 && to !== -1) {
        const [start, end] = from < to ? [from, to] : [to, from]
        onSelectionChange(orderedFiles.slice(start, end + 1).map(f => f.filePath))
        return
      }
    }

    anchor.current = path

    if (e.ctrlKey || e.metaKey) {
      onSelectionChange(
        selectedSet.has(path)
          ? selectedPaths.filter(p => p !== path)
          : [...selectedPaths, path]
      )
      return
    }

    onSelectionChange([path])
  }, [])

  const handleDragStart = useCallback((e: React.DragEvent, file: MediaFile) => {
    const { isElectron, startNativeDrag } = latest.current
    if (isElectron) {
      e.preventDefault()
      setDraggingPath(file.filePath)
      startNativeDrag?.(file.filePath, captureDragPreview(e.currentTarget))
      setTimeout(() => setDraggingPath(null), 500)
    } else {
      e.dataTransfer.setData('text/plain', file.filePath)
    }
  }, [])

  const handleMenuOpen = useCallback((e: React.MouseEvent<HTMLElement>, file: MediaFile) => {
    e.stopPropagation()
    setMenuAnchor({ el: e.currentTarget, file })
  }, [])

  const renderHeader = (group: FileGroup) => {
    const chosen = group.files.reduce((n, f) => n + (selectedSet.has(f.filePath) ? 1 : 0), 0)
    const allChosen = chosen > 0 && chosen === group.files.length

    // The checkbox owns this group's membership and leaves the rest of the
    // selection alone, so several groups can be picked one after another.
    const toggleGroup = () => {
      const groupPaths = group.files.map(f => f.filePath)
      if (allChosen) {
        const dropped = new Set(groupPaths)
        onSelectionChange(selectedPaths.filter(p => !dropped.has(p)))
      } else {
        onSelectionChange([...selectedPaths, ...groupPaths.filter(p => !selectedSet.has(p))])
      }
    }

    return (
      <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: 0.5, px: 2, pb: 0.5, height: '100%' }}>
        <Tooltip title={allChosen ? 'Зняти виділення групи' : 'Виділити всю групу'}>
          <Checkbox
            size="small"
            checked={allChosen}
            indeterminate={chosen > 0 && !allChosen}
            onChange={toggleGroup}
            sx={{ p: 0.5 }}
          />
        </Tooltip>
        <Typography variant="subtitle2" fontWeight={600} sx={{ pb: 0.5 }}>
          {group.label}
          <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
            ({group.files.length})
          </Typography>
        </Typography>
      </Box>
    )
  }

  const sortBar = (
    <SortBar sortField={sortField} sortDir={sortDir} onSortField={onSortField} onSortDir={onSortDir}
      groupBy={groupBy} onGroupBy={onGroupBy}
      recursive={recursive} onRecursiveChange={onRecursiveChange}
      selectedCount={selectedPaths.length} onClearSelection={() => onSelectionChange([])}
      phone={phone} />
  )

  let body: React.ReactNode
  if (loading) {
    body = (
      <Box sx={{
        display: 'grid', gap: 1, p: 2,
        gridTemplateColumns: `repeat(auto-fill, minmax(${tileMinWidth}px, 1fr))`
      }}>
        {Array.from({ length: 12 }).map((_, i) => (
          <Skeleton key={i} variant="rectangular"
            sx={{ width: '100%', height: 'auto', aspectRatio: '4 / 3', borderRadius: 1 }} />
        ))}
      </Box>
    )
  } else if (orderedFiles.length === 0) {
    body = (
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 300 }}>
        <Typography color="text.secondary">
          {recursive
            ? 'Немає медіафайлів у цій папці та підпапках'
            : 'Немає медіафайлів у цій папці'}
        </Typography>
      </Box>
    )
  } else {
    body = (
      <div ref={setScroller} style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
          {virtualizer.getVirtualItems().map(item => {
            const row = rows[item.index]
            if (!row) return null
            return (
              <div
                key={row.key}
                style={{
                  position: 'absolute', top: 0, left: 0, width: '100%',
                  height: item.size, transform: `translateY(${item.start}px)`
                }}
              >
                {row.kind === 'header' ? renderHeader(row.group) : (
                  <div style={{
                    display: 'grid', gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                    gap: GRID_GAP, padding: `0 ${GRID_PADDING}px`, height: tileHeight
                  }}>
                    {row.files.map(file => (
                      <Tile
                        key={file.filePath}
                        file={file}
                        selected={selectedSet.has(file.filePath)}
                        dragging={draggingPath === file.filePath}
                        onClick={handleTileClick}
                        onDoubleClick={onDoubleClick}
                        onDragStart={handleDragStart}
                        onMenu={handleMenuOpen}
                        onFavorite={onToggleFavorite}
                        revealed={revealedPath === file.filePath}
                        canDrag={canDrag}
                      />
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {sortBar}
      {body}

      {/* Context menu */}
      <Menu
        anchorEl={menuAnchor?.el}
        open={!!menuAnchor}
        onClose={() => setMenuAnchor(null)}
        onClick={() => setMenuAnchor(null)}
      >
        {canOpenFile && (
          <MenuItem onClick={() => menuAnchor && openFile?.(menuAnchor.file.filePath)}>
            <OpenInNewIcon fontSize="small" sx={{ mr: 1 }} /> Відкрити
          </MenuItem>
        )}
        {onShowInFolder && (
          <MenuItem onClick={() => { if (menuAnchor) onShowInFolder(menuAnchor.file) }}>
            <PhotoLibraryIcon fontSize="small" sx={{ mr: 1 }} /> Показати в галереї
          </MenuItem>
        )}
        {canReveal && (
          <MenuItem onClick={() => menuAnchor && revealInExplorer?.(menuAnchor.file.filePath)}>
            <FolderOpenIcon fontSize="small" sx={{ mr: 1 }} /> Показати у провіднику
          </MenuItem>
        )}
        <MenuItem onClick={() => { if (menuAnchor) onRename(menuAnchor.file) }}>
          <DriveFileRenameOutlineIcon fontSize="small" sx={{ mr: 1 }} /> Перейменувати
        </MenuItem>
        <MenuItem onClick={() => { if (menuAnchor) onMove(menuAnchor.file) }}>
          <DriveFileMoveIcon fontSize="small" sx={{ mr: 1 }} /> Перемістити
        </MenuItem>
        {/* The app asks for confirmation; Delete on the keyboard does the same for a selection. */}
        <MenuItem
          onClick={() => { if (menuAnchor) onDelete(menuAnchor.file) }}
          sx={{ color: 'error.main' }}
        >
          <DeleteIcon fontSize="small" sx={{ mr: 1 }} /> Видалити
        </MenuItem>
      </Menu>
    </Box>
  )
}

const SORT_LABELS: Record<SortField, string> = {
  name: 'За назвою',
  modified: 'За датою змінення',
  dateTaken: 'За датою знімання',
  size: 'За розміром'
}

const GROUP_LABELS: Record<GroupField, string> = {
  none: 'Без групування',
  date: 'За датою знімання',
  folder: 'За папкою'
}

function SortBar({ sortField, sortDir, onSortField, onSortDir, groupBy, onGroupBy, recursive, onRecursiveChange, selectedCount, onClearSelection, phone }: {
  sortField: SortField; sortDir: SortDir
  onSortField: (v: SortField) => void; onSortDir: (v: SortDir) => void
  groupBy: GroupField; onGroupBy: (v: GroupField) => void
  recursive: boolean; onRecursiveChange: (v: boolean) => void
  selectedCount: number; onClearSelection: () => void
  /** Folds the controls behind one button, so the bar is a single line. */
  phone: boolean
}) {
  const [optionsAnchor, setOptionsAnchor] = useState<HTMLElement | null>(null)

  const sortSelect = (
    <FormControl size="small" sx={{ minWidth: 140 }}>
      <Select
        value={sortField}
        onChange={e => onSortField(e.target.value as SortField)}
        displayEmpty
        sx={{ fontSize: '0.8rem' }}
      >
        {Object.entries(SORT_LABELS).map(([value, label]) => (
          <MenuItem key={value} value={value}>{label}</MenuItem>
        ))}
      </Select>
    </FormControl>
  )
  const dirSelect = (
    <FormControl size="small" sx={{ minWidth: 100 }}>
      <Select
        value={sortDir}
        onChange={e => onSortDir(e.target.value as SortDir)}
        sx={{ fontSize: '0.8rem' }}
      >
        <MenuItem value="asc">↑ Зростання</MenuItem>
        <MenuItem value="desc">↓ Спадання</MenuItem>
      </Select>
    </FormControl>
  )
  const groupSelect = (
    <FormControl size="small" sx={{ minWidth: 140 }}>
      <Select
        value={groupBy}
        onChange={e => onGroupBy(e.target.value as GroupField)}
        displayEmpty
        sx={{ fontSize: '0.8rem' }}
      >
        {Object.entries(GROUP_LABELS).map(([value, label]) => (
          <MenuItem key={value} value={value}>{label}</MenuItem>
        ))}
      </Select>
    </FormControl>
  )
  const subfolders = (
    <Tooltip title="Показувати також файли з усіх вкладених папок">
      <FormControlLabel
        sx={{ ml: 0.5, mr: 0 }}
        control={
          <Checkbox
            size="small"
            checked={recursive}
            onChange={e => onRecursiveChange(e.target.checked)}
          />
        }
        label={
          <Typography variant="caption" color="text.secondary">
            Включно з підпапками
          </Typography>
        }
      />
    </Tooltip>
  )
  const selected = selectedCount > 1 && (
    <Chip
      size="small"
      color="primary"
      label={`Вибрано: ${selectedCount}`}
      onDelete={onClearSelection}
      sx={{ ml: 'auto' }}
    />
  )

  if (phone) {
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, pt: 1, pb: 0.5, flexShrink: 0 }}>
        <Button size="small" color="inherit" startIcon={<SortIcon />}
          onClick={e => setOptionsAnchor(e.currentTarget)}
          sx={{ color: 'text.secondary', textTransform: 'none', minWidth: 0 }}>
          {SORT_LABELS[sortField]} {sortDir === 'asc' ? '↑' : '↓'}
        </Button>
        <Popover open={!!optionsAnchor} anchorEl={optionsAnchor} onClose={() => setOptionsAnchor(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
          <Stack spacing={1} sx={{ p: 2, width: 260 }}>
            <Typography variant="caption" color="text.secondary">Сортування</Typography>
            {sortSelect}
            {dirSelect}
            <Typography variant="caption" color="text.secondary" sx={{ pt: 1 }}>Групування</Typography>
            {groupSelect}
            {subfolders}
          </Stack>
        </Popover>
        {selected}
      </Box>
    )
  }

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, pt: 1, pb: 0.5, flexWrap: 'wrap', flexShrink: 0 }}>
      <SortIcon fontSize="small" sx={{ color: 'text.secondary' }} />
      {sortSelect}
      {dirSelect}

      <Divider orientation="vertical" flexItem sx={{ my: 0.5 }} />

      <GroupWorkIcon fontSize="small" sx={{ color: 'text.secondary' }} />
      {groupSelect}
      {subfolders}

      {selected || (
        // Keyboard and mouse only; a touch screen has neither.
        <Typography variant="caption" color="text.secondary"
          sx={{ ml: 'auto', '@media (hover: none)': { display: 'none' } }}>
          Ctrl+клік — кілька, Shift+клік — діапазон, Delete — видалити
        </Typography>
      )}
    </Box>
  )
}
