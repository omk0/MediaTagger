import { ThemeOptions } from '@mui/material'
import { WindowsLook } from '../utils/look'
import { win98, winXp, winVista } from './winClassic'
import { win8, win10, win11 } from './winModern'

const LAYERS: Record<WindowsLook, (dark: boolean) => ThemeOptions[]> = {
  win98, winxp: winXp, winvista: winVista, win8, win10, win11
}

/** The common part, and over it what the look has of its own. */
export function windowsLayers(look: WindowsLook, dark: boolean): ThemeOptions[] {
  return LAYERS[look](dark)
}
