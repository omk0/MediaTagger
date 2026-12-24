import { ThemeOptions } from '@mui/material'
import { pickedMark } from './shared'

/*
 * iOS 7 and later: content first, bars one can see through, colour only for what can be tapped.
 * The same colours as on the pages for old browsers (Legacy/ios7.css); its dark theme came
 * with iOS 13.
 */
function palette(dark: boolean) {
  return dark ? {
    tint: '#0a84ff', ground: '#000', cell: '#1c1c1e', line: '#38383a',
    ink: '#fff', soft: '#98989f', faint: '#5a5a5e',
    bar: 'rgba(22,22,24,.94)', barLine: '#38383a', search: '#1c1c1e', field: '#2c2c2e', fieldLine: '#48484a',
    photos: '#000', pressed: '#3a3a3c', hover: 'rgba(255,255,255,.07)', token: '#3a3a3c',
    green: '#30d158', switchOff: '#48484a', switchFace: '#1c1c1e', tabs: '#8e8e93',
    red: '#ff453a', orange: '#ff9f0a', folder: '#5ac8fa'
  } : {
    tint: '#007aff', ground: '#efeff4', cell: '#fff', line: '#c8c7cc',
    ink: '#000', soft: '#6d6d72', faint: '#c7c7cc',
    bar: 'rgba(248,248,248,.94)', barLine: '#c4c4c8', search: '#c9c9ce', field: '#fff', fieldLine: '#c8c7cc',
    photos: '#fff', pressed: '#d9d9d9', hover: 'rgba(0,0,0,.045)', token: '#e4e4ea',
    green: '#4cd964', switchOff: '#e5e5e5', switchFace: '#fff', tabs: '#8a8a8f',
    red: '#ff3b30', orange: '#c25e00', folder: '#5ac8fa'
  }
}

export function ios7Theme(dark: boolean): ThemeOptions {
  const c = palette(dark)
  const glass = { background: c.bar, WebkitBackdropFilter: 'blur(20px)', backdropFilter: 'blur(20px)' }

  const globals = {
    body: { backgroundColor: c.ground },
    '.mt-nav.mt-nav': { ...glass, borderBottom: `1px solid ${c.barLine}` },
    '.mt-nav .mt-nav-title': { fontSize: 17, fontWeight: 600, lineHeight: '43px' },
    '.mt-nav .MuiIconButton-root.MuiIconButton-root': { color: c.tint },

    '.mt-search.mt-search': {
      padding: '7px 8px', borderColor: c.barLine, background: c.search,
      '& > .MuiTextField-root .MuiOutlinedInput-root': { height: 30, paddingLeft: 8 },
      '& > .MuiTextField-root .MuiOutlinedInput-notchedOutline': { border: 0 },
      '& > .MuiButton-root': { padding: '3px 8px', color: c.tint, background: 'none' }
    },
    '.mt-gallery': { background: c.photos },
    '.mt-day.mt-day': { paddingLeft: 6, '& .MuiTypography-root': { fontWeight: 600 }, '& .MuiTypography-caption': { fontWeight: 400 } },
    'div.mt-tile[data-selected="true"]::after': { backgroundImage: pickedMark(c.tint, false), filter: 'drop-shadow(0 0 2px rgba(0,0,0,.3))' },

    '.mt-sidebar.mt-sidebar': { background: c.cell, borderColor: c.barLine },
    // The line under a row starts where its text does.
    '.mt-row.mt-row': {
      minHeight: 36, borderRadius: 0, color: c.ink, background: 'none', fontSize: 14, fontWeight: 400, position: 'relative',
      '& .MuiTypography-root': { fontWeight: 'inherit' },
      '&::after': { content: '""', position: 'absolute', left: 12, right: 0, bottom: 0, height: '1px', background: c.line, opacity: 0.6 },
      '@media (hover: hover)': { '&:hover': { background: c.hover } },
      '&:active, &.mt-on, &.mt-on:hover': { background: c.pressed },
      '& .MuiIconButton-root': { color: c.tint }
    },
    '.mt-folder.mt-folder': { color: c.folder },

    '.mt-panel.mt-panel': { background: c.ground, borderColor: c.barLine },

    '.MuiDialogContent-root > .MuiTypography-subtitle2, .MuiDialogContent-root > .MuiBox-root > .MuiBox-root > .MuiTypography-subtitle2': { color: c.soft, fontSize: 13, fontWeight: 400, textTransform: 'uppercase' },

    '.mt-tabbar.mt-tabbar': {
      ...glass, borderTop: `1px solid ${c.barLine}`,
      '& .MuiTab-root.MuiTab-root.MuiTab-root': { color: c.tabs, fontWeight: 500, '&.Mui-selected': { color: c.tint } }
    },

    // One photo: on white with its bars, and on black when it has the whole screen.
    '.mt-viewer.mt-viewer': { background: dark ? '#000' : '#fff', '&:fullscreen': { background: '#000' } },
    '.mt-viewer-bar.mt-viewer-bar': {
      ...glass, paddingTop: 6, paddingBottom: 6, borderBottom: `1px solid ${c.barLine}`,
      '& > .MuiTypography-body2': { color: c.ink, fontWeight: 600, '& .MuiTypography-caption': { color: c.soft, fontWeight: 400 } },
      // A pressed one, as the heart of a favorite, has a colour of its own.
      '& .MuiIconButton-root:not([aria-pressed="true"])': { color: c.tint, '&.Mui-disabled': { opacity: 0.3 } },
      '& > .MuiTypography-caption': { color: c.soft }
    },
    '.mt-viewer-bar .MuiChip-root.MuiChip-root': { color: c.ink, background: c.token, '& .MuiChip-icon': { color: `${c.soft} !important` } }
  }

  return {
    palette: {
      mode: dark ? 'dark' : 'light',
      primary: { main: c.tint, contrastText: '#fff' },
      secondary: { main: dark ? '#5e5ce6' : '#5856d6' },
      error: { main: c.red, contrastText: '#fff' },
      warning: { main: c.orange },
      success: { main: dark ? '#30d158' : '#248a3d' },
      info: { main: dark ? '#64a8c8' : '#2f7fa3', contrastText: '#fff' },
      background: { default: c.ground, paper: c.cell },
      text: { primary: c.ink, secondary: c.soft },
      divider: c.line
    },
    shape: { borderRadius: 5 },
    typography: {
      fontFamily: '-apple-system, "SF Pro Text", "Helvetica Neue", "Inter", "Segoe UI", Arial, sans-serif',
      button: { textTransform: 'none', fontWeight: 400, letterSpacing: 0 },
      h6: { fontWeight: 600 }
    },
    components: {
      MuiCssBaseline: { styleOverrides: globals as never },
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
      MuiCard: { styleOverrides: { root: { border: 0, borderRadius: 4, boxShadow: 'none' } } },
      MuiButton: {
        styleOverrides: {
          root: { lineHeight: 1.4, fontSize: 15, '&:hover': { backgroundColor: c.hover }, '&:active': { opacity: 0.3 } },
          sizeSmall: { fontSize: 14 },
          contained: { fontWeight: 600, borderRadius: 8, '&:active': { opacity: 0.6 } },
          outlined: { borderColor: 'currentColor', '&:hover': { borderColor: 'currentColor' } }
        }
      },
      MuiIconButton: { styleOverrides: { root: { '&:active': { opacity: 0.3 } } } },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            backgroundColor: c.field,
            '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: c.fieldLine },
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderWidth: 1, borderColor: c.tint }
          },
          notchedOutline: { borderColor: c.fieldLine }
        }
      },
      MuiInputLabel: { styleOverrides: { root: { '&.MuiInputLabel-outlined': { color: c.soft, fontSize: 13 } } } },
      // What is chosen reads as a link with a small arrow, with no box around it.
      MuiSelect: {
        styleOverrides: {
          root: { backgroundColor: 'transparent', '& .MuiOutlinedInput-notchedOutline': { border: 0 } },
          select: { '&&': { minHeight: 0, padding: '5px 26px 5px 6px' }, color: c.tint, '&:focus': { backgroundColor: 'transparent' } },
          icon: { '&&': { right: 2, color: c.tint } }
        }
      },
      MuiTabs: { styleOverrides: { root: { '&&': { background: c.bar, borderColor: c.barLine } }, flexContainer: { border: `1px solid ${c.tint}`, borderRadius: 5 } } },
      MuiTab: {
        styleOverrides: {
          root: {
            color: c.tint, fontWeight: 400, opacity: 1, '& + &': { borderLeftColor: c.tint },
            '&.Mui-selected': { color: '#fff', background: c.tint }
          }
        }
      },
      MuiToggleButton: {
        styleOverrides: {
          root: { borderColor: c.tint, color: c.tint, fontWeight: 400, '&&.Mui-selected, &&.Mui-selected:hover': { color: '#fff', background: c.tint } }
        }
      },
      MuiDialog: { styleOverrides: { paper: { borderRadius: 13, background: c.ground, boxShadow: '0 0 60px rgba(0,0,0,.35)' }, paperFullScreen: { borderRadius: 0 } } },
      MuiDialogTitle: { styleOverrides: { root: { ...glass, borderBottom: `1px solid ${c.barLine}`, fontSize: 17, fontWeight: 600 } } },
      MuiDialogActions: { styleOverrides: { root: { ...glass, borderTop: `1px solid ${c.barLine}`, padding: '6px 10px' } } },
      MuiPopover: { styleOverrides: { paper: { borderRadius: 13, boxShadow: '0 0 60px rgba(0,0,0,.3)', '& .MuiList-root': { padding: 0 } } } },
      MuiMenuItem: {
        styleOverrides: {
          root: {
            minHeight: 40, fontSize: 15, borderBottom: `1px solid ${c.line}`, '&:last-of-type': { borderBottom: 0 },
            '&:hover': { backgroundColor: c.hover }, '&:active': { backgroundColor: c.pressed },
            '&.Mui-selected, &.Mui-selected:hover': { color: c.tint, backgroundColor: 'transparent', fontWeight: 600 }
          }
        }
      },
      MuiAutocomplete: {
        styleOverrides: {
          paper: { borderRadius: 10, boxShadow: '0 4px 30px rgba(0,0,0,.25)', border: `1px solid ${c.line}` },
          option: { '&&': { borderBottom: `1px solid ${c.line}` } }
        }
      },
      MuiChip: { styleOverrides: { root: { borderRadius: 6 }, filled: { '&.MuiChip-colorDefault': { backgroundColor: c.token } } } },
      MuiSwitch: {
        styleOverrides: {
          root: {
            '&&': { width: 51, height: 31 },
            '& .MuiSwitch-switchBase.MuiSwitch-switchBase': {
              padding: 2, '&.Mui-checked': { transform: 'translateX(20px)' },
              '&.Mui-checked + .MuiSwitch-track': { opacity: 1, borderColor: c.green, background: c.green },
              '&.Mui-disabled + .MuiSwitch-track': { opacity: 0.5 }
            },
            '& .MuiSwitch-thumb.MuiSwitch-thumb': { width: 27, height: 27, backgroundColor: '#fff', boxShadow: '0 2px 5px rgba(0,0,0,.35), 0 0 1px rgba(0,0,0,.4)' },
            '& .MuiSwitch-track': { boxSizing: 'border-box', height: 31, opacity: 1, border: `2px solid ${c.switchOff}`, borderRadius: 16, background: c.switchFace }
          }
        }
      },
      MuiSlider: {
        styleOverrides: {
          root: { '&&': { height: 2 } },
          rail: { opacity: 1, backgroundColor: c.faint },
          track: { border: 0 },
          thumb: { '&&': { width: 26, height: 26 }, backgroundColor: '#fff', boxShadow: '0 2px 6px rgba(0,0,0,.3), 0 0 1px rgba(0,0,0,.4)' }
        }
      },
      MuiLinearProgress: { styleOverrides: { root: { '&&': { height: 3 }, backgroundColor: c.faint } } },
      MuiSnackbarContent: { styleOverrides: { root: { borderRadius: 13, color: '#fff', backgroundColor: 'rgba(40,40,42,.94)' } } },
      MuiTooltip: { styleOverrides: { tooltip: { borderRadius: 8, color: '#fff', backgroundColor: 'rgba(40,40,42,.94)' } } }
    }
  }
}
