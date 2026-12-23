'use strict'

const path = require('path')

/**
 * Where the client build and the API are. The package repeats the checkout's folder names
 * inside its resources folder, so the API finds the page beside itself in both.
 */
function resolveAppPaths({ packaged, resourcesPath, electronDir, platform }) {
  const root = packaged ? resourcesPath : path.join(electronDir, '..')
  const apiDir = path.join(root, 'MediaTagger.API')
  const exe = platform === 'win32' ? 'MediaTagger.API.exe' : 'MediaTagger.API'
  return {
    buildDir: path.join(root, 'mediaTagger.client', 'build'),
    // The API resolves appsettings.json and its caches against the folder it starts in.
    apiDir,
    // In a checkout, where `npm run build` in the repo root publishes the Release API.
    apiExe: packaged ? path.join(apiDir, exe) : path.join(apiDir, 'bin', 'publish', exe)
  }
}

/**
 * The installed app's cache folder. Left to itself the API would put it in the install
 * folder when that is writable, and an update or uninstall would delete confirmed faces
 * with it. This is the folder the API falls back to when it cannot write beside itself.
 */
function packagedCacheRoot({ platform, env, appData }) {
  const base = platform === 'win32' && env.LOCALAPPDATA ? env.LOCALAPPDATA : appData
  return path.join(base, 'MediaTagger')
}

module.exports = { resolveAppPaths, packagedCacheRoot }
