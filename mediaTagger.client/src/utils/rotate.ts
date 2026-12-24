import type { MediaFile, RotatedFile, RotateResult } from '../api/client'

/** Clockwise: 270 is a quarter to the left. */
export type TurnDegrees = 90 | 270

// The server goes by what is inside a file, so an animated WebP is still turned down there.
const TURNABLE = /\.(jpe?g|png|webp|hei[cf])$/i

/** Whether turning this file is worth offering. */
export function canTurn(file: Pick<MediaFile, 'type' | 'fileName'>): boolean {
  return file.type === 'image' && TURNABLE.test(file.fileName)
}

/**
 * Brings a listed file up to date after a turn. Its shape is always replaced, with nothing
 * when the server could not read it: the old one is wrong now.
 */
export function turnedPatch(rotated: RotatedFile[]): (file: MediaFile) => MediaFile {
  const byPath = new Map(rotated.map(file => [file.filePath, file]))
  return file => {
    const now = byPath.get(file.filePath)
    return now
      ? { ...file, size: now.size, modified: now.modified, width: now.width, height: now.height }
      : file
  }
}

const REASONS: Record<string, string> = {
  missing: 'файлу вже немає на диску',
  unsupported: 'цей файл не можна повернути без втрати якості',
  secret: 'фото в секретній папці',
  io: 'файл зайнятий іншою програмою або захищений від запису'
}

/** Why photos were not turned, or an empty string when all were. */
export function describeRotateFailures(failed: RotateResult['failed']): string {
  if (!failed.length) return ''
  const reasons = new Set(failed.map(item => REASONS[item.code] ?? 'невідома помилка'))
  const why = reasons.size === 1 ? `: ${[...reasons][0]}` : ''
  if (failed.length > 1) return `Не повернуто фото: ${failed.length}${why && ` (${why.slice(2)})`}`
  return `Не вдалося повернути ${failed[0].filePath.split(/[\\/]/).pop()}${why}`
}
