import React, { useEffect, useRef, useState } from 'react'
import {
  Box, Button, Typography, IconButton, Tooltip, Popover, CircularProgress,
  Dialog, DialogTitle, DialogContent, DialogActions
} from '@mui/material'
import AddIcon from '@mui/icons-material/Add'
import CloseIcon from '@mui/icons-material/Close'
import ZoomInIcon from '@mui/icons-material/ZoomIn'
import { facesApi, FileFace, MediaFile } from '../api/client'
import { FaceAvatar } from './FaceAvatar'
import { TagField } from './TagFields'
import { usePhoneLayout } from '../hooks/usePhoneLayout'

const AVATAR_SIZE = 48
/** What a close-up asks the server for, doubled for sharp screens: the largest crop it cuts. */
const CLOSE_UP_SIZE = 256

/** The least width of a close-up: the fewer the faces, the bigger each one. */
function closeUpWidth(count: number, phone: boolean): number {
  if (phone) return count === 1 ? 280 : 140
  if (count === 1) return 420
  return count <= 6 ? 240 : 180
}

interface Props {
  roots: string[]
  file: MediaFile
  /** The people currently in the editor, which may be ahead of what was saved. */
  people: string[]
  /** Everyone tagged anywhere, for naming an unknown face. */
  allPeople: string[]
  /** Adds a person to the file's tags; the editor saves it like any other chip. */
  onAddPerson: (person: string) => void
}

/**
 * The faces found in one photo: who each one is when known, who it might be when
 * the model has a guess, and a way to name the rest — which also teaches the model.
 * A button shows all of them large, with the same answers.
 */
export function PhotoFaces({ roots, file, people, allPeople, onAddPerson }: Props) {
  const [faces, setFaces] = useState<FileFace[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [naming, setNaming] = useState<{ face: FileFace; anchor: HTMLElement } | null>(null)
  const [closeUp, setCloseUp] = useState(false)
  const phone = usePhoneLayout()
  // Tags changing can settle or reopen faces, so they are part of what is asked for.
  // So is the modified time: turning the photo moves the faces on it.
  const peopleKey = people.join('\n')
  // Who was just named here. The faces are asked for again as soon as the tag is in the
  // editor, before it is saved, and the server does not name anyone it finds no tag of.
  const named = useRef(new Map<number, string>())

  useEffect(() => { setFaces(null); setCloseUp(false) }, [file.filePath])

  useEffect(() => {
    if (!roots.length) return
    let cancelled = false
    setLoading(true)
    facesApi.file(roots, file.filePath)
      .then(r => {
        if (cancelled) return
        const tagged = new Set(people.map(p => p.toLowerCase()))
        setFaces(r.data.faces.map(face => {
          const person = named.current.get(face.faceId)
          return person && tagged.has(person.toLowerCase()) ? { ...face, person, suggestion: undefined } : face
        }))
      })
      .catch(() => { if (!cancelled) setFaces([]) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roots, file.filePath, file.modified, peopleKey])

  const update = (faceId: number, patch: Partial<FileFace>) =>
    setFaces(prev => prev?.map(f => (f.faceId === faceId ? { ...f, ...patch } : f)) ?? prev)

  const assign = async (face: FileFace, raw: string) => {
    const person = raw.trim()
    if (!person) return
    setNaming(null)
    named.current.set(face.faceId, person)
    update(face.faceId, { person, suggestion: undefined })
    try {
      // The label goes to the face store only; the tag itself is written by the editor.
      await facesApi.accept([{ faceId: face.faceId, filePath: file.filePath, person }], false)
    } catch { /* the tag below still lands; the model just learns it from the tags instead */ }
    if (!people.some(p => p.toLowerCase() === person.toLowerCase())) onAddPerson(person)
  }

  const reject = (face: FileFace) => {
    if (!face.suggestion) return
    update(face.faceId, { suggestion: undefined })
    facesApi.reject([{ faceId: face.faceId, filePath: file.filePath, person: face.suggestion }]).catch(() => {})
  }

  if (faces === null) {
    return loading ? (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <CircularProgress size={12} />
        <Typography variant="caption" color="text.secondary">Пошук облич…</Typography>
      </Box>
    ) : null
  }
  if (faces.length === 0) return null

  const title = file.type === 'video' ? 'Обличчя у відео' : 'Обличчя на фото'

  /** Who the face is, or who it may be with the answers to that. */
  const who = (face: FileFace, large: boolean) => {
    const variant = large ? 'body2' : 'caption'
    if (face.person) {
      return <Typography variant={variant} noWrap display="block" title={face.person}>{face.person}</Typography>
    }
    if (!face.suggestion) {
      return <Typography variant={variant} color="text.disabled" display="block">Хто це?</Typography>
    }
    return (
      <>
        <Typography variant={variant} noWrap display="block" color="warning.main"
          title={`${face.suggestion}? Схожість ${Math.round(face.score * 100)}%`}>
          {face.suggestion}?
        </Typography>
        <Box sx={{ display: 'flex', justifyContent: 'center', gap: large ? 1 : 0.25 }}>
          <Tooltip title={`Додати ${face.suggestion}`}>
            <IconButton size="small" sx={{ p: large ? 0.5 : 0.25 }} onClick={() => assign(face, face.suggestion!)}>
              <AddIcon sx={{ fontSize: large ? 22 : 16, color: 'success.main' }} />
            </IconButton>
          </Tooltip>
          <Tooltip title="Ні, це не вона/він">
            <IconButton size="small" sx={{ p: large ? 0.5 : 0.25 }} onClick={() => reject(face)}>
              <CloseIcon sx={{ fontSize: large ? 22 : 16 }} />
            </IconButton>
          </Tooltip>
        </Box>
      </>
    )
  }

  const picture = (face: FileFace, large: boolean) => (
    <Tooltip title={face.person ? 'Змінити' : 'Вказати, хто це'}>
      <Box
        onClick={e => setNaming({ face, anchor: e.currentTarget })}
        sx={{ display: large ? 'block' : 'inline-block', cursor: 'pointer' }}
      >
        <FaceAvatar filePath={file.filePath} box={face} size={large ? CLOSE_UP_SIZE : AVATAR_SIZE}
          variant={large ? 'rounded' : 'circular'}
          sx={{
            border: '2px solid',
            borderStyle: face.suggestion ? 'dashed' : 'solid',
            borderColor: face.person ? 'primary.main' : face.suggestion ? 'warning.main' : 'divider',
            ...(large && { width: '100%', height: 'auto', aspectRatio: '1' })
          }} />
      </Box>
    </Tooltip>
  )

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography variant="caption" color="text.secondary">{title}</Typography>
        <Tooltip title="Переглянути всі обличчя поближче">
          <Button size="small" startIcon={<ZoomInIcon />} onClick={() => setCloseUp(true)}
            sx={{ py: 0, textTransform: 'none' }}>
            Поближче
          </Button>
        </Tooltip>
      </Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 0.5 }}>
        {faces.map(face => (
          <Box key={face.faceId} sx={{ width: 68, textAlign: 'center' }}>
            {picture(face, false)}
            {who(face, false)}
          </Box>
        ))}
      </Box>

      <Dialog open={closeUp} onClose={() => setCloseUp(false)}
        maxWidth={faces.length === 1 ? 'xs' : 'md'} fullWidth fullScreen={phone}>
        <DialogTitle sx={{ pb: 1 }}>
          {title} ({faces.length})
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
            {file.fileName}
          </Typography>
        </DialogTitle>
        <DialogContent>
          <Box sx={{
            display: 'grid', gap: 2,
            gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${closeUpWidth(faces.length, phone)}px), 1fr))`
          }}>
            {faces.map(face => (
              <Box key={face.faceId} sx={{ minWidth: 0, textAlign: 'center' }}>
                {picture(face, true)}
                <Box sx={{ mt: 0.5 }}>{who(face, true)}</Box>
              </Box>
            ))}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCloseUp(false)}>Закрити</Button>
        </DialogActions>
      </Dialog>

      <Popover
        open={!!naming}
        anchorEl={naming?.anchor}
        onClose={() => setNaming(null)}
        // The field opens its list on focus, before the popover has been put in its place,
        // and the list stays where it was opened until the window says to look again.
        TransitionProps={{ onEntered: () => { window.dispatchEvent(new Event('resize')) } }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        transformOrigin={{ vertical: 'top', horizontal: 'center' }}
      >
        {naming && (
          <Box sx={{ p: 1.5, width: 260 }}>
            <TagField kind="people" label="Хто це?" placeholder="Ім'я"
              autoFocus
              openOnFocus
              options={allPeople}
              defaultValue={naming.face.person ?? naming.face.suggestion ?? null}
              onChange={(_, value) => { if (typeof value === 'string') assign(naming.face, value) }}
            />
          </Box>
        )}
      </Popover>
    </Box>
  )
}
