import { useEffect, useState } from 'react'
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, TextField, Typography, Box
} from '@mui/material'
import axios from 'axios'
import { apiIsLocal, mediaApi, RenameResponse, SortByDateResponse } from '../api/client'
import { remoteHides } from '../remoteUi'
import { useElectron } from '../hooks/useElectron'
import { describeApiError } from '../utils/apiErrors'

export interface MoveTarget {
  path: string
  name: string
  kind: 'file' | 'folder'
  /** Several files, all going to the same folder. Absent for a single file or a folder. */
  files?: { path: string; name: string }[]
}

export interface MovedFile {
  oldPath: string
  result: RenameResponse
}

interface Props {
  target: MoveTarget | null
  onCancel: () => void
  onMoved: (oldPath: string, result: RenameResponse) => void
  /** A batch finished, or stopped after some files had already moved. */
  onMovedMany?: (moved: MovedFile[], done: boolean) => void
}

/** Picks a folder and moves the file or folder there. A folder name that already exists can be merged. */
export function MoveDialog({ target, onCancel, onMoved, onMovedMany }: Props) {
  const { selectFolder, isElectron } = useElectron()
  const [destination, setDestination] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [askMerge, setAskMerge] = useState(false)
  // Files still waiting. A clash half-way drops the ones that already moved, so a retry does not look for them.
  const [batch, setBatch] = useState<{ path: string; name: string }[] | null>(null)

  useEffect(() => {
    setDestination('')
    setError('')
    setBusy(false)
    setAskMerge(false)
    setBatch(target?.files ?? null)
  }, [target])

  const browse = async () => {
    const path = await selectFolder()
    if (path) setDestination(path)
  }

  const moveError = (e: unknown, name: string) => {
    const data = axios.isAxiosError(e) ? e.response?.data as { code?: string; name?: string } : null
    if (data?.code === 'exists') return `«${data.name ?? name}» уже є в цій папці.`
    if (axios.isAxiosError(e) && e.response?.status === 404) return 'Папку призначення не знайдено'
    return describeApiError(e, 'Не вдалося перемістити')
  }

  const submit = async (merge: boolean) => {
    if (!target) return
    const dest = destination.trim()
    if (!dest) return
    setBusy(true)
    setError('')
    try {
      if (batch?.length) {
        const moved: MovedFile[] = []
        for (const file of batch) {
          try {
            const res = await mediaApi.move(file.path, dest, false)
            moved.push({ oldPath: file.path, result: res.data })
          } catch (e) {
            // Earlier files have already left, so the grid has to catch up even though the rest stayed.
            if (moved.length) {
              setBatch(batch.slice(moved.length))
              onMovedMany?.(moved, false)
            }
            const why = moveError(e, file.name)
            setError(moved.length ? `${why} Переміщено: ${moved.length}. Решта лишилася.` : `${why} Нічого не переміщено.`)
            return
          }
        }
        onMovedMany?.(moved, true)
        return
      }
      const res = await mediaApi.move(target.path, dest, merge)
      onMoved(target.path, res.data)
    } catch (e) {
      const data = axios.isAxiosError(e) ? e.response?.data as { code?: string; name?: string } : null
      if (data?.code === 'merge') { setAskMerge(true); return }
      if (data?.code === 'exists') {
        setAskMerge(false)
        setError(`«${data.name ?? target.name}» уже є в цій папці. Нічого не переміщено.`)
        return
      }
      setError(moveError(e, target.name))
    } finally {
      setBusy(false)
    }
  }

  const batchCount = batch?.length ?? 0
  return (
    <Dialog open={!!target} onClose={busy ? undefined : onCancel} maxWidth="xs" fullWidth>
      <DialogTitle>{batchCount ? `Перемістити ${batchCount} файлів` : `Перемістити «${target?.name}»`}</DialogTitle>
      <DialogContent>
        {askMerge ? (
          <Typography variant="body2" sx={{ mt: 1 }}>
            У вибраній папці вже є «{target?.name}». Об'єднати вміст?
            Якщо всередині є файли з однаковими назвами, об'єднання не почнеться.
          </Typography>
        ) : (
          <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
            <TextField
              autoFocus fullWidth size="small" label="Папка призначення"
              value={destination} onChange={e => setDestination(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void submit(false) } }}
            />
            {isElectron && !remoteHides('move-pick-folder', apiIsLocal) && (
              <Button onClick={() => void browse()} disabled={busy} sx={{ flexShrink: 0 }}>Обрати</Button>
            )}
          </Box>
        )}
        {error && (
          <Typography variant="body2" color="error" sx={{ mt: 1 }}>{error}</Typography>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={busy}>Скасувати</Button>
        {askMerge ? (
          <Button variant="contained" disabled={busy} onClick={() => void submit(true)}>Об'єднати</Button>
        ) : (
          <Button variant="contained" disabled={busy || !destination.trim()} onClick={() => void submit(false)}>
            Перемістити
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}

/** Sorts every photo and video under a folder into year/month, or 0000 when no date is found. */
export function SortFolderDialog({ folder, onCancel, onSorted }: {
  folder: { path: string; name: string } | null
  onCancel: () => void
  onSorted: (result: SortByDateResponse) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<SortByDateResponse | null>(null)

  useEffect(() => {
    setBusy(false)
    setError('')
    setResult(null)
  }, [folder])

  const run = async () => {
    if (!folder) return
    setBusy(true)
    setError('')
    try {
      const res = await mediaApi.sortByDate(folder.path)
      setResult(res.data)
    } catch (e) {
      setError(describeApiError(e, 'Не вдалося розкласти фото'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={!!folder} onClose={busy ? undefined : () => (result ? onSorted(result) : onCancel())} maxWidth="xs" fullWidth>
      <DialogTitle>Розкласти «{folder?.name}» за датою</DialogTitle>
      <DialogContent>
        {result ? (
          <Typography variant="body2" sx={{ mt: 1 }}>
            Переміщено {result.moved} у підпапки рік/місяць
            {result.undated > 0 ? ` (з них без дати в 0000: ${result.undated})` : ''}.
            Ще {result.skipped} не чіпав: у потрібній папці вже є файл з такою назвою,
            тож вони лишилися на старих місцях, часто в підпапках. Нічого не видалено.
          </Typography>
        ) : (
          <Typography variant="body2" sx={{ mt: 1 }}>
            Усі фото і відео в цій папці та її підпапках переїдуть у папки рік/місяць,
            наприклад 2019/10. Дата береться з метаданих, якщо їх немає — з назви на кшталт
            IMG_20191006_142317, інакше файл потрапляє в 0000.
          </Typography>
        )}
        {error && <Typography variant="body2" color="error" sx={{ mt: 1 }}>{error}</Typography>}
      </DialogContent>
      <DialogActions>
        {result ? (
          <Button variant="contained" onClick={() => onSorted(result)}>Закрити</Button>
        ) : (
          <>
            <Button onClick={onCancel} disabled={busy}>Скасувати</Button>
            <Button variant="contained" disabled={busy} onClick={() => void run()}>Розкласти</Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  )
}
