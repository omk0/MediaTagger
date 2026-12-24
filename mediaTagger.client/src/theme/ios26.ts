import { ThemeOptions } from '@mui/material'
import { pickedMark } from './shared'

/*
 * iOS 26 and later: panes of Liquid Glass that float over the content, and shapes that are round
 * all the way. The panes that lie on photos are GlassLens, which also bends what is under them;
 * the rest, mostly on plain ground, are only frosted here.
 */
function palette(dark: boolean) {
  return dark ? {
    tint: '#0091ff', lit: '#5cbcff', ground: '#000', side: 'rgba(36,36,38,.92)', cell: '#1c1c1e', line: 'rgba(84,84,88,.6)',
    ink: '#fff', soft: '#a0a0a8', fill: 'rgba(120,120,128,.3)', hover: 'rgba(255,255,255,.08)',
    glass: 'rgba(28,28,30,.62)', sheet: 'rgba(36,36,38,.8)', solid: '#242426',
    rim: 'inset 0 0 0 .5px rgba(255,255,255,.22), inset 1px 1px 1px -.5px rgba(255,255,255,.5), inset -1px -1px 1px -.5px rgba(255,255,255,.3)',
    shadow: '0 8px 30px rgba(0,0,0,.45)', chosen: 'rgba(255,255,255,.17)', segment: '#636366',
    green: '#30d158', red: '#ff4245', orange: '#ff9230', off: 'rgba(120,120,128,.4)'
  } : {
    tint: '#0088ff', lit: '#0074e0', ground: '#f2f2f7', side: 'rgba(247,247,250,.92)', cell: '#fff', line: 'rgba(60,60,67,.18)',
    ink: '#000', soft: '#6c6c72', fill: 'rgba(120,120,128,.14)', hover: 'rgba(0,0,0,.05)',
    glass: 'rgba(255,255,255,.7)', sheet: 'rgba(246,246,250,.8)', solid: '#f6f6fa',
    rim: 'inset 0 0 0 .5px rgba(255,255,255,.7), inset 1px 1px 1px -.5px #fff, inset -1px -1px 1px -.5px rgba(255,255,255,.9)',
    shadow: '0 8px 30px rgba(0,0,0,.16), 0 0 1px rgba(0,0,0,.25)', chosen: 'rgba(110,110,120,.2)', segment: '#fff',
    green: '#34c759', red: '#ff383c', orange: '#b85c00', off: 'rgba(120,120,128,.25)'
  }
}

export function ios26Theme(dark: boolean): ThemeOptions {
  const c = palette(dark)
  const frosted = {
    background: c.sheet, WebkitBackdropFilter: 'blur(30px) saturate(1.8)', backdropFilter: 'blur(30px) saturate(1.8)',
    boxShadow: `${c.rim}, ${c.shadow}`,
    '@media (prefers-reduced-transparency: reduce)': { background: c.solid }
  }
  const pane = { margin: 8, border: 0, borderRadius: 26 }

  const globals = {
    body: { backgroundColor: dark ? '#000' : '#fff' },
    '.mt-app.mt-app': { background: dark ? '#000' : '#fff' },
    '.mt-gate': { background: c.ground },

    '.mt-lens': {
      position: 'absolute', inset: 0, zIndex: -1, borderRadius: 'inherit', pointerEvents: 'none', background: c.glass,
      WebkitBackdropFilter: 'blur(14px) saturate(1.8)', backdropFilter: 'blur(14px) saturate(1.8)', boxShadow: `${c.rim}, ${c.shadow}`,
      '@media (prefers-reduced-transparency: reduce)': { background: c.solid }
    },

    // The title is large and stands on the left; there is no bar behind it.
    '.mt-nav.mt-nav': { height: 54, padding: '0 10px', background: 'none', border: 0 },
    '.mt-nav .mt-nav-title': { textAlign: 'left', fontSize: 26, fontWeight: 700, letterSpacing: '-.01em', lineHeight: '54px' },
    '.mt-nav .mt-nav-title:only-child': { padding: '0 8px' },
    '.mt-nav .mt-nav-title:last-child:not(:only-child)': { padding: '0 8px' },
    '.mt-sidebar .mt-nav .mt-nav-title': { fontSize: 20, padding: '0 6px' },
    '.mt-nav .MuiIconButton-root.MuiIconButton-root': { width: 38, height: 38, color: c.ink, background: c.fill },

    '.mt-sidebar.mt-sidebar': {
      ...pane, background: c.side, boxShadow: `${c.rim}, ${c.shadow}`, overflow: 'hidden',
      '&.MuiDrawer-paper': { ...frosted, height: 'calc(100% - 16px)' }
    },
    '.mt-row.mt-row': {
      minHeight: 36, borderRadius: 12, color: c.ink, background: 'none', fontSize: 14, fontWeight: 400,
      '& .MuiTypography-root': { fontWeight: 'inherit' },
      '@media (hover: hover)': { '&:hover': { background: c.hover } },
      '&:active, &.mt-on, &.mt-on:hover': { background: c.fill },
      '&.mt-on': { fontWeight: 600 },
      '& .MuiIconButton-root': { color: c.tint }
    },
    // The tree goes edge to edge; its rows are pills and need some air.
    'div.mt-row.mt-row': { marginLeft: 8, marginRight: 8 },
    '.mt-folder.mt-folder': { color: c.tint },

    '.mt-panel.mt-panel': {
      ...pane, background: c.side, boxShadow: `${c.rim}, ${c.shadow}`,
      '&.MuiDrawer-paper': { ...frosted, height: 'calc(100% - 16px)' },
      // On a phone it is a page of its own.
      '@media (max-width: 599.95px)': { '&, &.MuiDrawer-paper': { margin: 0, height: '100%', borderRadius: 0, background: c.ground, boxShadow: 'none' } }
    },
    '.mt-panel .MuiDivider-root': { borderColor: 'transparent' },

    '.mt-gallery': { background: dark ? '#000' : '#fff' },
    '.mt-day.mt-day': { paddingLeft: 8, '& .MuiTypography-root': { fontSize: 16, fontWeight: 700 }, '& .MuiTypography-caption': { fontSize: 12, fontWeight: 400 } },
    'div.mt-tile[data-selected="true"]::after': { backgroundImage: pickedMark(c.tint, false), filter: 'drop-shadow(0 0 2px rgba(0,0,0,.3))' },

    // Search and tabs float over the bottom of the page: side by side, or on a narrow one search above.
    '.mt-float': {
      // Over the map, whose own parts go up to 1000, and under drawers and dialogs, from 1200.
      position: 'absolute', left: 0, bottom: 0, zIndex: 1100, padding: '0 10px 12px', pointerEvents: 'none',
      display: 'flex', flexWrap: 'wrap-reverse', justifyContent: 'center', gap: 8, transition: 'right .2s',
      '& > *': { pointerEvents: 'auto' }
    },
    '.mt-float-search': { position: 'relative', zIndex: 0, flex: '1 1 340px', maxWidth: 480, height: 62, borderRadius: 31 },
    '.mt-search.mt-search': {
      height: '100%', padding: '0 10px 0 6px', border: 0, gap: 4,
      '& > .MuiTextField-root .MuiOutlinedInput-root': { background: 'none', paddingLeft: 12 },
      '& > .MuiTextField-root input::placeholder': { color: c.ink, opacity: 0.6 },
      '& > .MuiIconButton-root': { width: 36, height: 36, color: c.ink },
      '& > .MuiButton-root': { height: 42, marginLeft: 4, alignSelf: 'center', flexShrink: 0 }
    },
    '.mt-tabbar': {
      position: 'relative', left: 'auto', right: 'auto', bottom: 'auto', zIndex: 0, minWidth: 0, maxWidth: '100%', height: 62, padding: 4, borderRadius: 31,
      '& .MuiTab-root.MuiTab-root.MuiTab-root': {
        // Narrower on a tablet, beside the open tags panel.
        width: 78, flexShrink: 1, margin: 0, color: c.ink, fontWeight: 500, zIndex: 1, '&.Mui-selected': { color: c.lit, fontWeight: 600 }
      },
      '& .MuiTab-root .MuiTab-iconWrapper': { fontSize: 26 },
      '& .MuiTabs-root.MuiTabs-root': { background: 'none' },
      '& .MuiTabs-indicator': {
        top: 0, bottom: 0, height: 'auto', borderRadius: 27, background: c.chosen, boxShadow: 'none',
        transition: 'left .45s cubic-bezier(.3,1.35,.5,1), width .45s cubic-bezier(.3,1.35,.5,1)'
      },
      '@media (max-width: 599.95px)': { flex: '1 0 100%', '& .MuiTab-root.MuiTab-root.MuiTab-root': { width: 'auto', margin: 0 } }
    },
    // What scrolls under the glass can be scrolled clear of it.
    '.mt-scroll.mt-scroll': { paddingBottom: 90 },
    // On a phone the search of the gallery is a second row there.
    '@media (max-width: 599.95px)': { '.mt-gallery .mt-scroll.mt-scroll': { paddingBottom: 156 } },
    '.leaflet-bottom.leaflet-bottom': { bottom: 78 },
    '.MuiDialog-root .leaflet-bottom.leaflet-bottom': { bottom: 0 },

    '.mt-viewer.mt-viewer': { background: dark ? '#000' : '#fff', '&:fullscreen': { background: '#000' } },
    '.mt-viewer-bar.mt-viewer-bar': {
      top: 8, left: 8, right: 8, padding: '6px 10px 6px 18px', borderRadius: 26, background: 'none',
      '& > .MuiTypography-body2': { color: c.ink, fontWeight: 600, '& .MuiTypography-caption': { color: c.soft, fontWeight: 400 } },
      '& .MuiIconButton-root:not([aria-pressed="true"])': { color: c.ink, '&.Mui-disabled': { opacity: 0.3 } },
      '& > .MuiTypography-caption': { color: c.soft }
    },
    '.mt-viewer-bar .MuiChip-root.MuiChip-root': { height: 24, color: c.ink, background: c.fill, '& .MuiChip-icon': { color: `${c.ink} !important` } },
    '.mt-step.mt-step, .mt-step.mt-step:hover': { color: c.ink, background: 'none' },
    '.MuiDialogContent-root > .MuiTypography-subtitle2, .MuiDialogContent-root > .MuiBox-root > .MuiBox-root > .MuiTypography-subtitle2': { fontSize: 17, fontWeight: 700 },

    '@media (prefers-reduced-motion: reduce)': { '.mt-tabbar.mt-tabbar .MuiTabs-indicator, .MuiTabs-indicator': { transition: 'none' } }
  }

  return {
    palette: {
      mode: dark ? 'dark' : 'light',
      primary: { main: c.tint, contrastText: '#fff' },
      secondary: { main: dark ? '#6d7cff' : '#6155f5' },
      error: { main: c.red, contrastText: '#fff' },
      warning: { main: c.orange },
      success: { main: dark ? '#30d158' : '#1f8a3b' },
      info: { main: dark ? '#4fa9c9' : '#2b7f9e', contrastText: '#fff' },
      background: { default: c.ground, paper: c.cell },
      text: { primary: c.ink, secondary: c.soft },
      divider: c.line
    },
    shape: { borderRadius: 10 },
    typography: {
      fontFamily: '-apple-system, "SF Pro Text", "Helvetica Neue", "Inter", "Segoe UI", Arial, sans-serif',
      button: { textTransform: 'none', fontWeight: 500, letterSpacing: 0 },
      h6: { fontWeight: 700 }
    },
    components: {
      MuiCssBaseline: { styleOverrides: globals as never },
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' }, outlined: { borderRadius: 20, border: 0 } } },
      MuiCard: { styleOverrides: { root: { border: 0, borderRadius: 20, boxShadow: 'none' } } },
      MuiBackdrop: { styleOverrides: { root: { backgroundColor: 'rgba(0,0,0,.25)' }, invisible: { backgroundColor: 'transparent' } } },
      MuiButton: {
        styleOverrides: {
          root: { borderRadius: 99, padding: '7px 16px', lineHeight: 1.4, fontSize: 15, transition: 'transform .2s, background .2s', '&:active': { transform: 'scale(.96)' } },
          sizeSmall: { padding: '4px 12px', fontSize: 14 },
          text: { '&:hover': { backgroundColor: c.hover } },
          outlined: { border: 0, background: c.fill, '&:hover': { border: 0, background: c.fill, filter: 'brightness(.95)' }, '&.Mui-disabled': { border: 0 } },
          // Glass with a colour in it.
          contained: { fontWeight: 600, boxShadow: 'inset 0 1px 1px rgba(255,255,255,.45), inset 0 -1px 1px rgba(255,255,255,.2)', '&:hover': { boxShadow: 'inset 0 1px 1px rgba(255,255,255,.45)', filter: 'brightness(1.06)' } }
        }
      },
      MuiIconButton: { styleOverrides: { root: { transition: 'transform .2s, background .2s', '&:active': { transform: 'scale(.92)' } } } },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 14, backgroundColor: c.fill,
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderWidth: 1, borderColor: c.tint }
          },
          notchedOutline: { borderColor: 'transparent !important' }
        }
      },
      MuiInputLabel: { styleOverrides: { root: { '&.MuiInputLabel-outlined': { color: c.soft, fontSize: 13, fontWeight: 600, paddingLeft: 4 } } } },
      MuiSelect: {
        styleOverrides: {
          select: { '&&': { minHeight: 0, padding: '6px 28px 6px 14px' }, fontWeight: 500, '&:focus': { borderRadius: 14, backgroundColor: 'transparent' } },
          icon: { '&&': { right: 8, color: c.soft } }
        }
      },
      MuiTabs: {
        styleOverrides: {
          root: { '&&': { border: 0, padding: '4px 12px 8px' } },
          flexContainer: { borderRadius: 99, background: c.fill },
          indicator: {
            display: 'block', top: 2, bottom: 2, height: 'auto', borderRadius: 99, background: c.segment, boxShadow: '0 2px 8px rgba(0,0,0,.14)',
            transition: 'left .35s cubic-bezier(.3,1.2,.5,1), width .35s'
          }
        }
      },
      MuiTab: { styleOverrides: { root: { '&&': { minHeight: 36 }, '& + &': { borderLeft: 0 }, zIndex: 1, color: c.ink, fontWeight: 500, opacity: 1, '&.Mui-selected': { color: c.ink, fontWeight: 600 } } } },
      MuiToggleButtonGroup: { styleOverrides: { root: { borderRadius: 99, padding: 2, background: c.fill } } },
      MuiToggleButton: { styleOverrides: { root: { '&&': { border: 0, borderRadius: 99 }, color: c.ink, '&&.Mui-selected, &&.Mui-selected:hover': { background: c.segment, boxShadow: '0 1px 4px rgba(0,0,0,.15)' } } } },
      MuiDialog: { styleOverrides: { paper: { ...frosted, borderRadius: 32 }, paperFullScreen: { borderRadius: 0, background: c.ground } } },
      MuiDialogTitle: { styleOverrides: { root: { paddingTop: 18, fontSize: 17, fontWeight: 600 } } },
      MuiDialogContent: { styleOverrides: { root: { paddingLeft: 22, paddingRight: 22 } } },
      MuiDialogActions: { styleOverrides: { root: { padding: '10px 16px 16px', '& .MuiButton-text': { background: c.fill } } } },
      MuiPopover: { styleOverrides: { paper: { ...frosted, borderRadius: 24, '& .MuiList-root': { padding: 6 } } } },
      MuiMenuItem: {
        styleOverrides: {
          root: {
            minHeight: 38, borderRadius: 18, fontSize: 15, '&:hover, &.Mui-focusVisible': { backgroundColor: c.fill },
            '&.Mui-selected, &.Mui-selected:hover': { color: c.tint, backgroundColor: 'transparent', fontWeight: 600 }
          }
        }
      },
      MuiAutocomplete: {
        styleOverrides: {
          paper: { ...frosted, borderRadius: 20 }, listbox: { padding: 6 },
          option: { '&&': { borderRadius: 14 } }
        }
      },
      MuiChip: { styleOverrides: { filled: { '&.MuiChip-colorDefault': { backgroundColor: c.fill } } } },
      // Wider than it was, with a thumb that is a capsule too.
      MuiSwitch: {
        styleOverrides: {
          root: {
            '&&': { width: 60, height: 28 },
            '& .MuiSwitch-switchBase.MuiSwitch-switchBase': {
              padding: 2, '&.Mui-checked': { transform: 'translateX(18px)' },
              '&.Mui-checked + .MuiSwitch-track': { opacity: 1, background: c.green },
              '&.Mui-disabled + .MuiSwitch-track': { opacity: 0.5 }
            },
            '& .MuiSwitch-thumb.MuiSwitch-thumb': { width: 38, height: 24, borderRadius: 12, backgroundColor: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,.2)' },
            '& .MuiSwitch-track': { height: 28, opacity: 1, borderRadius: 14, background: c.off }
          }
        }
      },
      MuiSlider: {
        styleOverrides: {
          root: { '&&': { height: 6 } },
          rail: { opacity: 1, backgroundColor: c.off },
          track: { border: 0 },
          thumb: { '&&': { width: 36, height: 24 }, borderRadius: 12, backgroundColor: '#fff', boxShadow: '0 1px 6px rgba(0,0,0,.25)', '&::before': { boxShadow: 'none' } }
        }
      },
      MuiLinearProgress: { styleOverrides: { root: { '&&': { height: 6, borderRadius: 3 }, backgroundColor: c.off }, bar: { borderRadius: 3 } } },
      MuiAlert: { styleOverrides: { root: { borderRadius: 18 } } },
      MuiSnackbarContent: { styleOverrides: { root: { ...frosted, borderRadius: 24, color: c.ink } } },
      MuiTooltip: { styleOverrides: { tooltip: { ...frosted, borderRadius: 12, padding: '5px 10px', color: c.ink } } }
    }
  }
}
