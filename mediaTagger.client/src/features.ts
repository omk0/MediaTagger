/** Names the API may list on `/health`. Same strings as ApiFeatures.All. */
export const FEATURES = {
  recaps: 'recaps',
  unnamedFaces: 'unnamed-faces',
  groupRules: 'group-rules',
  // Taking groups off. An older API counts nothing to lose and has no such route.
  groupRulesReapply: 'group-rules-reapply',
  faceRejections: 'face-rejections',
  // An older API takes a scan with any kind and quietly looks for new photos only.
  faceRescan: 'face-rescan',
  // An older API ignores `favorite` in a search and would return every file, so the
  // hearts and the filter are hidden there rather than shown and wrong.
  favorites: 'favorites',
  // Without it only the places right around the spot are offered, by the older route.
  placesNearest: 'places-nearest',
  backup: 'backup',
  thumbnailCache: 'thumbnail-cache',
  pictureSizes: 'picture-sizes',
  duplicates: 'duplicates',
  upload: 'upload',
  removeGroups: 'remove-groups',
  secretFolders: 'secret-folders',
  rotate: 'rotate',
  bulkDates: 'bulk-dates',
  hiddenAlbums: 'hidden-albums'
} as const

export type FeatureId = typeof FEATURES[keyof typeof FEATURES]

export const FEATURE_UNSUPPORTED = 'Ця версія API не підтримує цю можливість. Оновіть сервер.'

/** Routes added with a feature. A 404 here means the server never offered it. */
export const FEATURE_ROUTES: { feature: FeatureId; path: string }[] = [
  { feature: FEATURES.recaps, path: '/media/recaps' },
  { feature: FEATURES.unnamedFaces, path: '/faces/unnamed' },
  // The first match counts, so the narrower path comes first.
  { feature: FEATURES.groupRulesReapply, path: '/group-rules/reapply' },
  { feature: FEATURES.groupRules, path: '/group-rules' },
  { feature: FEATURES.faceRejections, path: '/faces/rejections' },
  { feature: FEATURES.faceRejections, path: '/faces/unreject' },
  { feature: FEATURES.faceRescan, path: '/faces/plan' },
  { feature: FEATURES.favorites, path: '/media/favorite' },
  { feature: FEATURES.placesNearest, path: '/places/nearest' },
  { feature: FEATURES.backup, path: '/settings/backup' },
  { feature: FEATURES.thumbnailCache, path: '/settings/thumbnail-cache' },
  { feature: FEATURES.pictureSizes, path: '/media/picture-sizes' },
  { feature: FEATURES.duplicates, path: '/duplicates' },
  { feature: FEATURES.upload, path: '/media/upload' },
  { feature: FEATURES.removeGroups, path: '/media/tags/remove-groups' },
  { feature: FEATURES.secretFolders, path: '/secret/' },
  { feature: FEATURES.rotate, path: '/media/rotate' },
  { feature: FEATURES.bulkDates, path: '/media/dates' },
  { feature: FEATURES.hiddenAlbums, path: '/settings/hidden-albums' }
]

/** What a tag write did; ruleGroups lists, by file path, the groups the group rules added on top. */
export interface TagsWriteResult { updated: number; ruleGroups: Record<string, string[]> }

/**
 * A tag write's answer. An API from before group rules answers with a count, or with
 * nothing, and no rule ever added a group there.
 */
export function asWriteResult(data: unknown): TagsWriteResult {
  if (data != null && typeof data === 'object' && typeof (data as { updated?: unknown }).updated === 'number') {
    const result = data as Partial<TagsWriteResult>
    return { updated: result.updated ?? 0, ruleGroups: result.ruleGroups ?? {} }
  }
  return { updated: typeof data === 'number' ? data : 0, ruleGroups: {} }
}

/**
 * null when /health was not reached. A body with no `features` array is an older API
 * and offers nothing from this list.
 */
export function offeredFeatures(body: unknown): Set<string> | null {
  if (body == null || typeof body !== 'object') return null
  const features = (body as { features?: unknown }).features
  if (!Array.isArray(features)) return new Set()
  return new Set(features.filter((item): item is string => typeof item === 'string' && item.length > 0))
}

/** null while the offer is unknown, false when this server did not list the feature. */
export function supports(offered: Set<string> | null, id: string): boolean | null {
  if (offered == null) return null
  return offered.has(id)
}

export function featureForUrl(url: string): FeatureId | null {
  const hit = FEATURE_ROUTES.find(route => url.includes(route.path))
  return hit ? hit.feature : null
}

/** True only for the rejection the client tags when a route was not offered. */
export function isFeatureUnsupported(error: unknown): boolean {
  return !!error && typeof error === 'object'
    && typeof (error as { featureUnsupported?: unknown }).featureUnsupported === 'string'
}
