import type { FileTags } from '../api/client'

/** Adds the names not there yet, keeping the existing order and ignoring case-only repeats. */
export function mergeNames(existing: string[], added: string[]): string[] {
  const known = new Set(existing.map(p => p.toLowerCase()))
  return [...existing, ...added.filter(p => !known.has(p.toLowerCase()))]
}

/** What a change over many files did to their groups: by file, those added and those taken off. */
export interface GroupChange { added: Record<string, string[]>; removed: Record<string, string[]> }

/** A file's groups after such a change; the same array when it was not touched. */
export function regroup(groups: string[], path: string, { added, removed }: GroupChange): string[] {
  const gone = new Set((removed[path] ?? []).map(g => g.trim().toLowerCase()))
  const left = gone.size ? groups.filter(g => !gone.has(g.trim().toLowerCase())) : groups
  return added[path]?.length ? mergeNames(left, added[path]) : left
}

/** The groups on these files and which of them have each, the most common first. One spelled in two cases is one group. */
export function groupsOn(files: { filePath: string; tags: Pick<FileTags, 'groups'> }[]): { name: string; paths: string[] }[] {
  const byKey = new Map<string, { name: string; paths: Set<string> }>()
  for (const file of files) {
    for (const group of file.tags.groups) {
      const name = group.trim()
      if (!name) continue
      const entry = byKey.get(name.toLowerCase()) ?? { name, paths: new Set<string>() }
      entry.paths.add(file.filePath)
      byKey.set(name.toLowerCase(), entry)
    }
  }
  return [...byKey.values()]
    .map(({ name, paths }) => ({ name, paths: [...paths] }))
    .sort((a, b) => b.paths.length - a.paths.length || a.name.localeCompare(b.name))
}

/** A write of a file's tags that has been promised, whether or not it is on its way yet. */
export interface TagWrite { path: string; tags: FileTags }

/**
 * Sends tag writes one at a time, in the order they were asked for. A write carries all of
 * the file's tags, so of two under way at once the older could land last and undo the newer.
 */
export class TagWrites {
  private readonly put: (path: string, tags: FileTags) => Promise<string[]>
  // Promised but not sent: still open to change.
  private readonly unsent = new Set<TagWrite>()
  // By file, the newest write until it is settled.
  private readonly newest = new Map<string, TagWrite>()
  private tail: Promise<unknown> | null = null
  private readonly regroupListeners = new Set<(change: GroupChange) => void>()

  /** put writes the tags and resolves to the groups the group rules added on top. */
  constructor(put: (path: string, tags: FileTags) => Promise<string[]>) {
    this.put = put
  }

  /** Notes a write to be sent later, in place of an earlier one that has not been sent. */
  promise(path: string, tags: FileTags, instead?: TagWrite | null): TagWrite {
    if (instead) this.unsent.delete(instead)
    const write = { path, tags }
    this.unsent.add(write)
    this.newest.set(path, write)
    return write
  }

  /**
   * The tags last promised for a file while they are not saved yet. The app's copy of the
   * file is older than that, and an edit built on it would take the promised tags off.
   */
  promised(path: string): FileTags | undefined {
    return this.newest.get(path)?.tags
  }

  /** Sends a promised write once everything before it is done; resolves to the groups rules added. */
  send(write: TagWrite): Promise<string[]> {
    return this.inOrder(async () => {
      this.unsent.delete(write)
      try {
        const added = await this.put(write.path, write.tags)
        // Writes still waiting were built without these groups, and would take them off again.
        if (added.length) {
          for (const next of this.unsent) {
            if (next.path === write.path) next.tags = { ...next.tags, groups: mergeNames(next.tags.groups, added) }
          }
        }
        return added
      } finally {
        if (this.newest.get(write.path) === write) this.newest.delete(write.path)
      }
    })
  }

  /**
   * The server changed the groups of files by itself. Writes still waiting were built on the
   * old groups and would put them back, and so would a panel that is open on such a file.
   * Called from within the job that did it, before the next write goes out.
   */
  regrouped(change: GroupChange) {
    for (const next of this.unsent)
      next.tags = { ...next.tags, groups: regroup(next.tags.groups, next.path, change) }
    this.regroupListeners.forEach(listener => listener(change))
  }

  /** Tells whoever holds a copy of a file's tags about that; returns how to stop. */
  onRegrouped(listener: (change: GroupChange) => void): () => void {
    this.regroupListeners.add(listener)
    return () => { this.regroupListeners.delete(listener) }
  }

  /** Runs any other tag write in the same line. With nothing ahead of it, it starts right away. */
  inOrder<T>(job: () => Promise<T>): Promise<T> {
    const result = this.tail ? this.tail.then(job) : job()
    const settled: Promise<unknown> = result.catch(() => {}).then(() => {
      if (this.tail === settled) this.tail = null
    })
    this.tail = settled
    return result
  }
}
