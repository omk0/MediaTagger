import { useEffect, useState } from 'react'
import {
  Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Radio, RadioGroup, TextField, Typography
} from '@mui/material'
import type { FileDate, MediaFile } from '../api/client'
import { DateChange, changedDates, dateRange, dateSpan, storedDate, toDateTimeLocal } from '../utils/dates'

/** Changes when several files were taken: to one date, all by the same amount, or back to their own. */
export function ChangeDatesDialog({ open, files, onCancel, onApply }: {
  open: boolean
  files: MediaFile[]
  onCancel: () => void
  onApply: (dates: FileDate[]) => void
}) {
  const [change, setChange] = useState<DateChange>('same')
  const [typed, setTyped] = useState('')

  useEffect(() => {
    if (!open) return
    setChange('same')
    setTyped(toDateTimeLocal(dateSpan(files)?.from))
    // The files as they are when the dialog opens; a heart clicked since must not undo the typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const byHand = files.filter(storedDate).length
  const dates = open ? changedDates(files, change, typed) : []
  const byPath = new Map(dates.map(d => [d.filePath, d.date]))
  const after = files.map(f => (byPath.has(f.filePath)
    ? { ...f, tags: { ...f.tags, dateTaken: byPath.get(f.filePath) ?? undefined } } : f))

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="xs" fullWidth>
      <DialogTitle>Змінити дату: {files.length} файлів</DialogTitle>
      <DialogContent>
        <RadioGroup value={change} onChange={(_, value) => setChange(value as DateChange)}>
          <FormControlLabel value="same" control={<Radio size="small" />} label="Однакова для всіх" />
          <FormControlLabel value="shift" control={<Radio size="small" />} label="Зсунути всі разом" />
          <FormControlLabel value="reset" control={<Radio size="small" />} disabled={!byHand}
            label={`Як у файлі — прибрати вказані вручну (${byHand})`} />
        </RadioGroup>
        {change !== 'reset' && (
          <TextField
            fullWidth size="small" type="datetime-local" sx={{ mt: 2 }}
            label={change === 'shift' ? 'Правильна дата найранішого' : 'Дата зйомки'}
            helperText={change === 'shift' ? 'Решта зсунеться на стільки ж, проміжки між фото лишаться' : undefined}
            value={typed} onChange={e => setTyped(e.target.value)} InputLabelProps={{ shrink: true }}
          />
        )}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>Зараз: {dateRange(files)}</Typography>
        <Typography variant="body2">Стане: {dates.length ? dateRange(after) : 'без змін'}</Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Скасувати</Button>
        <Button variant="contained" disabled={!dates.length} onClick={() => onApply(dates)}>Змінити</Button>
      </DialogActions>
    </Dialog>
  )
}
