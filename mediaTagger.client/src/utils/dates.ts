import type { FileDate, MediaFile } from '../api/client'
import { captureDateMs } from './mediaOrder.ts'

export type DateChange = 'same' | 'shift' | 'reset'

const pad = (n: number) => String(n).padStart(2, '0')

// <input type="datetime-local"> wants "YYYY-MM-DDTHH:mm" in local time, with no
// timezone suffix — Date's own ISO output is UTC and won't populate the field.
export function toDateTimeLocal(iso?: string | number): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  return `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** The date set by hand, or null when the file goes by its own: the server fills that one in from EXIF. */
export function storedDate(file: MediaFile): string | null {
  const { dateTaken } = file.tags
  return dateTaken && dateTaken !== file.exif?.dateTaken ? dateTaken : null
}

/** The first and the last date on the files, as the gallery sorts them; null when none has any. */
export function dateSpan(files: MediaFile[]): { from: number; to: number } | null {
  let span: { from: number; to: number } | null = null
  for (const file of files) {
    const ms = captureDateMs(file)
    if (!ms) continue
    span = span ? { from: Math.min(span.from, ms), to: Math.max(span.to, ms) } : { from: ms, to: ms }
  }
  return span
}

export function dateRange(files: MediaFile[]): string {
  const span = dateSpan(files)
  if (!span) return 'немає'
  const [from, to] = [span.from, span.to].map(ms => new Date(ms).toLocaleDateString('uk-UA'))
  return from === to ? from : `${from} – ${to}`
}

// A clock on the wall, counted as if it never went forward or back an hour: photos shifted
// from summer into winter keep the time of day between them.
function wallClock(ms: number): number {
  const d = new Date(ms)
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds())
}

/** Whether the text of the field is a date a photo may have. A year half typed is not. */
export function isPhotoDate(typed: string): boolean {
  const year = parseInt(typed, 10)
  return !Number.isNaN(new Date(typed).getTime()) && year >= 1800 && year <= 9999
}

/**
 * The new date of every file that gets one. `typed` is the text of a datetime-local field: the
 * date of all of them, or for a shift the date of the earliest, which the others follow at the
 * same intervals.
 */
export function changedDates(files: MediaFile[], change: DateChange, typed: string): FileDate[] {
  if (change === 'reset') return files.filter(storedDate).map(f => ({ filePath: f.filePath, date: null }))
  if (!isPhotoDate(typed)) return []
  if (change === 'same') return files.map(f => ({ filePath: f.filePath, date: `${typed}:00` }))

  const span = dateSpan(files)
  if (!span) return []
  // The field shows minutes, so the seconds of the earliest are not part of the change.
  const by = Date.parse(`${typed}:00Z`) - Math.floor(wallClock(span.from) / 60000) * 60000
  if (!by) return []
  return files.flatMap(f => {
    const ms = captureDateMs(f)
    return ms ? [{ filePath: f.filePath, date: new Date(wallClock(ms) + by).toISOString().slice(0, 19) }] : []
  })
}
