import React, { useState, useEffect, useCallback, useRef } from 'react'
import {
  Drawer, Box, Typography, TextField,
  IconButton, Divider, Button, Chip, Stack, Tooltip
} from '@mui/material'
import CloseIcon from '@mui/icons-material/Close'
import SaveIcon from '@mui/icons-material/Save'
import LocationOnIcon from '@mui/icons-material/LocationOn'
import OpenInNewIcon from '@mui/icons-material/OpenInNew'
import FolderOpenIcon from '@mui/icons-material/FolderOpen'
import MapIcon from '@mui/icons-material/Map'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import ContentPasteIcon from '@mui/icons-material/ContentPaste'
import DeleteIcon from '@mui/icons-material/DeleteOutline'
import DriveFileMoveIcon from '@mui/icons-material/DriveFileMove'
import RotateLeftIcon from '@mui/icons-material/RotateLeft'
import RotateRightIcon from '@mui/icons-material/RotateRight'
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined'
import EventIcon from '@mui/icons-material/Event'
import FavoriteIcon from '@mui/icons-material/Favorite'
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder'
import { MediaFile, FileTags, FileDate, Coordinates, BulkTagsRequest, apiIsLocal, mediaApi, THUMB_SIZE, THUMB_SIZE_SMALL } from '../api/client'
import { remoteHides } from '../remoteUi'
import { ChangeDatesDialog } from './ChangeDatesDialog'
import { CoordinatePicker } from './CoordinatePicker'
import { Thumbnail } from './Thumbnail'
import { PhotoFaces } from './PhotoFaces'
import { PlaceHint } from './PlaceHint'
import { PlaceGuess } from './PlaceGuess'
import { FavoriteButton, FAVORITE_COLOR } from './FavoriteButton'
import { TagField, TagTextField, TagsField } from './TagFields'
import { useElectron } from '../hooks/useElectron'
import { describeApiError } from '../utils/apiErrors'
import { dateRange, storedDate, toDateTimeLocal } from '../utils/dates'
import { fallbackDate } from '../utils/mediaOrder'
import { usePhoneLayout } from '../hooks/usePhoneLayout'
import { noteTagsUsed } from '../hooks/useTagOrder'
import { addedTags } from '../utils/tagOrder'
import { TurnDegrees, canTurn } from '../utils/rotate'
import { lacksCoordinates } from '../utils/placeSource'
import { GroupChange, TagWrite, groupsOn, mergeNames, regroup } from '../utils/tagWrites'
import { tagWrites } from '../utils/tagWriteQueue'

// Long enough that adding three tags in a row is one write, short enough that
// closing the panel straight after a click still lands.
const AUTOSAVE_DELAY_MS = 600
// Typed text is saved too, but only once the typing has paused: half a note is not worth a write.
const TEXT_AUTOSAVE_DELAY_MS = 1500
// How many thumbnails the bulk header shows before collapsing into a count.
const BULK_PREVIEW_COUNT = 5

export const PANEL_WIDTH = 340
/** Tallest preview in the panel: a portrait photo must leave room for the fields below it. */
const PREVIEW_MAX_HEIGHT = 'min(320px, 40vh)'

/**
 * The preview in its own proportions, never cropped. With the size known the room is there
 * before the picture is; without it (an older API, a file not measured yet) it follows the picture.
 */
function previewSx(file: MediaFile) {
  if (!file.width || !file.height)
    return { width: 'auto', height: 'auto', maxWidth: '100%', maxHeight: PREVIEW_MAX_HEIGHT }
  const ratio = file.width / file.height
  return { width: `min(100%, calc(${PREVIEW_MAX_HEIGHT} * ${ratio}))`, height: 'auto', aspectRatio: `${ratio}` }
}

interface Props {
  /** One file opens the full editor; several switch to adding tags in bulk. */
  selection: MediaFile[]
  /**
   * A column of the layout beside the content, as on a desktop screen or beside the
   * picture in the viewer, rather than a drawer that slides in over it. On a phone the
   * column takes the whole width. Nothing is drawn while it is docked but not open.
   */
  docked?: boolean
  /** Shown even with nothing selected; the drawer opens only for a selection. */
  open?: boolean
  onClose: () => void
  /**
   * Fired after a bulk add, with what was added, so the grid can apply the same change.
   * ruleGroups holds, by file, the groups the group rules added on top.
   */
  onSaved: (applied: BulkTagsRequest, ruleGroups?: Record<string, string[]>) => void
  /** Fired after a tag chip saved itself, so the grid can catch up without a rescan. */
  onAutoSaved?: (filePath: string, tags: FileTags) => void
  allTags: { people: string[]; groups: string[]; albums: string[]; places: string[] }
  /** The open library; face suggestions are learned from the tags across all of it. */
  roots: string[]
  /** Filled in on a photo that never had a photographer set; blank fills in nobody. */
  defaultPhotographer: string
  /** Asks to delete these files from disk; the confirmation is the app's. */
  onDelete: (files: MediaFile[]) => void
  /** Moves the whole selection into one folder. Only the bulk panel offers it. */
  onMove?: (files: MediaFile[]) => void
  /** Turns the photos of the selection on disk. Only the bulk panel offers it. */
  onRotate?: (files: MediaFile[], degrees: TurnDegrees) => void
  /** Opens the photo in the viewer. A touch screen cannot double-click a tile; it taps the preview here. */
  onView?: (file: MediaFile) => void
  /**
   * Marks the files as favorites, or takes the mark off, straight away rather than with
   * the other tags. Left out where the API does not keep the mark.
   */
  onFavorite?: (filePaths: string[], favorite: boolean) => void
  /**
   * Fired after a group was taken off the selection, or put back, so the grid can catch up.
   * Left out where the API cannot take one off.
   */
  onRegrouped?: (change: GroupChange) => void
  /**
   * Fired after the dates of the selection were changed, or put back, so the grid can catch up.
   * Left out where the API cannot change several at once.
   */
  onDated?: (dates: FileDate[]) => void
  /**
   * People copied from one photo, to paste onto the next ones. Kept by the app, so the
   * panel beside the gallery and the one in the viewer share them.
   */
  copiedPeople: string[]
  onCopyPeople: (people: string[]) => void
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

// Says where the date in the field comes from. With no date in EXIF and none set by hand,
// the field shows the date in the file's name, else when the file was last modified; that
// is never saved unless edited. Only the modified time is flagged: it is a guess.
function dateSourceNote(file: MediaFile, typed: string): { text: string; guessed: boolean } {
  if (file.exif?.dateTaken) return { text: `EXIF: ${new Date(file.exif.dateTaken).toLocaleString()}`, guessed: false }
  const fallback = fallbackDate(file)
  const fromName = fallback?.from === 'name'
  if (!typed)
    return { text: `Порожньо — буде взято ${fromName ? 'дату з назви файлу' : 'дату змінення файлу'}`, guessed: !fromName }
  if (!file.tags.dateTaken && fallback && typed === toDateTimeLocal(fallback.iso))
    return fromName
      ? { text: 'Дата з назви файлу — в EXIF дати зйомки немає', guessed: false }
      : { text: 'Дата змінення файлу — в EXIF дати зйомки немає', guessed: true }
  return { text: 'Вказано вручну — в EXIF дати зйомки немає', guessed: false }
}

// Reads back whatever is currently typed, so reopening the picker starts from the
// pin the user last placed rather than from the saved value.
function parseCoordinates(text: string): Coordinates | null {
  const parts = text.split(',').map(p => parseFloat(p.trim()))
  if (parts.length !== 2 || parts.some(isNaN)) return null
  const [lat, lng] = parts
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  return { lat, lng }
}

/**
 * The people field, with copy and paste beside it: the same few people tend to be
 * on a run of photos, and picking them one by one on each gets old fast.
 */
function PeopleField({ value, options, onChange, copied, onCopy }: {
  value: string[]
  options: string[]
  onChange: (people: string[]) => void
  copied: string[]
  /** Left out where there is nothing to copy from (a bulk selection). */
  onCopy?: () => void
}) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5 }}>
      <TagsField kind="people" label="Люди" placeholder="Додати людину..." sx={{ flex: 1, minWidth: 0 }}
        options={options} value={value} onChange={onChange} />
      {onCopy && (
        <Tooltip title="Копіювати людей">
          <span>
            <IconButton size="small" sx={{ mt: 0.5 }} disabled={!value.length} onClick={onCopy}>
              <ContentCopyIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
      )}
      <Tooltip title={copied.length ? `Вставити: ${copied.join(', ')}` : 'Спершу скопіюйте людей з іншого фото'}>
        <span>
          <IconButton size="small" sx={{ mt: 0.5 }} disabled={!copied.length}
            onClick={() => onChange(mergeNames(value, copied))}>
            <ContentPasteIcon fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
    </Box>
  )
}

/** Where the panel's content sits: a column of the layout, or a drawer over the content. */
function PanelFrame({ docked, open, phone, onClose, children }: {
  docked: boolean
  open: boolean
  phone: boolean
  onClose: () => void
  children: React.ReactNode
}) {
  const frame = {
    bgcolor: 'background.paper',
    borderLeft: '1px solid',
    borderColor: 'divider',
    display: 'flex',
    flexDirection: 'column'
  } as const
  if (docked) {
    if (!open) return null
    return (
      <Box className="mt-panel" sx={{ ...frame, width: phone ? '100%' : PANEL_WIDTH, flexShrink: 0, overflowY: 'auto' }}>
        {children}
      </Box>
    )
  }
  return (
    <Drawer anchor="right" open={open} onClose={onClose} variant="persistent" PaperProps={{ className: 'mt-panel' }}
      sx={{ '& .MuiDrawer-paper': { ...frame, width: phone ? '100%' : PANEL_WIDTH } }}>
      {children}
    </Drawer>
  )
}

export function TagsSidePanel({
  selection, docked = false, open = selection.length > 0, onClose, onSaved, onAutoSaved, allTags, roots,
  defaultPhotographer, onDelete, onMove, onRotate, onView, onFavorite, onRegrouped, onDated, copiedPeople, onCopyPeople
}: Props) {
  const file = selection.length === 1 ? selection[0] : null
  const bulk = selection.length > 1
  const { revealInExplorer, openFile } = useElectron()
  const canReveal = !remoteHides('reveal-in-explorer', apiIsLocal)
  const canOpenFile = !remoteHides('open-local-file', apiIsLocal)
  // A phone has no room beside the gallery, so the panel covers it until closed.
  const phone = usePhoneLayout()
  const [tags, setTags] = useState<FileTags>({
    people: [], place: '', groups: [], albums: [], notes: ''
  })
  // The same tags, ahead of the next render: an edit that arrives before it, as from a
  // face named a moment ago, has to build on the one before and not on what was drawn.
  const latestTags = useRef(tags)
  const editTags = useCallback((next: FileTags) => {
    latestTags.current = next
    setTags(next)
  }, [])
  // The place last written (or queued) for this file. It is the place field's
  // value: left to itself, the Autocomplete would carry the previous photo's pick
  // over, and choosing that same place here would then look like no change — shown
  // in the field, never saved.
  const [savedPlace, setSavedPlace] = useState('')
  const [coordStr, setCoordStr] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [dateTakenStr, setDateTakenStr] = useState('')
  const [saving, setSaving] = useState(false)
  const [autoSave, setAutoSave] = useState<SaveState>('idle')
  // Why the last save failed, when the server said.
  const [saveError, setSaveError] = useState('')
  // Groups the group rules put on this photo with the last save, to say why they appeared.
  const [ruleAdded, setRuleAdded] = useState<string[]>([])
  const [bulkPeople, setBulkPeople] = useState<string[]>([])
  const [bulkGroups, setBulkGroups] = useState<string[]>([])
  const [bulkAlbums, setBulkAlbums] = useState<string[]>([])
  const [bulkPlace, setBulkPlace] = useState('')
  const [bulkPhotographer, setBulkPhotographer] = useState('')
  const [bulkResult, setBulkResult] = useState<string | null>(null)
  // The group last taken off the selection and the files that had it, to put it back.
  const [ungrouped, setUngrouped] = useState<{ name: string; paths: string[] } | null>(null)
  const [datesOpen, setDatesOpen] = useState(false)
  // The dates the selection had before the last change, to put them back.
  const [undated, setUndated] = useState<FileDate[] | null>(null)
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout>>()
  // Holds a write that has been promised to the user but not yet sent.
  const pending = useRef<TagWrite | null>(null)
  const onAutoSavedRef = useRef(onAutoSaved)
  onAutoSavedRef.current = onAutoSaved
  // A write can land after the panel moved on to another photo.
  const shownPath = useRef(file?.filePath)
  shownPath.current = file?.filePath

  // Keyed on the path, not the object: App patches the selected file after an
  // autosave, and re-seeding then would discard whatever is being edited.
  useEffect(() => {
    if (file) {
      // Only shown until something on the photo is saved, which writes it along.
      // Coming back to a photo whose write is still on its way, the promised tags are the newer.
      const saved = tagWrites.promised(file.filePath) ?? file.tags
      editTags({ ...saved, photographer: saved.photographer ?? (defaultPhotographer || null) })
      setSavedPlace(saved.place)
      setCoordStr(saved.coordinates ? `${saved.coordinates.lat}, ${saved.coordinates.lng}` : '')
      setDateTakenStr(toDateTimeLocal(saved.dateTaken ?? fallbackDate(file)?.iso))
      setAutoSave('idle')
      setSaveError('')
      setRuleAdded([])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file?.filePath])

  // Turning the photo moves its modified time a little. A date shown from it moves along:
  // left as it was, it would look typed in and be saved as the date taken.
  const standIn = file && !file.tags.dateTaken ? toDateTimeLocal(fallbackDate(file)?.iso) : ''
  const lastStandIn = useRef({ path: file?.filePath, text: standIn })
  useEffect(() => {
    const before = lastStandIn.current
    lastStandIn.current = { path: file?.filePath, text: standIn }
    if (before.path === file?.filePath && before.text && standIn)
      setDateTakenStr(text => (text === before.text ? standIn : text))
  }, [file?.filePath, standIn])

  // Rules run over the library may change the groups of the photo shown here. The next edit
  // saves all the tags, so it has to start from the new groups.
  useEffect(() => tagWrites.onRegrouped(change => {
    const path = shownPath.current
    if (!path || !(change.added[path] || change.removed[path])) return
    editTags({ ...latestTags.current, groups: regroup(latestTags.current.groups, path, change) })
    setRuleAdded([])
  }), [editTags])

  // A different selection starts from empty fields, and drops any stale result note.
  useEffect(() => {
    setBulkPeople([]); setBulkGroups([]); setBulkAlbums([]); setBulkPlace(''); setBulkPhotographer('')
    setBulkResult(null)
    setUngrouped(null)
    setUndated(null)
    setDatesOpen(false)
  }, [selection.length, selection[0]?.filePath])

  /** Takes a group off the files that have it, or puts it back on those it was taken off. */
  const changeGroup = async (group: { name: string; paths: string[] }, on: boolean) => {
    const { name, paths } = group
    const byFile = Object.fromEntries(paths.map(path => [path, [name]]))
    const change: GroupChange = on ? { added: byFile, removed: {} } : { added: {}, removed: byFile }
    setSaving(true)
    setUngrouped(null)
    setUndated(null)
    try {
      await tagWrites.inOrder(async () => {
        if (on) await mediaApi.bulkAddTags({ filePaths: paths, people: [], groups: [name], albums: [] })
        else await mediaApi.removeGroups(paths, [name])
        tagWrites.regrouped(change)
      })
      setBulkResult(on ? `«${name}» повернено: ${paths.length} фото` : `«${name}» прибрано: ${paths.length} фото`)
      if (!on) setUngrouped(group)
      onRegrouped?.(change)
    } catch (e) {
      setBulkResult(describeApiError(e, on ? 'Не вдалося повернути компанію' : 'Не вдалося прибрати компанію'))
    } finally {
      setSaving(false)
    }
  }

  /** Writes the dates; `before` is what to offer to put back, left out when that is what this does. */
  const changeDates = async (dates: FileDate[], before?: FileDate[]) => {
    setDatesOpen(false)
    setSaving(true)
    setUngrouped(null)
    setUndated(null)
    try {
      await tagWrites.inOrder(() => mediaApi.setDates(dates))
      setBulkResult(before ? `Дату змінено: ${dates.length} файлів` : `Дату повернено: ${dates.length} файлів`)
      if (before) setUndated(before)
      onDated?.(dates)
    } catch (e) {
      setBulkResult(describeApiError(e, 'Не вдалося змінити дату'))
    } finally {
      setSaving(false)
    }
  }

  const handleBulkApply = async () => {
    if (!bulk) return
    setSaving(true)
    setUngrouped(null)
    setUndated(null)
    try {
      const request: BulkTagsRequest = {
        filePaths: selection.map(f => f.filePath),
        people: bulkPeople,
        groups: bulkGroups,
        albums: bulkAlbums,
        place: bulkPlace.trim() || undefined,
        photographer: bulkPhotographer.trim() || undefined
      }
      // After any single-file write still owed: that one replaces all the tags of its file.
      const res = await tagWrites.inOrder(() => mediaApi.bulkAddTags(request))
      const ruled = Object.keys(res.data.ruleGroups ?? {}).length
      setBulkResult(`Оновлено файлів: ${res.data.updated}` + (ruled ? ` · правила додали компанію на ${ruled}` : ''))
      setBulkPeople([]); setBulkGroups([]); setBulkAlbums([]); setBulkPlace(''); setBulkPhotographer('')
      onSaved(request, res.data.ruleGroups)
    } catch (e) {
      setBulkResult(describeApiError(e, 'Не вдалося застосувати теги'))
    } finally {
      setSaving(false)
    }
  }

  // Combines the chip state with the free-text fields into what actually gets written.
  const buildTags = useCallback((source: FileTags, coordText: string = coordStr, dateText: string = dateTakenStr): FileTags => {
    const finalTags = { ...source }
    if (coordText.trim()) {
      const parts = coordText.split(',').map(s => parseFloat(s.trim()))
      if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
        finalTags.coordinates = { lat: parts[0], lng: parts[1] }
      }
    } else {
      finalTags.coordinates = undefined
    }
    // The field shows the date to the minute, so a date nobody touched is sent back as it
    // was stored — with its seconds, and in the form it came in. One that was edited is
    // the wall-clock time typed, with no timezone: that is how a camera records it.
    // The date from the name or the modified time only stands in for a missing one: left
    // as shown, it is not saved, so it keeps following the file and the card keeps saying
    // where it is from.
    if (!dateText) finalTags.dateTaken = undefined
    else if (dateText === toDateTimeLocal(file?.tags.dateTaken)) finalTags.dateTaken = file?.tags.dateTaken
    else if (file && !file.tags.dateTaken && dateText === toDateTimeLocal(fallbackDate(file)?.iso)) finalTags.dateTaken = undefined
    else finalTags.dateTaken = `${dateText}:00`
    return finalTags
  }, [coordStr, dateTakenStr, file])

  const write = useCallback(async (owed: TagWrite) => {
    const { path } = owed
    const added = await tagWrites.send(owed)
    if (added.length && shownPath.current === path) {
      editTags({ ...latestTags.current, groups: mergeNames(latestTags.current.groups, added) })
      setRuleAdded(added)
    }
    onAutoSavedRef.current?.(path, added.length ? { ...owed.tags, groups: mergeNames(owed.tags.groups, added) } : owed.tags)
  }, [editTags])

  /** Sends a write and says how it went, unless the panel shows another photo or a newer write is owed. */
  const writeAndReport = useCallback(async (owed: TagWrite) => {
    const current = () => shownPath.current === owed.path && !tagWrites.promised(owed.path)
    try {
      await write(owed)
      if (current()) { setAutoSave('saved'); setSaveError('') }
    } catch (e) {
      if (current()) { setSaveError(describeApiError(e, '')); setAutoSave('error') }
    }
  }, [write])

  /** Sends a promised write immediately — used when the panel is about to go away. */
  const flushPending = useCallback(() => {
    clearTimeout(autoSaveTimer.current)
    const owed = pending.current
    if (!owed) return
    pending.current = null
    void writeAndReport(owed)
  }, [writeAndReport])

  // Switching files or closing the panel must not swallow a tag the user just added.
  useEffect(() => flushPending, [file?.filePath, flushPending])

  /** Promises a write and sends it once nothing else has been edited for <paramref name="delay"/> ms. */
  const queueWrite = (path: string, payload: FileTags, delay: number) => {
    pending.current = tagWrites.promise(path, payload, pending.current)
    setAutoSave('saving')
    setSaveError('')
    setRuleAdded([])

    clearTimeout(autoSaveTimer.current)
    autoSaveTimer.current = setTimeout(() => {
      const owed = pending.current
      if (!owed) return
      pending.current = null
      void writeAndReport(owed)
    }, delay)
  }

  /**
   * A finished tag edit — a chip added or removed, a place picked from the list —
   * saves itself shortly after.
   */
  const applyTagChange = (patch: Partial<FileTags>, coordText?: string) => {
    if (!file) return
    const next = { ...latestTags.current, ...patch }
    noteTagsUsed(addedTags({ ...latestTags.current, place: savedPlace }, next))
    editTags(next)
    setSavedPlace(next.place)
    queueWrite(file.filePath, buildTags(next, coordText), AUTOSAVE_DELAY_MS)
  }

  /**
   * Typed text — a note, the date, the coordinates — is saved too, after a pause. The
   * place field is left as last saved: its text is only a pick in progress.
   */
  const applyTextChange = (patch: Partial<FileTags>, coordText?: string, dateText?: string) => {
    if (!file) return
    const next = { ...latestTags.current, ...patch }
    editTags(next)
    queueWrite(file.filePath, buildTags({ ...next, place: savedPlace }, coordText, dateText), TEXT_AUTOSAVE_DELAY_MS)
  }

  /** Naming a face takes a moment, and the panel may be on another photo by the time it is done. */
  const addNamedPerson = async (path: string, person: string) => {
    if (shownPath.current === path) {
      applyTagChange({ people: mergeNames(latestTags.current.people, [person]) })
      return
    }
    const request: BulkTagsRequest = { filePaths: [path], people: [person], groups: [], albums: [] }
    try {
      const res = await tagWrites.inOrder(() => mediaApi.bulkAddTags(request))
      onSaved(request, res.data.ruleGroups)
    } catch { /* the photo is no longer on screen to say so on; its face keeps the name */ }
  }

  const handleSave = async () => {
    if (!file) return
    setSaving(true)
    // The button covers everything, so any chip write still owed is redundant.
    clearTimeout(autoSaveTimer.current)
    const owed = tagWrites.promise(file.filePath, buildTags(tags), pending.current)
    pending.current = null
    // A place only typed so far is applied by this button.
    noteTagsUsed(addedTags({ ...tags, place: savedPlace }, tags))
    setSavedPlace(tags.place)
    setRuleAdded([])
    // write() reports the new tags upward, which patches the grid in place. Asking
    // for a folder reload here instead would blank the view and drop the selection,
    // which looks like the whole page reloading.
    await writeAndReport(owed)
    setSaving(false)
  }

  const dateNote = file ? dateSourceNote(file, dateTakenStr) : null

  return (
    <>
    <PanelFrame docked={docked} open={open} phone={phone} onClose={onClose}>
      {!file && !bulk && (
        <Box sx={{
          flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          gap: 1, p: 3, textAlign: 'center'
        }}>
          <InfoOutlinedIcon sx={{ fontSize: 40, color: 'text.disabled' }} />
          <Typography variant="body2" color="text.secondary">
            Виберіть фото чи відео, щоб побачити його дані й теги
          </Typography>
          <Typography variant="caption" color="text.disabled">
            Ctrl або Shift — кілька файлів, щоб додати теги всім одразу
          </Typography>
        </Box>
      )}

      {bulk && (
        <>
          <Box sx={{ p: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography variant="subtitle1" fontWeight={600} sx={{ flex: 1 }}>
              Вибрано {selection.length} файлів
            </Typography>
            <IconButton size="small" onClick={onClose}>
              <CloseIcon fontSize="small" />
            </IconButton>
          </Box>

          {/* A strip of what is selected, so it is obvious what will be tagged */}
          <Box sx={{ px: 2, pb: 1, display: 'flex', gap: 0.5, overflowX: 'auto' }}>
            {selection.slice(0, BULK_PREVIEW_COUNT).map(f => (
              <Box key={f.filePath} sx={{ flexShrink: 0, height: 42, borderRadius: 0.5, overflow: 'hidden' }}>
                <Thumbnail
                  src={mediaApi.getThumbnailUrl(f.filePath, THUMB_SIZE_SMALL, null, f.modified)}
                  alt={f.fileName}
                  type={f.type}
                  iconSize={16}
                  sx={{ width: 'auto', minWidth: 16 }}
                />
              </Box>
            ))}
            {selection.length > BULK_PREVIEW_COUNT && (
              <Box sx={{
                flexShrink: 0, width: 56, height: 42, borderRadius: 0.5,
                bgcolor: 'action.hover', display: 'flex', alignItems: 'center', justifyContent: 'center'
              }}>
                <Typography variant="caption" color="text.secondary">
                  +{selection.length - BULK_PREVIEW_COUNT}
                </Typography>
              </Box>
            )}
          </Box>

          <Divider />

          <Box sx={{ flex: 1, overflowY: 'auto', p: 2, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {onFavorite && (
              <BulkFavorites selection={selection} onFavorite={onFavorite} />
            )}
            {onDated && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <EventIcon fontSize="small" sx={{ color: 'text.disabled' }} />
                <Typography variant="body2" sx={{ flex: 1, minWidth: 120 }}>
                  Дата: {dateRange(selection)}
                </Typography>
                <Button size="small" variant="outlined" disabled={saving} onClick={() => setDatesOpen(true)}>
                  Змінити дату
                </Button>
              </Box>
            )}

            <Typography variant="caption" color="text.secondary">
              Теги <strong>додаються</strong> до наявних. Дата, координати та нотатки
              кожного файлу лишаються без змін.
            </Typography>

            <PeopleField value={bulkPeople} options={allTags.people} onChange={setBulkPeople}
              copied={copiedPeople} />

            <TagTextField kind="photographers" label="Фотограф" placeholder="Хто знімав"
              helperText="Заповніть, щоб перезаписати фотографа в усіх вибраних"
              options={allTags.people} text={bulkPhotographer} onText={setBulkPhotographer} />

            <TagsField kind="groups" label="Компанії" placeholder="Сім'я, Друзі..." chipColor="secondary"
              options={allTags.groups} value={bulkGroups} onChange={setBulkGroups} />
            {onRegrouped && (
              <BulkGroups selection={selection} disabled={saving} onRemove={group => { void changeGroup(group, false) }} />
            )}

            <TagsField kind="albums" label="Альбоми" placeholder="Літо 2023..." chipColor="info"
              options={allTags.albums} value={bulkAlbums} onChange={setBulkAlbums} />

            <TagTextField kind="places" label="Місце" placeholder="Київ, Хрещатик"
              helperText="Заповніть, щоб перезаписати місце в усіх вибраних"
              options={allTags.places} text={bulkPlace} onText={setBulkPlace} />
            {/* Fills in the field; the button below writes it, as with anything typed there. */}
            <PlaceGuess
              roots={roots}
              files={selection}
              wanted={!bulkPlace.trim() && selection.every(f => !f.tags.place.trim() && lacksCoordinates(f))}
              onPick={setBulkPlace}
            />
          </Box>

          <Divider />
          <Box sx={{ p: 2 }}>
            {bulkResult && (
              <Typography variant="caption" color="text.secondary"
                sx={{ display: 'block', mb: 1, textAlign: 'center' }}>
                {bulkResult}
                {ungrouped && (
                  <Button size="small" sx={{ ml: 1, py: 0, minWidth: 0, textTransform: 'none' }}
                    onClick={() => { void changeGroup(ungrouped, true) }}>
                    Повернути
                  </Button>
                )}
                {undated && (
                  <Button size="small" sx={{ ml: 1, py: 0, minWidth: 0, textTransform: 'none' }}
                    onClick={() => { void changeDates(undated) }}>
                    Повернути
                  </Button>
                )}
              </Typography>
            )}
            <Button
              fullWidth variant="contained"
              startIcon={<SaveIcon />}
              onClick={handleBulkApply}
              disabled={saving || (!bulkPeople.length && !bulkGroups.length && !bulkAlbums.length
                && !bulkPlace.trim() && !bulkPhotographer.trim())}
            >
              {saving ? 'Застосування...' : `Додати теги до ${selection.length} файлів`}
            </Button>
            {onRotate && selection.some(canTurn) && (
              <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                <Button fullWidth size="small" startIcon={<RotateLeftIcon />}
                  onClick={() => onRotate(selection, 270)} disabled={saving}>
                  Ліворуч
                </Button>
                <Button fullWidth size="small" startIcon={<RotateRightIcon />}
                  onClick={() => onRotate(selection, 90)} disabled={saving}>
                  Праворуч
                </Button>
              </Box>
            )}
            {onMove && (
              <Button fullWidth size="small" startIcon={<DriveFileMoveIcon />} sx={{ mt: 1 }}
                onClick={() => onMove(selection)} disabled={saving}>
                Перемістити {selection.length} файлів
              </Button>
            )}
            <Button fullWidth color="error" size="small" startIcon={<DeleteIcon />} sx={{ mt: 1 }}
              onClick={() => onDelete(selection)} disabled={saving}>
              Видалити {selection.length} файлів з диска
            </Button>
          </Box>
        </>
      )}

      {file && (
        <>
          {/* Header */}
          <Box sx={{ p: 2, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
            {/* Always the whole name: a long one takes lines of its own and the buttons move below. */}
            <Typography variant="subtitle1" fontWeight={600}
              sx={{ flex: '1 1 auto', maxWidth: '100%', overflowWrap: 'anywhere', lineHeight: 1.35 }}>
              {file.fileName}
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, ml: 'auto' }}>
              {/* The file as the app has it now, not this panel's copy: a heart clicked on
                  the tile or in the viewer shows here too. */}
              {onFavorite && (
                <FavoriteButton on={!!file.tags.favorite}
                  onToggle={() => onFavorite([file.filePath], !file.tags.favorite)} />
              )}
              {canReveal && (
                <Tooltip title="Показати у провіднику">
                  <IconButton size="small" onClick={() => revealInExplorer(file.filePath)}>
                    <FolderOpenIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
              {canOpenFile && (
                <Tooltip title="Відкрити файл">
                  <IconButton size="small" onClick={() => openFile(file.filePath)}>
                    <OpenInNewIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
              <Tooltip title="Видалити з диска (Delete)">
                <IconButton size="small" onClick={() => onDelete([file])}>
                  <DeleteIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <IconButton size="small" onClick={onClose}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </Box>
          </Box>

          {/* Thumbnail — videos show their extracted frame */}
          <Box sx={{ px: 2, pb: 1, display: 'flex', justifyContent: 'center' }} onClick={onView && (() => onView(file))}>
            <Thumbnail
              src={mediaApi.getThumbnailUrl(file.filePath, THUMB_SIZE, null, file.modified)}
              alt={file.fileName}
              type={file.type}
              iconSize={32}
              sx={{
                ...previewSx(file),
                borderRadius: 1,
                cursor: onView ? 'zoom-in' : undefined
              }}
            />
          </Box>

          {file.exif?.camera && (
            <Typography variant="caption" color="text.secondary" sx={{ px: 2, pb: 0.5 }}>
              📷 {file.exif.camera}
            </Typography>
          )}

          <Divider />

          {/* Fields */}
          <Box sx={{ flex: 1, overflowY: 'auto', p: 2, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <TextField
              label="Дата зйомки"
              type="datetime-local"
              size="small"
              value={dateTakenStr}
              onChange={e => { setDateTakenStr(e.target.value); applyTextChange({}, undefined, e.target.value) }}
              InputLabelProps={{ shrink: true }}
              helperText={dateNote?.text}
              FormHelperTextProps={{ sx: dateNote?.guessed ? { color: 'warning.main' } : undefined }}
            />

            <PeopleField value={tags.people} options={allTags.people}
              onChange={people => applyTagChange({ people })}
              copied={copiedPeople} onCopy={() => onCopyPeople(tags.people)} />

            <PhotoFaces
              roots={roots}
              file={file}
              people={tags.people}
              allPeople={allTags.people}
              onAddPerson={person => { void addNamedPerson(file.filePath, person) }}
            />

            {/* Its value is the file's own, so nothing picked on the photo before lingers.
                autoSelect saves what was typed when the field loses focus. */}
            <TagField kind="photographers" label="Фотограф" placeholder="Хто знімав"
              helperText={file.tags.photographer == null && tags.photographer
                ? 'За замовчуванням, збережеться разом з іншими тегами'
                : 'Був поруч, але не в кадрі'}
              autoSelect
              options={allTags.people}
              value={tags.photographer || null}
              onChange={(_, value) => applyTagChange({ photographer: typeof value === 'string' ? value.trim() : '' })}
            />

            <TagField kind="places" label="Місце" placeholder="Київ, Хрещатик"
              options={allTags.places}
              value={savedPlace || null}
              inputValue={tags.place}
              // Typing, picking and clearing all land here so the field never shows
              // anything but this text. Only onChange saves, and it stays quiet when
              // the pick is already the saved place — then this is what puts it back.
              onInputChange={(_, value) => editTags({ ...latestTags.current, place: value })}
              onChange={(_, value) => applyTagChange({ place: typeof value === 'string' ? value : '' })}
            />

            <PlaceHint
              roots={roots}
              coordinates={parseCoordinates(coordStr) ?? file.exif?.gpsCoordinates ?? null}
              place={tags.place}
              onPick={place => applyTagChange({ place })}
            />
            <PlaceGuess
              roots={roots}
              files={selection}
              wanted={!tags.place.trim() && !coordStr.trim() && lacksCoordinates(file)}
              onPick={place => applyTagChange({ place })}
            />

            <TagsField kind="groups" label="Компанії" placeholder="Сім'я, Друзі..." chipColor="secondary"
              options={allTags.groups} value={tags.groups} onChange={groups => applyTagChange({ groups })} />

            <TagsField kind="albums" label="Альбоми" placeholder="Літо 2023..." chipColor="info"
              options={allTags.albums} value={tags.albums} onChange={albums => applyTagChange({ albums })} />

            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
              <TextField
                label="Координати"
                size="small"
                sx={{ flex: 1 }}
                value={coordStr}
                onChange={e => { setCoordStr(e.target.value); applyTextChange({}, e.target.value) }}
                placeholder="50.4501, 30.5234"
                InputProps={{
                  startAdornment: <LocationOnIcon fontSize="small" sx={{ mr: 0.5, color: 'text.secondary' }} />
                }}
                helperText={
                  file.exif?.gpsCoordinates && !coordStr
                    ? `EXIF: ${file.exif.gpsCoordinates.lat.toFixed(4)}, ${file.exif.gpsCoordinates.lng.toFixed(4)}`
                    : 'lat, lng'
                }
              />
              <Tooltip title="Вибрати точку на мапі">
                <IconButton size="small" onClick={() => setPickerOpen(true)} sx={{ mt: 0.5 }}>
                  <MapIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Box>

            <TextField
              label="Нотатки"
              size="small"
              multiline rows={3}
              value={tags.notes}
              onChange={e => applyTextChange({ notes: e.target.value })}
            />
          </Box>

          <Divider />
          <Box sx={{ p: 2 }}>
            {autoSave !== 'idle' && (
              <Typography
                variant="caption"
                color={autoSave === 'error' ? 'error.main' : 'text.secondary'}
                sx={{ display: 'block', mb: 1, textAlign: 'center' }}
              >
                {autoSave === 'saving' && 'Збереження тегів…'}
                {autoSave === 'saved' && '✓ Теги збережено'}
                {autoSave === 'saved' && ruleAdded.length > 0 && ` · за правилом додано: ${ruleAdded.join(', ')}`}
                {autoSave === 'error' && (saveError || 'Не вдалося зберегти — натисніть «Зберегти теги»')}
              </Typography>
            )}
            <Button
              fullWidth variant="contained"
              startIcon={<SaveIcon />}
              onClick={handleSave}
              disabled={saving}
            >
              {saving ? 'Збереження...' : 'Зберегти теги'}
            </Button>
          </Box>
        </>
      )}
    </PanelFrame>

      {bulk && onDated && (
        <ChangeDatesDialog open={datesOpen} files={selection} onCancel={() => setDatesOpen(false)}
          onApply={dates => {
            const changed = new Set(dates.map(d => d.filePath))
            void changeDates(dates, selection.filter(f => changed.has(f.filePath))
              .map(f => ({ filePath: f.filePath, date: storedDate(f) })))
          }} />
      )}

      {file && (
        <CoordinatePicker
          open={pickerOpen}
          initial={parseCoordinates(coordStr) ?? file.tags.coordinates ?? file.exif?.gpsCoordinates ?? null}
          fileName={file.fileName}
          onClose={() => setPickerOpen(false)}
          onConfirm={point => {
            const text = `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`
            setCoordStr(text)
            applyTagChange({ coordinates: point }, text)
          }}
        />
      )}
    </>
  )
}

/**
 * Favorites for a whole selection. Applied at once, apart from the tags below: the
 * mark is either there or not, so there is nothing to collect first.
 */
function BulkFavorites({ selection, onFavorite }: {
  selection: MediaFile[]
  onFavorite: (filePaths: string[], favorite: boolean) => void
}) {
  const marked = selection.filter(f => f.tags.favorite).length
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
      <FavoriteIcon fontSize="small" sx={{ color: marked ? FAVORITE_COLOR : 'text.disabled' }} />
      <Typography variant="body2" sx={{ flex: 1, minWidth: 120 }}>
        Улюблені: {marked} з {selection.length}
      </Typography>
      <Button size="small" variant="outlined" startIcon={<FavoriteIcon />}
        disabled={marked === selection.length}
        onClick={() => onFavorite(selection.filter(f => !f.tags.favorite).map(f => f.filePath), true)}>
        Додати всі
      </Button>
      <Button size="small" color="inherit" startIcon={<FavoriteBorderIcon />}
        disabled={marked === 0}
        onClick={() => onFavorite(selection.filter(f => f.tags.favorite).map(f => f.filePath), false)}>
        Прибрати
      </Button>
    </Box>
  )
}

/** The groups already on the selection. Taking one off is applied at once, like the favorites. */
function BulkGroups({ selection, disabled, onRemove }: {
  selection: MediaFile[]
  disabled: boolean
  onRemove: (group: { name: string; paths: string[] }) => void
}) {
  const groups = groupsOn(selection)
  if (!groups.length) return null
  return (
    <Box sx={{ mt: -1 }}>
      <Typography variant="caption" color="text.secondary">
        Уже на вибраних — × прибирає компанію з фото
      </Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
        {groups.map(group => (
          <Chip key={group.name} size="small" color="secondary" variant="outlined" disabled={disabled}
            label={group.paths.length === selection.length ? group.name : `${group.name} · ${group.paths.length} з ${selection.length}`}
            onDelete={() => onRemove(group)}
            deleteIcon={<CloseIcon titleAccess={`Прибрати «${group.name}» з ${group.paths.length} фото`} />} />
        ))}
      </Box>
    </Box>
  )
}
