import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FEATURES, FEATURE_ROUTES, asWriteResult, featureForUrl, isFeatureUnsupported, offeredFeatures, supports
} from './features.ts'

test('a health body without features is an older API', () => {
  assert.equal(offeredFeatures(null), null)
  assert.equal(offeredFeatures({ ok: true }).size, 0)
  const offered = offeredFeatures({ features: ['recaps', 3, ''] })
  assert.deepEqual([...(offered ?? [])], ['recaps'])
  assert.equal(supports(offered, FEATURES.recaps), true)
  assert.equal(supports(offered, FEATURES.unnamedFaces), false)
  assert.equal(supports(null, FEATURES.recaps), null)
})

test('each negotiated feature has the route a 404 would hide', () => {
  const ids = new Set(FEATURE_ROUTES.map(route => route.feature))
  for (const id of Object.values(FEATURES)) assert.equal(ids.has(id), true)
  assert.equal(featureForUrl('/api/media/recaps?rootPath=a'), FEATURES.recaps)
  assert.equal(featureForUrl('/api/faces/unnamed/skip'), FEATURES.unnamedFaces)
  assert.equal(featureForUrl('/api/group-rules/preview'), FEATURES.groupRules)
  assert.equal(featureForUrl('/api/group-rules/reapply'), FEATURES.groupRulesReapply)
  assert.equal(featureForUrl('/api/group-rules/apply'), FEATURES.groupRules)
  assert.equal(featureForUrl('/api/faces/rejections?rootPath=a'), FEATURES.faceRejections)
  assert.equal(featureForUrl('/api/faces/unreject'), FEATURES.faceRejections)
  assert.equal(featureForUrl('/api/faces/plan?rootPath=a'), FEATURES.faceRescan)
  assert.equal(featureForUrl('/api/media/favorite'), FEATURES.favorites)
  assert.equal(featureForUrl('/places/nearest'), FEATURES.placesNearest)
  assert.equal(featureForUrl('/places/nearby'), null)
  assert.equal(featureForUrl('/settings/backup'), FEATURES.backup)
  assert.equal(featureForUrl('/settings/thumbnail-cache'), FEATURES.thumbnailCache)
  assert.equal(featureForUrl('/media/picture-sizes'), FEATURES.pictureSizes)
  assert.equal(featureForUrl('/duplicates/status'), FEATURES.duplicates)
  assert.equal(featureForUrl('/media/upload'), FEATURES.upload)
  assert.equal(featureForUrl('/secret/items'), FEATURES.secretFolders)
  assert.equal(featureForUrl('/media/rotate'), FEATURES.rotate)
  assert.equal(featureForUrl('/media/dates'), FEATURES.bulkDates)
  assert.equal(featureForUrl('/settings/hidden-albums'), FEATURES.hiddenAlbums)
  // Reading and saving settings is older than the list and must stay unnegotiated.
  assert.equal(featureForUrl('/settings'), null)
  assert.equal(featureForUrl('/api/media/files'), null)
  // The search takes `favorite` too, but a search route is not the feature's own.
  assert.equal(featureForUrl('/api/media/search'), null)
  assert.equal(featureForUrl('/api/media/tags'), null)
  assert.equal(featureForUrl('/api/faces/scan?rootPath=a'), null)
})

test('a tag write from an API without group rules reads as one with none added', () => {
  assert.deepEqual(asWriteResult(3), { updated: 3, ruleGroups: {} })
  assert.deepEqual(asWriteResult(''), { updated: 0, ruleGroups: {} })
  assert.deepEqual(asWriteResult(undefined), { updated: 0, ruleGroups: {} })
  assert.deepEqual(asWriteResult({ updated: 2, ruleGroups: { 'a.jpg': ['Сім’я'] } }),
    { updated: 2, ruleGroups: { 'a.jpg': ['Сім’я'] } })
  assert.deepEqual(asWriteResult({ updated: 1 }), { updated: 1, ruleGroups: {} })
})

test('favorites are offered only by an API that lists them', () => {
  assert.equal(supports(offeredFeatures({ features: ['recaps'] }), FEATURES.favorites), false)
  assert.equal(supports(offeredFeatures({ features: ['favorites'] }), FEATURES.favorites), true)
  assert.equal(FEATURES.favorites, 'favorites')
})

test('a timeout is not an unsupported feature', () => {
  assert.equal(isFeatureUnsupported({ featureUnsupported: FEATURES.recaps }), true)
  assert.equal(isFeatureUnsupported(new Error('timeout')), false)
  assert.equal(isFeatureUnsupported(null), false)
})
