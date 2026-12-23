/** The dropdowns that keep their own history. A photographer is a person too, but the few who
 *  take the photos are rarely the ones just tagged on them. */
export const TAG_KINDS = ['people', 'photographers', 'places', 'groups', 'albums'] as const
export type TagKind = typeof TAG_KINDS[number]

/** 'recent' puts the last used first; 'alphabet' ignores use. */
export type TagSort = 'recent' | 'alphabet'

/** Per kind, the values used, the latest first. */
export type TagUsage = Record<TagKind, string[]>

/** The tags of a file, or of a bulk add, as far as the history cares. */
export interface UsedTags {
  people?: string[]; photographer?: string | null; place?: string; groups?: string[]; albums?: string[]
}

// Far more than anyone scrolls through; it only keeps the stored list from growing for ever.
const MAX_REMEMBERED = 500

const collator = new Intl.Collator('uk', { numeric: true })
const keyOf = (value: string) => value.trim().toLowerCase()

export const noUsage = (): TagUsage => ({ people: [], photographers: [], places: [], groups: [], albums: [] })

/** The options as a dropdown lists them. Those never used follow the used ones, alphabetically. */
export function orderTags(options: string[], used: string[], sort: TagSort): string[] {
  const sorted = [...options].sort(collator.compare)
  if (sort === 'alphabet' || !used.length) return sorted
  const rank = new Map(used.map((value, i) => [keyOf(value), i]))
  const rankOf = (value: string) => rank.get(keyOf(value)) ?? Infinity
  // The sort is stable, so equal ranks stay alphabetical.
  return sorted.sort((a, b) => {
    const [x, y] = [rankOf(a), rankOf(b)]
    return x === y ? 0 : x - y
  })
}

/** Moves the values to the front; the last of them was picked last, so it leads. */
function bump(used: string[], values: string[]): string[] {
  const front: string[] = []
  const seen = new Set<string>()
  for (const raw of [...values].reverse()) {
    const key = keyOf(raw)
    if (!key || seen.has(key)) continue
    seen.add(key)
    front.push(raw.trim())
  }
  if (!front.length) return used
  return [...front, ...used.filter(value => !seen.has(keyOf(value)))].slice(0, MAX_REMEMBERED)
}

/** The history after these tags were applied. */
export function recordUse(usage: TagUsage, applied: UsedTags): TagUsage {
  return {
    people: bump(usage.people, applied.people ?? []),
    photographers: bump(usage.photographers, applied.photographer ? [applied.photographer] : []),
    places: bump(usage.places, applied.place ? [applied.place] : []),
    groups: bump(usage.groups, applied.groups ?? []),
    albums: bump(usage.albums, applied.albums ?? [])
  }
}

/** What an edit added to a file: tags it already had, and tags taken off, are not a use. */
export function addedTags(before: UsedTags, after: UsedTags): UsedTags {
  const fresh = (was: string[] = [], now: string[] = []) => {
    const known = new Set(was.map(keyOf))
    return now.filter(value => !known.has(keyOf(value)))
  }
  const changed = (was?: string | null, now?: string | null) =>
    (now && keyOf(now) !== keyOf(was ?? '') ? now : undefined)
  return {
    people: fresh(before.people, after.people),
    photographer: changed(before.photographer, after.photographer),
    place: changed(before.place, after.place),
    groups: fresh(before.groups, after.groups),
    albums: fresh(before.albums, after.albums)
  }
}

/** A renamed or merged person keeps the most recent place any of the old names had. */
export function renameUsedPerson(usage: TagUsage, from: string[], to: string): TagUsage {
  const sources = new Set(from.map(keyOf))
  const rename = (used: string[]) => {
    const seen = new Set<string>()
    return used
      .map(value => (sources.has(keyOf(value)) ? to.trim() : value))
      .filter(value => !seen.has(keyOf(value)) && !!seen.add(keyOf(value)))
  }
  return { ...usage, people: rename(usage.people), photographers: rename(usage.photographers) }
}

/** Reads a stored history back, keeping whatever of it makes sense. */
export function parseUsage(stored: string | null): TagUsage {
  const usage = noUsage()
  if (!stored) return usage
  try {
    const data = JSON.parse(stored) as Partial<Record<TagKind, unknown>> | null
    for (const kind of TAG_KINDS) {
      const values = data?.[kind]
      if (Array.isArray(values)) usage[kind] = values.filter((v): v is string => typeof v === 'string' && !!v.trim())
    }
  } catch { /* not ours, or cut short: start over */ }
  return usage
}
