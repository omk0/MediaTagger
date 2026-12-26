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
import RotateLeftIcon from '@mui/icons-material/RotateLeft'
import RotateRightIcon from '@mui/icons-material/RotateRight'
import FavoriteIcon from '@mui/icons-material/Favorite'
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder'
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibrary'
import { FEATURES, MediaFile, apiIsLocal, mediaApi, THUMB_SIZE } from '../api/client'
import { remoteHides } from '../remoteUi'
import { FileGroup, GroupField, SortDir, SortField, pathsToDrag } from '../utils/mediaOrder'
import {
  GalleryAnchor, GalleryRow, anchorAt, layoutGallery, rowOf, scrollTopFor, tileMinWidth
} from '../utils/galleryLayout'
import { Thumbnail } from './Thumbnail'
import { FAVORITE_COLOR, favoriteLabel } from './FavoriteButton'
import { useElectron } from '../hooks/useElectron'
import { usePhoneLayout } from '../hooks/usePhoneLayout'
import { pictureRatio, usePictureSizes } from '../hooks/usePictureSizes'
import { useStoredFlag } from '../hooks/useStoredFlag'
import { useLook, useMacLayout } from '../hooks/useLook'
import { gallerySpacing } from '../utils/look'
import { TurnDegrees, canTurn } from '../utils/rotate'
import { useFeature } from '../useFeature'

// Rows kept mounted beyond each edge of the viewport, so a normal scroll never
// outruns the tiles.
const OVERSCAN_ROWS = 3
// Rows past the mounted ones whose sizes are asked for along with them, so a tile usually
// has its shape before it is scrolled to.
const SIZES_AHEAD_ROWS = 20
// Below this width a tile has no room for names and a heart side by side.
const NARROW_TILE = 130
const ORIGINAL_RATIO_KEY = 'mediatagger.galleryOriginalRatio'
// Matches the size the main process shrinks drag icons to.
const DRAG_ICON_SIZE = 64
const NOTHING_DRAGGED: ReadonlySet<string> = new Set()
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
  /** Turns the photo on disk; not offered without it. */
  onRotate?: (file: MediaFile, degrees: TurnDegrees) => void
  /** Marks the file as a favorite or takes the mark off. Without it the tiles show no heart. */
  onToggleFavorite?: (file: MediaFile) => void
  /** Opens the file's own folder with it in view; offered while the grid shows search results. */
  onShowInFolder?: (file: MediaFile) => void
  /**
   * Scroll to this file once it is listed and outline it for a moment. A new `at` asks again.
   * With an offset it is the place the user left, taken back to as it was and not pointed out.
   * With `end` its row goes to the bottom of the window, with what is before it in view.
   */
  reveal?: { path: string; at: number; offset?: number; end?: boolean } | null
  /** Kept up to date with the picture the gallery is scrolled to. */
  anchor: React.MutableRefObject<GalleryAnchor | null>
  /** Shown over the sorting: where these photos are from. */
  header?: React.ReactNode
  /** The files are those of every library folder, not of one. */
  library?: boolean
  /** The photos scroll under the bars rather than below them. */
  under?: boolean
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
  /** Px, for a tile in its picture's proportions; without it the tile fills its column. */
  width?: number
}

// Memoised so that selecting one photo re-renders that tile, not the whole screen.
const Tile = memo(function Tile({ file, selected, dragging, onClick, onDoubleClick, onDragStart, onMenu, onFavorite, revealed, canDrag, width }: TileProps) {
  const labels = file.tags.people.length > 0 ? file.tags.people : file.tags.albums
  const favorite = !!file.tags.favorite
  const narrow = width !== undefined && width < NARROW_TILE
  const shown = narrow ? 1 : 2
  // A narrow tile gives the heart its place only when it is there to stay; an empty one is
  // over the names just while the pointer is.
  const besideHeart = !!onFavorite && (!narrow || favorite)
  return (
    <TileRoot
      className="mt-tile"
      style={width === undefined ? undefined : { width, flex: 'none' }}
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
          p: narrow ? 0.5 : 0.8, pr: besideHeart ? (narrow ? 3.5 : 4) : (narrow ? 0.5 : 0.8), display: 'flex', flexWrap: 'wrap', gap: 0.3
        }}>
          {labels.slice(0, shown).map(label => (
            <Chip key={label} label={label} size="small"
              sx={{ height: 18, fontSize: '0.65rem', bgcolor: 'rgba(255,255,255,0.15)', color: 'white' }} />
          ))}
          {labels.length > shown && (
            <Chip label={`+${labels.length - shown}`} size="small"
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
  selectedPaths, onSelectionChange, onDoubleClick, onDelete, onRename, onMove, onRotate, onToggleFavorite,
  onShowInFolder, reveal, anchor, header, library = false, under = false
}: Props) {
  const { startNativeDrag, isElectron, revealInExplorer, openFile } = useElectron()
  const canDrag = !remoteHides('native-drag', apiIsLocal)
  const canOpenFile = !remoteHides('open-local-file', apiIsLocal)
  const canReveal = !remoteHides('reveal-in-explorer', apiIsLocal)
  const phone = usePhoneLayout()
  const [draggingPaths, setDraggingPaths] = useState<ReadonlySet<string>>(NOTHING_DRAGGED)
  const [menuAnchor, setMenuAnchor] = useState<{ el: HTMLElement; file: MediaFile } | null>(null)
  // Held in state, not a ref: the scroller only exists once there are files to show,
  // and both the virtualizer and the width observer need to hear about it arriving.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)

  const selectedSet = useMemo(() => new Set(selectedPaths), [selectedPaths])
  // Where a range selection starts: the last tile picked without shift.
  const rangeStart = useRef<string | null>(null)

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

  const [wantsOriginal, setWantsOriginal] = useStoredFlag(ORIGINAL_RATIO_KEY, false)
  // An older API knows no sizes, and every tile would be 4:3 again; the choice is kept for
  // a server that does. Until this one has answered, the listing itself is a good guess.
  const canOriginal = useFeature(FEATURES.pictureSizes) !== false
  const original = wantsOriginal && canOriginal

  const nearby = () => {
    const mounted = virtualizer.getVirtualItems()
    if (mounted.length === 0) return []
    return rows
      .slice(Math.max(0, mounted[0].index - SIZES_AHEAD_ROWS), mounted[mounted.length - 1].index + 1 + SIZES_AHEAD_ROWS)
      .flatMap(row => (row.kind === 'tiles' ? row.files : []))
  }
  const sizesVersion = usePictureSizes(orderedFiles, original, nearby)

  const spacing = gallerySpacing(useLook().look, useMacLayout())
  // The bars wrap onto more lines in a narrow window, so how much they cover is measured.
  const [head, setHead] = useState<HTMLDivElement | null>(null)
  const [headHeight, setHeadHeight] = useState(0)
  useLayoutEffect(() => {
    if (!head || !under) return
    const measure = () => { if (head.offsetHeight > 0) setHeadHeight(head.offsetHeight) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(head)
    return () => observer.disconnect()
  }, [head, under])
  const above = under ? headHeight : 0
  const layout = useMemo(
    () => layoutGallery(groups, { width, phone, ratioOf: original ? pictureRatio : null, spacing, above }),
    // The version stands for the sizes found since; pictureRatio reads them where they are kept.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groups, width, phone, original, sizesVersion, spacing, above])
  const { rows, columns } = layout

  // Only the rows near the viewport are mounted. Every row's height is known up
  // front, so the scrollbar is exact without measuring anything.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller,
    estimateSize: index => rows[index].size,
    overscan: OVERSCAN_ROWS,
    paddingStart: rows[0]?.top ?? 0,
    paddingEnd: spacing.padding + spacing.end
  })

  // `anchor` is what to keep in view while rows change under it: the picture at the top of the window,
  // or the one just asked for. It stays the same one until the user scrolls, so a window
  // dragged narrower and back, or a mode tried and left, ends where it began.
  // Where the last placement put the scroller; the scroll event it causes is not the user's.
  const placedAt = useRef<number | null>(null)
  // A hidden tab has no scroll position to set. It is set when the tab is back.
  const placeLater = useRef(false)

  // The picture held at the bottom edge rather than where its row starts. The bars above may
  // still wrap, and the rows change height, after the app has opened at the newest photos.
  const heldAtBottom = useRef<string | null>(null)

  const currentAbove = useRef(above)
  currentAbove.current = above
  const currentSpacing = useRef(spacing)
  currentSpacing.current = spacing

  const place = useCallback((rows: GalleryRow[]) => {
    if (!scroller || !anchor.current) return
    if (scroller.clientHeight === 0) { placeLater.current = true; return }
    const held = heldAtBottom.current ? rows[rowOf(rows, heldAtBottom.current)] : undefined
    if (heldAtBottom.current && held) {
      const { padding, end } = currentSpacing.current
      const offset = scroller.clientHeight - currentAbove.current - held.size - padding - end
      anchor.current = { path: heldAtBottom.current, offset: Math.max(0, offset) }
    }
    const target = scrollTopFor(rows, anchor.current, currentAbove.current)
    if (target === null) return
    scroller.scrollTop = target
    placedAt.current = scroller.scrollTop
    // The virtualizer hears of it with the next scroll event, a frame too late: until then
    // it would mount the rows of the old position.
    virtualizer.scrollOffset = scroller.scrollTop
  }, [scroller, virtualizer])

  const currentRows = useRef(rows)
  currentRows.current = rows
  useEffect(() => {
    if (!scroller) return
    heldAtBottom.current = null
    anchor.current = anchorAt(currentRows.current, scroller.scrollTop, currentAbove.current)
    const onScroll = () => {
      if (scroller.clientHeight === 0) return
      if (placedAt.current !== null && Math.abs(scroller.scrollTop - placedAt.current) <= 1) return
      placedAt.current = null
      heldAtBottom.current = null
      anchor.current = anchorAt(currentRows.current, scroller.scrollTop, currentAbove.current)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    const observer = new ResizeObserver(() => {
      if ((!placeLater.current && !heldAtBottom.current) || scroller.clientHeight === 0) return
      placeLater.current = false
      place(currentRows.current)
    })
    observer.observe(scroller)
    return () => { scroller.removeEventListener('scroll', onScroll); observer.disconnect() }
  }, [scroller, place])

  // Rows moved, so positions the virtualizer remembers have to be thrown away. The same
  // files laid out anew keep their place; other files (a new sort, a filter) keep the
  // scroll position, as there is nothing to say which of them was meant.
  const laidOutGroups = useRef(groups)
  useLayoutEffect(() => {
    if (laidOutGroups.current === groups) place(rows)
    else if (scroller && scroller.clientHeight > 0) {
      placedAt.current = null
      heldAtBottom.current = null
      anchor.current = anchorAt(rows, scroller.scrollTop, currentAbove.current)
    }
    laidOutGroups.current = groups
    virtualizer.measure()
    // Only a new layout moves anything; the scroller arriving is handled above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout])

  // A file asked for from elsewhere is scrolled to once its folder is listed, the
  // scroller is back (loading swaps it for skeletons) and the grid knows its width —
  // before that, its row is not where it will end up.
  const [revealedPath, setRevealedPath] = useState<string | null>(null)
  const revealHandled = useRef<number | null>(null)
  useEffect(() => {
    if (!reveal || revealHandled.current === reveal.at || loading || !scroller || width === 0) return
    const row = rows[rowOf(rows, reveal.path)]
    if (!row) return
    revealHandled.current = reveal.at
    // In the middle of the window, or at its bottom, and held there while sizes come in around it.
    heldAtBottom.current = reveal.end ? reveal.path : null
    anchor.current = { path: reveal.path, offset: reveal.offset ?? Math.max(0, (scroller.clientHeight - above - row.height) / 2) }
    place(rows)
    virtualizer.measure()
    if (reveal.offset === undefined && !reveal.end) setRevealedPath(reveal.path)
  }, [reveal, rows, loading, scroller, width, above, virtualizer, place])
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

    if (e.shiftKey && rangeStart.current) {
      // Shift-select follows the order the tiles are actually drawn in, which is
      // the sorted list after grouping — not the order the server returned.
      const from = orderedFiles.findIndex(f => f.filePath === rangeStart.current)
      const to = orderedFiles.findIndex(f => f.filePath === path)
      if (from !== -1 && to !== -1) {
        const [start, end] = from < to ? [from, to] : [to, from]
        onSelectionChange(orderedFiles.slice(start, end + 1).map(f => f.filePath))
        return
      }
    }

    rangeStart.current = path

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
    const { isElectron, startNativeDrag, selectedSet, orderedFiles } = latest.current
    const paths = pathsToDrag(file.filePath, selectedSet, orderedFiles)
    if (isElectron) {
      e.preventDefault()
      setDraggingPaths(new Set(paths))
      startNativeDrag?.(paths, captureDragPreview(e.currentTarget))
      setTimeout(() => setDraggingPaths(NOTHING_DRAGGED), 500)
    } else {
      e.dataTransfer.setData('text/plain', paths.join('\n'))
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
      <Box className="mt-day" sx={{ display: 'flex', alignItems: 'flex-end', gap: 0.5, px: 2, pb: 0.5, height: '100%' }}>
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
      original={original} onOriginalChange={canOriginal ? setWantsOriginal : undefined}
      selectedCount={selectedPaths.length} onClearSelection={() => onSelectionChange([])}
      phone={phone} />
  )

  let body: React.ReactNode
  if (loading) {
    body = (
      <Box sx={{
        display: 'grid', gap: 1, p: 2,
        gridTemplateColumns: `repeat(auto-fill, minmax(${tileMinWidth(phone)}px, 1fr))`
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
          {library ? 'Немає медіафайлів'
            : recursive
            ? 'Немає медіафайлів у цій папці та підпапках'
            : 'Немає медіафайлів у цій папці'}
        </Typography>
      </Box>
    )
  } else {
    body = (
      <div ref={setScroller} style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <div style={{ height: layout.height, position: 'relative', width: '100%' }}>
          {virtualizer.getVirtualItems().map(item => {
            const row = rows[item.index]
            if (!row) return null
            return (
              <div
                key={row.key}
                style={{
                  position: 'absolute', top: 0, left: 0, width: '100%',
                  height: row.size, transform: `translateY(${row.top}px)`
                }}
              >
                {row.kind === 'header' ? renderHeader(row.group) : (
                  <div style={{
                    ...(row.widths
                      ? { display: 'flex' }
                      : { display: 'grid', gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }),
                    gap: spacing.gap, padding: `0 ${spacing.padding}px`, height: row.height
                  }}>
                    {row.files.map((file, i) => (
                      <Tile
                        key={file.filePath}
                        file={file}
                        selected={selectedSet.has(file.filePath)}
                        dragging={draggingPaths.has(file.filePath)}
                        onClick={handleTileClick}
                        onDoubleClick={onDoubleClick}
                        onDragStart={handleDragStart}
                        onMenu={handleMenuOpen}
                        onFavorite={onToggleFavorite}
                        revealed={revealedPath === file.filePath}
                        canDrag={canDrag}
                        width={row.widths?.[i]}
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
    <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' }}>
      <Box ref={setHead} className={under ? 'mt-head mt-head-over' : 'mt-head'} sx={{ flexShrink: 0 }}>
        {header}
        {sortBar}
      </Box>
      {/* The grid lays itself out clear of the bars; what stands in for it is pushed down. */}
      {above > 0 && (loading || orderedFiles.length === 0) && <Box sx={{ height: above, flexShrink: 0 }} />}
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
            <PhotoLibraryIcon fontSize="small" sx={{ mr: 1 }} /> Показати в папці
          </MenuItem>
        )}
        {canReveal && (
          <MenuItem onClick={() => menuAnchor && revealInExplorer?.(menuAnchor.file.filePath)}>
            <FolderOpenIcon fontSize="small" sx={{ mr: 1 }} /> Показати у провіднику
          </MenuItem>
        )}
        {/* An array, as a menu takes no fragments. */}
        {onRotate && menuAnchor && canTurn(menuAnchor.file) && [
          <MenuItem key="right" onClick={() => onRotate(menuAnchor.file, 90)}>
            <RotateRightIcon fontSize="small" sx={{ mr: 1 }} /> Повернути праворуч
          </MenuItem>,
          <MenuItem key="left" onClick={() => onRotate(menuAnchor.file, 270)}>
            <RotateLeftIcon fontSize="small" sx={{ mr: 1 }} /> Повернути ліворуч
          </MenuItem>
        ]}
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

function SortBar({ sortField, sortDir, onSortField, onSortDir, groupBy, onGroupBy, recursive, onRecursiveChange, original, onOriginalChange, selectedCount, onClearSelection, phone }: {
  sortField: SortField; sortDir: SortDir
  onSortField: (v: SortField) => void; onSortDir: (v: SortDir) => void
  groupBy: GroupField; onGroupBy: (v: GroupField) => void
  recursive: boolean; onRecursiveChange: (v: boolean) => void
  /** Tiles in the pictures' own proportions; not offered without a way to change it. */
  original: boolean; onOriginalChange?: (v: boolean) => void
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
  const proportions = onOriginalChange && (
    <Tooltip title="Показувати фото цілими, а не обрізаними до однакових прямокутників">
      <FormControlLabel
        sx={{ ml: 0.5, mr: 0 }}
        control={
          <Checkbox
            size="small"
            checked={original}
            onChange={e => onOriginalChange(e.target.checked)}
          />
        }
        label={
          <Typography variant="caption" color="text.secondary">
            Оригінальні пропорції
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
      <Box className="mt-sort" sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, pt: 1, pb: 0.5, flexShrink: 0 }}>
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
            {proportions}
          </Stack>
        </Popover>
        {selected}
      </Box>
    )
  }

  return (
    <Box className="mt-sort" sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, pt: 1, pb: 0.5, flexWrap: 'wrap', flexShrink: 0 }}>
      <SortIcon fontSize="small" sx={{ color: 'text.secondary' }} />
      {sortSelect}
      {dirSelect}

      <Divider orientation="vertical" flexItem sx={{ my: 0.5 }} />

      <GroupWorkIcon fontSize="small" sx={{ color: 'text.secondary' }} />
      {groupSelect}
      {subfolders}
      {proportions}

      {selected || (
        // Keyboard and mouse only; a touch screen has neither.
        <Typography className="mt-hint" variant="caption" color="text.secondary"
          sx={{ ml: 'auto', '@media (hover: none)': { display: 'none' } }}>
          Ctrl+клік — кілька, Shift+клік — діапазон, Delete — видалити
        </Typography>
      )}
    </Box>
  )
}
