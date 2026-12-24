import { Theme, createTheme } from '@mui/material'
import { AppleLook, LookChoice, WindowsLook, isWindows } from '../utils/look'
import { ios6Theme } from './ios6'
import { ios7Theme } from './ios7'
import { ios26Theme } from './ios26'
import { macLayers, macTypography } from './mac'
import { sharedComponents } from './shared'
import { windowsLayers } from './windows'

/**
 * Where dialogs, menus and tooltips are attached. A fullscreen photo shows only its
 * own element, so anything put on <body> then would sit unseen behind it — the
 * delete, rename and move dialogs the viewer opens included.
 */
export const overlayContainer = () => (document.fullscreenElement as HTMLElement | null) ?? document.body

const overlays = {
  components: {
    MuiModal: { defaultProps: { container: overlayContainer } },
    MuiPopover: { defaultProps: { container: overlayContainer } },
    MuiPopper: { defaultProps: { container: overlayContainer } }
  }
}

const standardTheme = createTheme({
  palette: {
    mode: 'dark',
    primary: { main: '#2196f3' },
    background: { default: '#0f0f0f', paper: '#1a1a1a' }
  },
  shape: { borderRadius: 8 },
  typography: { fontFamily: '"Inter", "Roboto", sans-serif' }
}, overlays)

const made = new Map<string, Theme>([['standard', standardTheme]])

/** Each theme is built the first time it is asked for, and then stays the same object. */
export function themeFor({ look, dark }: Pick<LookChoice, 'look' | 'dark'>, mac = false): Theme {
  const key = look === 'standard' ? look : `${look}${dark ? '-dark' : ''}${mac ? '-mac' : ''}`
  let theme = made.get(key)
  if (!theme) {
    theme = isWindows(look) ? windowsTheme(look, dark) : look === 'standard' ? standardTheme : appleTheme(look, dark, mac)
    made.set(key, theme)
  }
  return theme
}

function appleTheme(look: AppleLook, dark: boolean, mac: boolean): Theme {
  const { components, ...options } = (look === 'ios6' ? ios6Theme : look === 'ios7' ? ios7Theme : ios26Theme)(dark)
  // Merged part by part: where both have rules for the same one, both sets stay.
  if (mac) options.typography = { ...options.typography, ...macTypography(look) }
  return createTheme({ ...options, components: sharedComponents(look === 'ios6', mac) }, { components },
    ...(mac ? macLayers(look, dark) : []), overlays)
}

function windowsTheme(look: WindowsLook, dark: boolean): Theme {
  // The first one has the palette, whose lighter and darker shades are worked out from it.
  const [base, ...own] = windowsLayers(look, dark)
  return createTheme(base, ...own, overlays)
}
