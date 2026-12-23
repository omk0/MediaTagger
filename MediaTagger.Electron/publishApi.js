'use strict'

const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const { Arch } = require('electron-builder')

const RID_OS = { win32: 'win', darwin: 'osx', linux: 'linux' }
const RID_ARCH = { [Arch.x64]: 'x64', [Arch.arm64]: 'arm64' }

/**
 * electron-builder's afterPack hook: publishes the API into the package for the system
 * it is built for, with the .NET runtime inside, so the installed app needs no .NET.
 */
module.exports = async function publishApi(context) {
  const os = RID_OS[context.electronPlatformName]
  const arch = RID_ARCH[context.arch]
  if (!os || !arch) throw new Error(`No API build for ${context.electronPlatformName} ${Arch[context.arch]}`)

  const resources = context.packager.getResourcesDir(context.appOutDir)
  // electron-builder only warns about a missing extraResources folder.
  if (!fs.existsSync(path.join(resources, 'mediaTagger.client', 'build', 'index.html')))
    throw new Error('The client is not built. Use `npm run build` in MediaTagger.Electron.')

  execFileSync('dotnet', [
    'publish', path.join(__dirname, '..', 'MediaTagger.API'),
    '-c', 'Release', '-r', `${os}-${arch}`, '--self-contained', 'true',
    '-o', path.join(resources, 'MediaTagger.API')
  ], { stdio: 'inherit' })
}
