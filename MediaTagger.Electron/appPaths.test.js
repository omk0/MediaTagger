const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('path')
const { resolveAppPaths, packagedCacheRoot } = require('./appPaths')

const repo = path.resolve('repo')
const resources = path.resolve('install', 'resources')

test('a checkout uses the client build and the published API beside the Electron folder', () => {
  const paths = resolveAppPaths({
    packaged: false, resourcesPath: resources, electronDir: path.join(repo, 'MediaTagger.Electron'), platform: 'win32'
  })
  assert.equal(paths.buildDir, path.join(repo, 'mediaTagger.client', 'build'))
  assert.equal(paths.apiDir, path.join(repo, 'MediaTagger.API'))
  assert.equal(paths.apiExe, path.join(repo, 'MediaTagger.API', 'bin', 'publish', 'MediaTagger.API.exe'))
})

test('the packaged app uses only its own resources', () => {
  const paths = resolveAppPaths({
    packaged: true, resourcesPath: resources, electronDir: path.join(resources, 'app.asar'), platform: 'darwin'
  })
  assert.equal(paths.buildDir, path.join(resources, 'mediaTagger.client', 'build'))
  assert.equal(paths.apiDir, path.join(resources, 'MediaTagger.API'))
  assert.equal(paths.apiExe, path.join(resources, 'MediaTagger.API', 'MediaTagger.API'))
})

test('the packaged cache stays out of the install folder', () => {
  const appData = path.resolve('roaming')
  const local = path.resolve('local')
  assert.equal(packagedCacheRoot({ platform: 'win32', env: { LOCALAPPDATA: local }, appData }), path.join(local, 'MediaTagger'))
  assert.equal(packagedCacheRoot({ platform: 'darwin', env: {}, appData }), path.join(appData, 'MediaTagger'))
})
