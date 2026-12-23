import { mediaApi } from '../api/client'
import { TagWrites } from './tagWrites'

/**
 * The one line all tag writes wait in: the panel in the viewer can take over a file the
 * gallery's still owes a write, and rules run over the library change files a panel shows.
 */
export const tagWrites = new TagWrites(async (path, tags) =>
  (await mediaApi.updateTags(path, tags)).data?.ruleGroups?.[path] ?? [])
