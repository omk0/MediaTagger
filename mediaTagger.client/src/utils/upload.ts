/** What the server did with one file. */
export interface UploadResult {
  path: string
  /** The very same file was in the folder already; nothing was added. */
  existed: boolean
  /** It was to be named by its capture date but has none, so it kept its own name. */
  undated: boolean
}

export interface UploadTally {
  /** Paths of the files that are new in the folder. */
  added: string[]
  existed: number
  undated: number
  /** Not a photo or video the app knows. */
  refused: number
}

export const NOTHING_UPLOADED: UploadTally = { added: [], existed: 0, undated: 0, refused: 0 }

/** Counts one file in; null is a file the server refused. */
export function tallied(tally: UploadTally, result: UploadResult | null): UploadTally {
  if (!result) return { ...tally, refused: tally.refused + 1 }
  if (result.existed) return { ...tally, existed: tally.existed + 1 }
  return { ...tally, added: [...tally.added, result.path], undated: tally.undated + (result.undated ? 1 : 0) }
}

/** The outcome in a line; what did not happen is left out. */
export function uploadSummary(tally: UploadTally): string {
  const parts = [`Додано: ${tally.added.length}`]
  if (tally.existed) parts.push(`уже були в папці: ${tally.existed}`)
  if (tally.undated) parts.push(`без дати, тож зі своєю назвою: ${tally.undated}`)
  if (tally.refused) parts.push(`не фото й не відео: ${tally.refused}`)
  return parts.join(', ') + '.'
}

export function sizeLabel(bytes: number): string {
  // Something small is not nothing.
  const mb = bytes > 0 ? Math.max(0.1, bytes / 1048576) : 0
  const [value, unit] = mb >= 1000 ? [mb / 1024, 'ГБ'] : [mb, 'МБ']
  return `${value.toLocaleString('uk-UA', { maximumFractionDigits: value < 10 ? 1 : 0 })} ${unit}`
}
