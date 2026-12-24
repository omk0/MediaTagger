import { useEffect, useRef, useState } from 'react'
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Typography, Box, Alert,
  Checkbox, FormControlLabel, LinearProgress
} from '@mui/material'
import axios from 'axios'
import { mediaApi } from '../api/client'
import { useStoredFlag } from '../hooks/useStoredFlag'
import { apiErrorCode, describeApiError } from '../utils/apiErrors'
import { NOTHING_UPLOADED, UploadTally, sizeLabel, tallied, uploadSummary } from '../utils/upload'

interface Props {
  /** Where the files go; null keeps the dialog closed. */
  folder: string | null
  /** Paths that were added, empty when nothing was. */
  onClose: (added: string[]) => void
}

interface Failure { file: File; reason: string }

const bytesOf = (files: File[]) => files.reduce((sum, file) => sum + file.size, 0)

/** A phone that locks its screen stops the page, and the upload with it. Older browsers have no such request. */
async function keepScreenOn(): Promise<() => void> {
  try {
    const lock = await navigator.wakeLock.request('screen')
    return () => { void lock.release().catch(() => {}) }
  } catch {
    return () => {}
  }
}

/** Sends photos and videos from this device into a library folder, one at a time. */
export function UploadDialog({ folder, onClose }: Props) {
  const [files, setFiles] = useState<File[]>([])
  const [nameByDate, setNameByDate] = useStoredFlag('mediatagger.uploadNameByDate', false)
  const [progress, setProgress] = useState<{ index: number; sent: number } | null>(null)
  const [tally, setTally] = useState<UploadTally>(NOTHING_UPLOADED)
  const [failed, setFailed] = useState<Failure[]>([])
  const [finished, setFinished] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const stop = useRef<AbortController | null>(null)
  const busy = progress !== null

  useEffect(() => {
    setFiles([])
    setTally(NOTHING_UPLOADED)
    setFailed([])
    setFinished(false)
  }, [folder])

  const pick = (chosen: FileList | null) => {
    if (!chosen?.length) return
    setFiles([...chosen])
    setFailed([])
    setFinished(false)
  }

  const send = async () => {
    if (!folder) return
    const control = new AbortController()
    stop.current = control
    const releaseScreen = await keepScreenOn()
    const problems: Failure[] = []
    let done = 0
    let index = 0
    for (; index < files.length && !control.signal.aborted; index++) {
      const file = files[index]
      setProgress({ index, sent: done })
      try {
        const res = await mediaApi.upload(folder, file, nameByDate, control.signal,
          loaded => setProgress({ index, sent: done + Math.min(loaded, file.size) }))
        setTally(prev => tallied(prev, res.data))
      } catch (e) {
        if (axios.isCancel(e)) break
        if (apiErrorCode(e) === 'not_media') setTally(prev => tallied(prev, null))
        else problems.push({ file, reason: describeApiError(e, 'Не вдалося передати') })
      }
      done += file.size
    }
    releaseScreen()
    // Stopped halfway, the rest stays chosen and can be carried on with.
    setFiles([...problems.map(p => p.file), ...files.slice(index)])
    setFailed(problems)
    setFinished(true)
    setProgress(null)
  }

  const total = bytesOf(files)
  const name = folder?.split(/[\\/]/).filter(Boolean).pop() ?? ''

  return (
    <Dialog open={!!folder} onClose={busy ? undefined : () => onClose(tally.added)} maxWidth="xs" fullWidth>
      <DialogTitle>Додати в «{name}»</DialogTitle>
      <DialogContent>
        <input ref={picker} type="file" hidden multiple accept="image/*,video/*,.heic,.heif"
          onChange={e => { pick(e.target.files); e.target.value = '' }} />

        {progress ? (
          <Box sx={{ mt: 1 }}>
            <Typography variant="body2" noWrap>
              {progress.index + 1} з {files.length} · {files[progress.index]?.name}
            </Typography>
            <LinearProgress variant="determinate" value={total ? (progress.sent / total) * 100 : 0}
              sx={{ my: 1, height: 6, borderRadius: 3 }} />
            <Typography variant="caption" color="text.secondary">
              {sizeLabel(progress.sent)} з {sizeLabel(total)}. Не закривайте сторінку.
            </Typography>
          </Box>
        ) : (
          <>
            {finished && (
              <Alert severity={failed.length || files.length ? 'warning' : 'success'} sx={{ mb: 2 }}>
                {uploadSummary(tally)}
                {files.length > 0 && ` Не передано: ${files.length}.`}
                {failed.slice(0, 3).map(({ file, reason }, i) => (
                  <Box key={i} sx={{ mt: 0.5, wordBreak: 'break-word' }}>{file.name}: {reason}</Box>
                ))}
              </Alert>
            )}
            <Button fullWidth variant="outlined" onClick={() => picker.current?.click()}>
              {files.length && !finished ? 'Вибрати інші' : 'Вибрати фото й відео'}
            </Button>
            {files.length > 0 && !finished && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                Вибрано: {files.length} ({sizeLabel(total)})
              </Typography>
            )}
            <FormControlLabel sx={{ mt: 1 }}
              control={<Checkbox size="small" checked={nameByDate} onChange={e => setNameByDate(e.target.checked)} />}
              label={<Typography variant="body2">Додати дату зйомки в назву</Typography>} />
            <Typography variant="caption" color="text.secondary" display="block">
              IMG_0898.HEIC стане 2025_10_12_16_07_IMG_0898.HEIC. Файл, у якого дата вже є в назві
              або її немає в метаданих, збереже свою назву.
            </Typography>
          </>
        )}
      </DialogContent>
      <DialogActions>
        {busy ? (
          <Button onClick={() => stop.current?.abort()}>Зупинити</Button>
        ) : (
          <>
            <Button onClick={() => onClose(tally.added)}>Закрити</Button>
            {files.length > 0 && (
              <Button variant="contained" onClick={() => void send()}>
                {finished ? 'Продовжити' : 'Додати'} ({files.length})
              </Button>
            )}
          </>
        )}
      </DialogActions>
    </Dialog>
  )
}
