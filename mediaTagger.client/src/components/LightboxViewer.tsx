import React, { useEffect, useState, useCallback, useRef } from 'react'
import {
  Box, IconButton, Typography, Backdrop, Fade, Chip, Tooltip, Button, Snackbar
} from '@mui/material'
import CloseIcon from '@mui/icons-material/Close'
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined'
import FolderOpenIcon from '@mui/icons-material/FolderOpen'
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibrary'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import OpenInNewIcon from '@mui/icons-material/OpenInNew'
import VideocamOffOutlinedIcon from '@mui/icons-material/VideocamOffOutlined'
import ZoomInIcon from '@mui/icons-material/ZoomIn'
import ZoomOutIcon from '@mui/icons-material/ZoomOut'
import ZoomOutMapIcon from '@mui/icons-material/ZoomOutMap'
import LocationOnIcon from '@mui/icons-material/LocationOn'
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import DriveFileRenameOutlineIcon from '@mui/icons-material/DriveFileRenameOutline'
import DriveFileMoveIcon from '@mui/icons-material/DriveFileMove'
import RotateLeftIcon from '@mui/icons-material/RotateLeft'
import RotateRightIcon from '@mui/icons-material/RotateRight'
import { MediaFile, apiIsLocal, mediaApi, needsViewerRendition, THUMB_SIZE, THUMB_SIZE_SMALL, VIEWER_SIZE } from '../api/client'
import { remoteHides } from '../remoteUi'
import { Thumbnail } from './Thumbnail'
import { GlassLens } from './GlassLens'
import { FavoriteButton } from './FavoriteButton'
import { useElectron } from '../hooks/useElectron'
import { usePhoneLayout } from '../hooks/usePhoneLayout'
import { useStoredFlag } from '../hooks/useStoredFlag'
import { useNoteViewed } from '../hooks/usePlaceSource'
import { TurnDegrees, canTurn } from '../utils/rotate'

// Whether the info sidebar was open when a photo was last looked at.
const INFO_OPEN_KEY = 'mediatagger.viewerInfoOpen'

// A phone's vh counts the space under its address bar, so the viewer measures by
// what is actually visible where the browser can tell. On a desktop the two are equal.
const VISIBLE_HEIGHT = '@supports (height: 100dvh)'

// Zoom limits for photo review. MIN_ZOOM is 'fits the screen'.
const MIN_ZOOM = 1
const MAX_ZOOM = 8
// Per wheel notch / button press.
const ZOOM_STEP = 1.25
const DOUBLE_CLICK_ZOOM = 2.5

interface Props {
  file: MediaFile | null
  files: MediaFile[]
  onClose: () => void
  onNavigate: (file: MediaFile) => void
  /** The info button hands the file to the tags panel outside; unused where renderInfo is given. */
  onOpenTags?: (file: MediaFile) => void
  /**
   * The file's details and tags, shown in a sidebar beside the picture. The info button
   * (and the I key) shows or hides it, and the next photo opens the way it was left.
   */
  renderInfo?: (file: MediaFile, onHide: () => void) => React.ReactNode
  // Optional: label shown above filmstrip (e.g. "Поруч на мапі")
  contextLabel?: string
  /** Opens the file's folder in the gallery with the file in view; left out where it is there already. */
  onShowInApp?: (file: MediaFile) => void
  /** Asks to delete the file from disk; left out where the viewer cannot follow a delete. */
  onDelete?: (file: MediaFile) => void
  /** Asks for a new file name. */
  onRename?: (file: MediaFile) => void
  /** Asks which folder to move the file into. */
  onMove?: (file: MediaFile) => void
  /** Turns the open photo on disk. */
  onRotate?: (file: MediaFile, degrees: TurnDegrees) => void
  /** Marks the open file as a favorite or takes the mark off; no heart without it. */
  onToggleFavorite?: (file: MediaFile) => void
  /** A click beside the picture closes the viewer. */
  closeOnOutsideClick?: boolean
  /** Take the whole screen while this photo is open. */
  fullscreen?: boolean
  /** Ctrl+C copies the open photo. Absent means on. */
  copyPhoto?: boolean
  /** A dialog is open on top; the keys are its, not the viewer's. */
  paused?: boolean
}

// Further than this between press and release is a drag (a pan), not a click.
const CLICK_SLOP_PX = 5
// Further than this sideways, a finger on an unzoomed photo is a swipe to the next one.
const SWIPE_PX = 50

/** Where an <img> with object-fit: contain actually draws, inside its own box. */
function pictureRect(img: HTMLImageElement) {
  const box = img.getBoundingClientRect()
  if (!img.naturalWidth || !img.naturalHeight) return box
  const scale = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight)
  const width = img.naturalWidth * scale
  const height = img.naturalHeight * scale
  const left = box.left + (box.width - width) / 2
  const top = box.top + (box.height - height) / 2
  return { left, top, right: left + width, bottom: top + height }
}

/** The address of the big picture: the original, or a rendition when the original is more than the screen can use. */
function viewerSrc(file: MediaFile, original: boolean): string {
  const rendition = !original && needsViewerRendition(file)
  return mediaApi.getThumbnailUrl(file.filePath, rendition ? VIEWER_SIZE : undefined, null, file.modified)
}

export function LightboxViewer({
  file, files, onClose, onNavigate, onOpenTags, renderInfo, contextLabel, onShowInApp, onDelete, onRename, onMove,
  onRotate, onToggleFavorite, closeOnOutsideClick, fullscreen, copyPhoto = true, paused
}: Props) {
  const { revealInExplorer, openFile, isElectron, copyPhoto: copyPhotoToClipboard } = useElectron()
  const canReveal = !remoteHides('reveal-in-explorer', apiIsLocal)
  const canOpenFile = !remoteHides('open-local-file', apiIsLocal)
  const copyPhotoRef = useRef(copyPhotoToClipboard)
  copyPhotoRef.current = copyPhotoToClipboard
  const [copyNote, setCopyNote] = useState<string | null>(null)
  const phone = usePhoneLayout()
  useNoteViewed(file)
  const [infoOpen, setInfoOpen] = useStoredFlag(INFO_OPEN_KEY, false)
  const showInfo = !!renderInfo && infoOpen
  const hideInfo = useCallback(() => setInfoOpen(false), [setInfoOpen])
  // Set when the <video> element gives up on the file's codec.
  const [videoError, setVideoError] = useState(false)
  const [view, setView] = useState({ zoom: MIN_ZOOM, x: 0, y: 0 })
  const [panning, setPanning] = useState(false)
  // Which file's full-size picture has arrived; until then its tile preview stands in.
  const [loadedPath, setLoadedPath] = useState<string | null>(null)
  // Zooming in is what needs the original; until then a screen-sized rendition is enough.
  const [fullRes, setFullRes] = useState(false)
  // Held so the browser does not drop the neighbours' downloads half-way.
  const preloaded = useRef<HTMLImageElement[]>([])
  const stageRef = useRef<HTMLDivElement | null>(null)
  const shellRef = useRef<HTMLDivElement | null>(null)
  // Everything but the info sidebar: the bars, the picture and the filmstrip.
  const viewRef = useRef<HTMLDivElement | null>(null)
  const mediaRef = useRef<HTMLDivElement | null>(null)
  const panStart = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)
  // Where the last press went down, to tell a click from the end of a pan.
  const pressedAt = useRef<{ x: number; y: number } | null>(null)
  const swipeStart = useRef<{ x: number; y: number } | null>(null)
  const currentIndex = file ? files.findIndex(f => f.filePath === file.filePath) : -1

  // Keeps the picture from being dragged off the stage entirely: the further it is
  // scaled up, the further it may travel.
  const clampOffset = useCallback((x: number, y: number, scale: number) => {
    const stage = stageRef.current
    const img = stage?.querySelector('img')
    if (!stage || !img) return { x, y }
    const maxX = Math.max(0, (img.offsetWidth * scale - stage.clientWidth) / 2)
    const maxY = Math.max(0, (img.offsetHeight * scale - stage.clientHeight) / 2)
    return {
      x: Math.min(maxX, Math.max(-maxX, x)),
      y: Math.min(maxY, Math.max(-maxY, y))
    }
  }, [])

  /**
   * Scales by `factor`, holding the point under (cx, cy) still — those are measured
   * from the centre of the stage, which is where the transform origin sits.
   */
  const zoomBy = useCallback((factor: number, cx = 0, cy = 0) => {
    setView(prev => {
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, prev.zoom * factor))
      if (zoom === prev.zoom) return prev
      if (zoom === MIN_ZOOM) return { zoom, x: 0, y: 0 }
      const ratio = zoom / prev.zoom
      const { x, y } = clampOffset(
        cx - (cx - prev.x) * ratio,
        cy - (cy - prev.y) * ratio,
        zoom
      )
      return { zoom, x, y }
    })
  }, [clampOffset])

  const resetZoom = useCallback(() => setView({ zoom: MIN_ZOOM, x: 0, y: 0 }), [])

  // Zoomed in, the picture has to be the real one.
  useEffect(() => { if (view.zoom > MIN_ZOOM) setFullRes(true) }, [view.zoom])

  const goPrev = useCallback(() => {
    if (currentIndex > 0) onNavigate(files[currentIndex - 1])
  }, [currentIndex, files, onNavigate])

  const goNext = useCallback(() => {
    if (currentIndex < files.length - 1) onNavigate(files[currentIndex + 1])
  }, [currentIndex, files, onNavigate])

  // The gallery asks for the whole screen. Leaving it on while stepping through
  // photos, and dropping it when the viewer closes.
  const open = !!file
  useEffect(() => {
    const shell = shellRef.current
    if (!open || !fullscreen || !shell) return
    shell.requestFullscreen?.().catch(() => {})
    return () => {
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
    }
  }, [open, fullscreen])

  // A new file deserves a fresh attempt at the built-in player, at 100%.
  useEffect(() => {
    setVideoError(false)
    setLoadedPath(null)
    setFullRes(false)
    resetZoom()
  }, [file?.filePath, resetZoom])

  // Turned, it has another shape. The picture itself stays up until the turned one is here.
  useEffect(() => { resetZoom() }, [file?.modified, resetZoom])

  // Stepping through photos is nearly always to the next or the previous one, so
  // both are fetched while the current one is being looked at.
  useEffect(() => {
    if (currentIndex === -1) return
    preloaded.current = [files[currentIndex + 1], files[currentIndex - 1]]
      .filter(f => f?.type === 'image')
      .map(f => {
        const img = new Image()
        // Same mode as the viewer's own <img>, so the two share a cache entry.
        img.crossOrigin = 'anonymous'
        img.decoding = 'async'
        img.src = viewerSrc(f, false)
        return img
      })
  }, [currentIndex, files])

  // Registered by hand because React's onWheel is passive — it could not stop the
  // window itself from zooming on ctrl+wheel.
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = stage.getBoundingClientRect()
      zoomBy(
        e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP,
        e.clientX - (rect.left + rect.width / 2),
        e.clientY - (rect.top + rect.height / 2)
      )
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [file?.filePath, file?.type, zoomBy])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!file || paused) return
      // Typing in the info sidebar, or in a dialog it opened (the map picker): an arrow
      // there moves the caret or the map, and Delete deletes a letter, not the file.
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"], .MuiModal-root')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && copyPhoto && file.type === 'image') {
        e.preventDefault()
        copyPhotoRef.current(file.filePath)
          .then(() => setCopyNote('Фото скопійовано'))
          .catch(() => setCopyNote('Не вдалося скопіювати фото'))
        return
      }
      if (e.key === 'Escape') onClose()
      if (e.key === 'Delete' && onDelete) onDelete(file)
      if (e.key === 'ArrowLeft') goPrev()
      if (e.key === 'ArrowRight') goNext()
      if (e.key === '+' || e.key === '=') zoomBy(ZOOM_STEP)
      if (e.key === '-' || e.key === '_') zoomBy(1 / ZOOM_STEP)
      if (e.key === '0') resetZoom()
      // By the key's place, so the Ukrainian layout (Ш) works too.
      if (e.code === 'KeyR' && onRotate && canTurn(file) && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey)
        onRotate(file, e.shiftKey ? 270 : 90)
      if (e.code === 'KeyI' && renderInfo && !e.ctrlKey && !e.metaKey && !e.altKey) setInfoOpen(!infoOpen)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [file, paused, copyPhoto, goPrev, goNext, onClose, onDelete, onRotate, zoomBy, resetZoom, renderInfo, infoOpen, setInfoOpen])

  /**
   * With the setting on, a click on the dark area closes the viewer. Clicks on the
   * picture, the video, the bars and the filmstrip land on their own elements and
   * are left alone; the photo stage is wider than the photo, so there it is measured.
   */
  const handleBackgroundClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation()
    if (!closeOnOutsideClick) return
    const target = e.target
    if (target !== e.currentTarget && target !== viewRef.current && target !== mediaRef.current
      && target !== stageRef.current) return
    const start = pressedAt.current
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > CLICK_SLOP_PX) return
    if (target === stageRef.current) {
      const onPicture = Array.from(stageRef.current.querySelectorAll('img')).some(img => {
        const r = pictureRect(img)
        return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
      })
      if (onPicture) return
    }
    onClose()
  }

  if (!file) return null

  // Neighbours shown each side in the filmstrip; a phone fits five tiles across.
  const filmstripReach = phone ? 2 : 5

  return (
    <Backdrop
      open={!!file}
      onClick={onClose}
      sx={{ zIndex: 1300, bgcolor: 'rgba(0,0,0,0.95)' }}
    >
      <Fade in={!!file}>
        <Box
          className="mt-viewer"
          ref={shellRef}
          onClick={handleBackgroundClick}
          onPointerDownCapture={e => { pressedAt.current = { x: e.clientX, y: e.clientY } }}
          sx={{
            position: 'relative', display: 'flex',
            width: '100vw', height: '100vh', bgcolor: '#000',
            [VISIBLE_HEIGHT]: { height: '100dvh' }
          }}
        >
          {/* The picture with its bars, narrowed by the info sidebar when that is open */}
          <Box ref={viewRef} sx={{
            position: 'relative', flex: 1, minWidth: 0,
            display: 'flex', flexDirection: 'column', alignItems: 'center'
          }}>
            {/* Top bar */}
            <Box className="mt-viewer-bar" sx={{
              position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10,
              // A phone's bar holds up to ten buttons; tighter spacing keeps them on one line.
              display: 'flex', alignItems: 'center', gap: phone ? 0.25 : 1, p: phone ? 1 : 1.5,
              flexWrap: phone ? 'wrap' : undefined,
              background: 'linear-gradient(rgba(0,0,0,0.75), transparent)'
            }}>
              <GlassLens />
              <Typography variant="body2" color="white" sx={{ flex: 1 }} noWrap>
                {file.fileName}
                <Typography component="span" variant="caption" color="grey.400" sx={{ ml: 1 }}>
                  {currentIndex + 1} / {files.length}
                  {contextLabel && (
                    <Typography component="span" variant="caption" color="primary.light" sx={{ ml: 1 }}>
                      · {contextLabel}
                    </Typography>
                  )}
                </Typography>
              </Typography>

              {/* Tags chips. On a phone the buttons leave them no room, so they wrap
                  onto a line of their own under the bar; elsewhere the box is not there
                  for layout at all. */}
              <Box sx={phone
                ? { order: 1, flexBasis: '100%', display: 'flex', flexWrap: 'wrap', gap: 0.5, '&:empty': { display: 'none' } }
                : { display: 'contents' }}>
                {file.tags.people.slice(0, 2).map(p => (
                  <Chip key={p} label={p} size="small"
                    sx={{ height: 20, fontSize: '0.65rem', bgcolor: 'rgba(255,255,255,0.15)', color: 'white' }} />
                ))}
                {file.tags.photographer && (
                  <Tooltip title="Фотограф">
                    <Chip
                      icon={<PhotoCameraIcon sx={{ fontSize: '12px !important', color: 'white !important' }} />}
                      label={file.tags.photographer} size="small"
                      sx={{ height: 20, fontSize: '0.65rem', bgcolor: 'rgba(255,255,255,0.1)', color: 'white' }}
                    />
                  </Tooltip>
                )}
                {file.tags.place && (
                  <Chip
                    icon={<LocationOnIcon sx={{ fontSize: '12px !important', color: 'white !important' }} />}
                    label={file.tags.place} size="small"
                    sx={{ height: 20, fontSize: '0.65rem', bgcolor: 'rgba(255,255,255,0.1)', color: 'white' }}
                  />
                )}
              </Box>

              {/* Zoom — photos only */}
              {file.type === 'image' && (
                <>
                  {view.zoom > MIN_ZOOM && (
                    <Typography variant="caption" color="grey.400" sx={{ minWidth: 44, textAlign: 'right' }}>
                      {Math.round(view.zoom * 100)}%
                    </Typography>
                  )}
                  <Tooltip title="Зменшити (−)">
                    <span>
                      <IconButton size="small" onClick={() => zoomBy(1 / ZOOM_STEP)}
                        disabled={view.zoom <= MIN_ZOOM} sx={{ color: 'white' }}>
                        <ZoomOutIcon fontSize="small" />
                      </IconButton>
                    </span>
                  </Tooltip>
                  <Tooltip title="Збільшити (+)">
                    <span>
                      <IconButton size="small" onClick={() => zoomBy(ZOOM_STEP)}
                        disabled={view.zoom >= MAX_ZOOM} sx={{ color: 'white' }}>
                        <ZoomInIcon fontSize="small" />
                      </IconButton>
                    </span>
                  </Tooltip>
                  {/* Room is short on a phone, and zooming out or a double tap gets there too */}
                  {!phone && (
                    <Tooltip title="Вмістити у вікно (0)">
                      <span>
                        <IconButton size="small" onClick={resetZoom}
                          disabled={view.zoom <= MIN_ZOOM} sx={{ color: 'white' }}>
                          <ZoomOutMapIcon fontSize="small" />
                        </IconButton>
                      </span>
                    </Tooltip>
                  )}
                </>
              )}

              {onRotate && canTurn(file) && (
                <>
                  {/* One is enough on a phone, where room is short: three taps go the other way */}
                  {!phone && (
                    <Tooltip title="Повернути ліворуч (Shift+R)">
                      <IconButton size="small" onClick={() => onRotate(file, 270)} sx={{ color: 'white' }}>
                        <RotateLeftIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                  <Tooltip title="Повернути праворуч (R)">
                    <IconButton size="small" onClick={() => onRotate(file, 90)} sx={{ color: 'white' }}>
                      <RotateRightIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </>
              )}

              {/* External player — the built-in one cannot decode every codec */}
              {file.type === 'video' && isElectron && canOpenFile && (
                <Tooltip title="Відкрити у зовнішньому програвачі">
                  <IconButton size="small" onClick={() => openFile?.(file.filePath)}
                    sx={{ color: 'white' }}>
                    <OpenInNewIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}

              {/* Show in folder on disk — only the desktop app can reach the PC's explorer */}
              {isElectron && canReveal && (
                <Tooltip title="Показати у провіднику (диск)">
                  <IconButton size="small" onClick={() => revealInExplorer?.(file.filePath)}
                    sx={{ color: 'white' }}>
                    <FolderOpenIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}

              {/* The photo among its neighbours, in its own folder */}
              {onShowInApp && (
                <Tooltip title="Показати в галереї">
                  <IconButton size="small" onClick={() => { onShowInApp(file); onClose() }}
                    sx={{ color: 'white' }}>
                    <PhotoLibraryIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}

              {onToggleFavorite && (
                <FavoriteButton on={!!file.tags.favorite} onToggle={() => onToggleFavorite(file)} color="white" />
              )}

              {onRename && (
                <Tooltip title="Перейменувати файл">
                  <IconButton size="small" onClick={() => onRename(file)} sx={{ color: 'white' }}>
                    <DriveFileRenameOutlineIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}

              {onMove && (
                <Tooltip title="Перемістити в іншу папку">
                  <IconButton size="small" onClick={() => onMove(file)} sx={{ color: 'white' }}>
                    <DriveFileMoveIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}

              {onDelete && (
                <Tooltip title="Видалити з диска (Delete)">
                  <IconButton size="small" onClick={() => onDelete(file)} sx={{ color: 'white' }}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}

              {/* Details and tags: a sidebar here, or the tags panel outside the viewer */}
              {renderInfo ? (
                <Tooltip title={showInfo ? 'Сховати відомості (I)' : 'Відомості й теги (I)'}>
                  <IconButton size="small" onClick={() => setInfoOpen(!infoOpen)}
                    aria-pressed={showInfo}
                    sx={{ color: showInfo ? 'primary.light' : 'white' }}>
                    <InfoOutlinedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              ) : onOpenTags && (
                <Tooltip title="Редагувати теги">
                  <IconButton size="small" onClick={() => onOpenTags(file)} sx={{ color: 'white' }}>
                    <InfoOutlinedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}

              <IconButton size="small" onClick={onClose} sx={{ color: 'white' }}>
                <CloseIcon />
              </IconButton>
            </Box>

            <Snackbar
              open={!!copyNote}
              autoHideDuration={2000}
              onClose={() => setCopyNote(null)}
              message={copyNote}
              anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
            />

            {/* Media */}
            <Box ref={mediaRef} sx={{
              flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
              width: '100%', pt: 6, pb: 2
            }}>
              {file.type === 'image' ? (
                // Full resolution here — no maxSize — since this is the actual viewer.
                <Box
                  ref={stageRef}
                  onDoubleClick={() => (view.zoom > MIN_ZOOM ? resetZoom() : zoomBy(DOUBLE_CLICK_ZOOM))}
                  onPointerDown={e => {
                    if (view.zoom <= MIN_ZOOM) {
                      // Nothing to pan, so a finger dragged sideways steps through the photos.
                      if (e.pointerType === 'touch') swipeStart.current = { x: e.clientX, y: e.clientY }
                      return
                    }
                    // Capture keeps the drag alive past the edge of the stage, but a
                    // refusal must not cost us the pan itself.
                    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
                    panStart.current = { x: e.clientX, y: e.clientY, ox: view.x, oy: view.y }
                    setPanning(true)
                  }}
                  onPointerMove={e => {
                    const start = panStart.current
                    if (!start) return
                    setView(v => ({
                      ...v,
                      ...clampOffset(
                        start.ox + (e.clientX - start.x),
                        start.oy + (e.clientY - start.y),
                        v.zoom
                      )
                    }))
                  }}
                  onPointerUp={e => {
                    const swipe = swipeStart.current
                    swipeStart.current = null
                    if (swipe) {
                      const dx = e.clientX - swipe.x
                      if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > 2 * Math.abs(e.clientY - swipe.y)) {
                        if (dx < 0) goNext()
                        else goPrev()
                      }
                    }
                    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
                    panStart.current = null
                    setPanning(false)
                  }}
                  sx={{
                    width: '90%', height: '85vh', [VISIBLE_HEIGHT]: { height: '85dvh' },
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    overflow: 'hidden', touchAction: 'none', position: 'relative',
                    cursor: view.zoom > MIN_ZOOM ? (panning ? 'grabbing' : 'grab') : 'zoom-in'
                  }}
                >
                  {/* The grid has already loaded this preview, so it appears at once
                      and covers the wait for the original. */}
                  {loadedPath !== file.filePath && (
                    <Box
                      component="img"
                      crossOrigin="anonymous"
                      src={mediaApi.getThumbnailUrl(file.filePath, THUMB_SIZE, null, file.modified)}
                      alt=""
                      sx={{
                        position: 'absolute', inset: 0, width: '100%', height: '100%',
                        objectFit: 'contain', pointerEvents: 'none', userSelect: 'none'
                      }}
                    />
                  )}
                  <Thumbnail
                    src={viewerSrc(file, fullRes)}
                    alt={file.fileName}
                    objectFit="contain"
                    iconSize={64}
                    loading="eager"
                    onLoad={() => setLoadedPath(file.filePath)}
                    sx={{
                      width: 'auto', height: 'auto',
                      maxWidth: '100%', maxHeight: '100%',
                      bgcolor: 'transparent', borderRadius: 1, userSelect: 'none',
                      // The stage handles every pointer gesture, so the image must not
                      // start a native drag of its own.
                      pointerEvents: 'none',
                      transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
                      transformOrigin: 'center center',
                      transition: panning ? 'none' : 'transform 0.12s ease-out',
                      willChange: 'transform'
                    }}
                  />
                </Box>
              ) : videoError ? (
                // Chromium only decodes a handful of codecs; the rest have to be
                // handed to whatever the system uses for video.
                <Box sx={{
                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2,
                  p: 4, maxWidth: 480, textAlign: 'center'
                }}>
                  <VideocamOffOutlinedIcon sx={{ fontSize: 56, color: 'grey.600' }} />
                  <Typography variant="body1" color="grey.300">
                    Вбудований програвач не підтримує цей формат
                  </Typography>
                  <Typography variant="caption" color="grey.500">
                    {file.fileName}
                  </Typography>
                  {isElectron && canOpenFile && (
                    <Button
                      variant="contained"
                      startIcon={<OpenInNewIcon />}
                      onClick={() => openFile?.(file.filePath)}
                    >
                      Відкрити у зовнішньому програвачі
                    </Button>
                  )}
                </Box>
              ) : (
                <Box
                  component="video"
                  src={mediaApi.getStreamUrl(file.filePath)}
                  controls autoPlay
                  onError={() => setVideoError(true)}
                  sx={{ maxWidth: '90%', maxHeight: '85vh', [VISIBLE_HEIGHT]: { maxHeight: '85dvh' }, outline: 'none' }}
                />
              )}
            </Box>

            {/* Prev / Next */}
            {currentIndex > 0 && (
              <IconButton className="mt-step" onClick={goPrev} sx={{
                position: 'absolute', left: phone ? 4 : 16, top: '50%', transform: 'translateY(-50%)',
                bgcolor: 'rgba(0,0,0,0.5)', color: 'white',
                '&:hover': { bgcolor: 'rgba(0,0,0,0.85)' }
              }}>
                <GlassLens />
                <ChevronLeftIcon sx={{ fontSize: 36 }} />
              </IconButton>
            )}
            {currentIndex < files.length - 1 && (
              <IconButton className="mt-step" onClick={goNext} sx={{
                position: 'absolute', right: phone ? 4 : 16, top: '50%', transform: 'translateY(-50%)',
                bgcolor: 'rgba(0,0,0,0.5)', color: 'white',
                '&:hover': { bgcolor: 'rgba(0,0,0,0.85)' }
              }}>
                <GlassLens />
                <ChevronRightIcon sx={{ fontSize: 36 }} />
              </IconButton>
            )}

            {/* Filmstrip */}
            {files.length > 1 && (
              <Box sx={{ pb: 1, maxWidth: '100%' }}>
                {contextLabel && (
                  <Typography variant="caption" color="grey.500"
                    sx={{ display: 'block', textAlign: 'center', mb: 0.5 }}>
                    {contextLabel}
                  </Typography>
                )}
                <Box sx={{
                  display: 'flex', gap: 0.5, overflowX: 'auto', px: 2,
                  maxWidth: '100%', scrollbarWidth: 'none'
                }}>
                  {files.slice(Math.max(0, currentIndex - filmstripReach), currentIndex + filmstripReach + 1).map(f => (
                    <Box
                      key={f.filePath}
                      onClick={() => onNavigate(f)}
                      sx={{
                        flexShrink: 0, width: 56, height: 40, position: 'relative',
                        borderRadius: 0.5, overflow: 'hidden', cursor: 'pointer',
                        opacity: f.filePath === file.filePath ? 1 : 0.45,
                        outline: f.filePath === file.filePath ? '2px solid #2196f3' : 'none',
                        '&:hover': { opacity: 0.9 }, transition: 'opacity 0.15s'
                      }}
                    >
                      <Thumbnail src={mediaApi.getThumbnailUrl(f.filePath, THUMB_SIZE_SMALL, null, f.modified)}
                        alt={f.fileName} type={f.type} iconSize={18} />
                      {f.type === 'video' && (
                        <Box sx={{
                          position: 'absolute', inset: 0, pointerEvents: 'none',
                          display: 'flex', alignItems: 'center', justifyContent: 'center'
                        }}>
                          <PlayArrowIcon sx={{
                            fontSize: 20, color: 'rgba(255,255,255,0.95)',
                            filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.8))'
                          }} />
                        </Box>
                      )}
                    </Box>
                  ))}
                </Box>
              </Box>
            )}
          </Box>

          {/* Info sidebar. Inside the shell, so a fullscreen photo shows it too. A phone
              has no room beside the picture, so there it covers it until closed. */}
          {renderInfo && showInfo && (
            <Box sx={phone
              ? { position: 'absolute', inset: 0, zIndex: 20, display: 'flex' }
              : { display: 'flex', flexShrink: 0 }}>
              {renderInfo(file, hideInfo)}
            </Box>
          )}
        </Box>
      </Fade>
    </Backdrop>
  )
}
