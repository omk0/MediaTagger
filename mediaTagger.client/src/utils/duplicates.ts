import type { DuplicateCleanup, DuplicateGroup, FileTags, MediaFile } from '../api/client'

const DAY_MS = 24 * 60 * 60 * 1000

/** Groups without the files deleted since they were loaded; one with nothing left to compare goes too. */
export function remainingGroups(groups: DuplicateGroup[], gone: Set<string>): DuplicateGroup[] {
  if (!gone.size) return groups
  return groups
    .map(g => (g.files.some(f => gone.has(f.file.filePath))
      ? { ...g, files: g.files.filter(f => !gone.has(f.file.filePath)) }
      : g))
    // Similar photos of which only exact copies are left belong to the other list.
    .filter(g => (g.kind === 'Exact' ? g.files.length : new Set(g.files.map(f => f.content)).size) > 1)
}

/** Everything but the suggested file, which comes first. */
export function extraPaths(group: DuplicateGroup): string[] {
  return group.files.slice(1).map(f => f.file.filePath)
}

export function markedFiles(groups: DuplicateGroup[], marked: Set<string>): MediaFile[] {
  return groups.flatMap(g => g.files.map(f => f.file).filter(f => marked.has(f.filePath)))
}

/** Every copy in the group is marked, so deleting them loses the photo itself. */
export function losesAll(group: DuplicateGroup, marked: Set<string>): boolean {
  return group.files.every(f => marked.has(f.file.filePath))
}

/** What goes and what stays, group by group. Of several files that stay, the best one takes the tags. */
export function cleanupPlan(groups: DuplicateGroup[], marked: Set<string>): DuplicateCleanup[] {
  const plan: DuplicateCleanup[] = []
  for (const group of groups) {
    const paths = group.files.map(f => f.file.filePath)
    const filePaths = paths.filter(p => marked.has(p))
    if (filePaths.length) plan.push({ filePath: paths.find(p => !marked.has(p)), filePaths })
  }
  return plan
}

/** Tags that would go with the marked copies: ones that can be carried over, and ones the file that stays has its own of. */
export interface LostTags { missing: string[]; conflicts: string[] }

/**
 * The same rules the server merges by: names are added, a blank field is filled in, and
 * a field with something in it is left as it is, which is a conflict when the two differ.
 */
export function lostTags(group: DuplicateGroup, marked: Set<string>): LostTags {
  const leaving = group.files.filter(f => marked.has(f.file.filePath)).map(f => f.file.tags)
  const staying = group.files.filter(f => !marked.has(f.file.filePath)).map(f => f.file.tags)
  const missing: string[] = []
  const conflicts: string[] = []
  if (!leaving.length || !staying.length) return { missing, conflicts }

  const add = (list: string[], value: string) => { if (!list.includes(value)) list.push(value) }

  const names = (pick: (tags: FileTags) => string[]) => {
    const kept = new Set(staying.flatMap(pick).map(v => v.toLowerCase()))
    for (const value of leaving.flatMap(pick)) {
      if (kept.has(value.toLowerCase())) continue
      kept.add(value.toLowerCase())
      add(missing, value)
    }
  }
  names(t => t.people)
  names(t => t.groups)
  names(t => t.albums)

  const field = (pick: (tags: FileTags) => string | null | undefined, label: string) => {
    const kept = staying.map(t => pick(t)?.trim()).filter((v): v is string => !!v)
    for (const tags of leaving) {
      const value = pick(tags)?.trim()
      if (!value || kept.some(k => k.toLowerCase() === value.toLowerCase())) continue
      add(kept.length ? conflicts : missing, `${label}: ${value}`)
    }
  }
  field(t => t.place, 'місце')
  field(t => t.photographer, 'фотограф')

  // Notes never conflict: the server puts one under the other.
  if (leaving.some(t => t.notes?.trim() && !staying.some(s => s.notes?.includes(t.notes.trim())))) add(missing, 'нотатки')
  if (leaving.some(t => t.favorite) && !staying.some(t => t.favorite)) add(missing, 'улюблене')
  if (leaving.some(t => t.coordinates) && !staying.some(t => t.coordinates)) add(missing, 'координати')

  const dates = staying.map(t => t.dateTaken).filter((d): d is string => !!d).map(d => new Date(d).getTime())
  for (const { dateTaken } of leaving) {
    if (!dateTaken) continue
    if (!dates.length) add(missing, 'дата зйомки')
    // A few hours apart is a time zone, not another date set by hand.
    else if (dates.every(d => Math.abs(d - new Date(dateTaken).getTime()) > DAY_MS))
      add(conflicts, `дата: ${new Date(dateTaken).toLocaleDateString('uk-UA')}`)
  }
  return { missing, conflicts }
}

export function formatBytes(bytes: number): string {
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++ }
  return `${value.toLocaleString('uk-UA', { maximumFractionDigits: unit < 2 || value >= 100 ? 0 : 1 })} ${units[unit]}`
}

/** 1 група, 2 групи, 5 груп. */
export function plural(count: number, one: string, few: string, many: string): string {
  const tens = count % 100
  const last = count % 10
  const word = tens >= 11 && tens <= 14 ? many : last === 1 ? one : last >= 2 && last <= 4 ? few : many
  return `${count.toLocaleString('uk-UA')} ${word}`
}
