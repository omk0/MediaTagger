import { SvgIcon, ThemeOptions } from '@mui/material'
import { AppleLook } from '../utils/look'
import { down } from './shared'

/*
 * With a mouse and a window to work in, each iOS look turns into the Mac of its years: OS X 10.8
 * for iOS 6, macOS 11 to 15 for iOS 7 to 18, macOS 26 for iOS 26. These go over the themes of
 * the phones and change what Apple's guidelines ask of a Mac:
 *
 * - the views are listed in the sidebar, and nothing to press lies along the bottom of the window,
 *   which people often have off the screen;
 * - the toolbar has the title at the leading edge and the search field at the trailing one;
 * - text is 13 points, controls are dense, checkboxes square, and a pop-up button has two arrows;
 * - a sheet has its title and buttons in the sheet itself, not in bars of their own.
 */

const chevrons = 'M7.5 9.8L12 5.3l4.5 4.5M7.5 14.2l4.5 4.5 4.5-4.5'
const UpDown = (props: object) => (
  <SvgIcon {...props}><path d={chevrons} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></SvgIcon>
)
const TICK = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M5.5 12.8l4.3 4.4 8.7-10.4' fill='none' stroke='%23fff' stroke-width='3.4'/%3E%3C/svg%3E")`

interface Colours {
  tint: string
  /** What a row under the pointer in a menu turns to. */
  menuHover: string
  ink: string
  soft: string
  line: string
  outline: string
  scroll: string
}

/** The same in all three. */
function common(c: Colours): ThemeOptions {
  const pointed = {
    color: '#fff', background: c.menuHover,
    '& .MuiSvgIcon-root, & .MuiTypography-root': { color: '#fff' }
  }
  const globals = {
    // The thin ones that keep out of the way.
    '*': { scrollbarWidth: 'thin', scrollbarColor: `${c.scroll} transparent` },

    '.mt-nav .mt-nav-title': { flex: '1 1 0', textAlign: 'left', fontSize: 15, fontWeight: 700, letterSpacing: 0, padding: '0 10px' },
    '.mt-nav .mt-nav-title:only-child': { padding: '0 10px' },
    '.mt-nav .mt-nav-title:last-child:not(:only-child)': { padding: '0 10px' },
    // No window is titled with the name of its app. The gear stays, at the far end.
    '.mt-sidebar .mt-nav': { justifyContent: 'flex-end' },
    '.mt-sidebar .mt-nav .mt-nav-title': { display: 'none' },
    '.mt-nav .MuiIconButton-root.MuiIconButton-root': { width: 28, height: 28, padding: 0, flexShrink: 0 },

    // Return starts a search, so the field has no button beside it.
    '.mt-search.mt-search': {
      flex: '0 1 330px', minWidth: 0, height: 'auto', padding: 0, border: 0, gap: 2, background: 'none',
      '& > .MuiButton-root': { display: 'none' }
    },

    '.mt-heading': { padding: '10px 10px 3px', fontSize: 11, lineHeight: '14px', fontWeight: 600, color: c.soft },
    '.mt-views': { padding: '0 8px' },
    '.mt-row.mt-row': {
      minHeight: 26, padding: '2px 8px', border: 0, borderBottom: 0, background: 'none', boxShadow: 'none', fontSize: 13, fontWeight: 400, lineHeight: 1.2,
      '&::after': { display: 'none' },
      '& .MuiTypography-root': { fontSize: 13 },
      '& .MuiButton-startIcon': { margin: '0 7px 0 0', '& > *:nth-of-type(1)': { fontSize: 17 } }
    },

    // What is picked gets a frame, as a Mac has no finger to cover it.
    'div.mt-tile[data-selected="true"]::before': { background: 'none', boxShadow: `inset 0 0 0 3px ${c.tint}, inset 0 0 0 4px rgba(255,255,255,.7)`, borderRadius: 'inherit' },
    'div.mt-tile[data-selected="true"]::after': { display: 'none' },
    '.mt-panel .MuiFormControl-root ~ .MuiIconButton-root, .mt-panel .MuiAutocomplete-root ~ span > .MuiIconButton-root': { marginTop: 20 },
    '.MuiDialogContent-root > .MuiTypography-subtitle2, .MuiDialogContent-root > .MuiBox-root > .MuiBox-root > .MuiTypography-subtitle2': {
      color: c.ink, fontSize: 13, fontWeight: 700, textTransform: 'none'
    }
  }

  return {
    components: {
      MuiCssBaseline: { styleOverrides: globals as never },
      MuiDialogTitle: { styleOverrides: { root: { padding: '18px 20px 6px', border: 0, background: 'none', boxShadow: 'none', textAlign: 'left', fontSize: 13, fontWeight: 700, WebkitBackdropFilter: 'none', backdropFilter: 'none' } } },
      MuiDialogContent: { styleOverrides: { root: { paddingLeft: 20, paddingRight: 20, '.MuiDialogTitle-root + &': { paddingTop: 8 } } } },
      MuiDialogActions: { styleOverrides: { root: { padding: '12px 20px 18px', border: 0, background: 'none', boxShadow: 'none', WebkitBackdropFilter: 'none', backdropFilter: 'none', '& .MuiButton-root': { minWidth: 76 } } } },
      MuiInputLabel: { styleOverrides: { root: { '&.MuiInputLabel-outlined': { fontSize: 11, marginBottom: 3 } } } },
      MuiInputBase: { styleOverrides: { root: { fontSize: 13 }, input: { fontSize: 13 } } },
      MuiOutlinedInput: { styleOverrides: { input: { padding: '4px 8px' }, multiline: { padding: 0 } } },
      MuiSelect: {
        defaultProps: { IconComponent: UpDown },
        styleOverrides: { icon: { '&&': { fontSize: 16, right: 4, top: 'calc(50% - 8px)', transform: 'none' } } }
      },
      // As wide as its names need, in the middle: the row of tabs over a tab view.
      MuiTabs: { styleOverrides: { root: { '&&': { padding: '8px 12px' } }, scroller: { '&&': { flex: '0 1 auto', width: 'auto', margin: '0 auto' } } } },
      MuiTab: { styleOverrides: { root: { '&&': { minWidth: 96, minHeight: 24, flexGrow: 0, flexShrink: 1, padding: '2px 14px', fontSize: 13, '& .MuiTab-iconWrapper': { display: 'none' } } } } },
      MuiMenuItem: {
        styleOverrides: {
          root: {
            position: 'relative', minHeight: 24, padding: '3px 12px 3px 24px', border: 0, fontSize: '13px !important', fontWeight: 400,
            '&:hover, &.Mui-focusVisible': pointed,
            '&.Mui-selected': { color: c.ink, background: 'none', fontWeight: 400 },
            '&.Mui-selected:hover, &.Mui-selected.Mui-focusVisible': pointed,
            // The one in force is ticked, not coloured.
            '&.Mui-selected::before': { content: '"✓"', position: 'absolute', left: 8, fontWeight: 600 },
            '& .MuiSvgIcon-root': { fontSize: 16 }
          }
        }
      },
      MuiAutocomplete: { styleOverrides: { inputRoot: { '&&&&': { padding: '2px 6px', '& .MuiAutocomplete-input': { padding: '2px 4px' } } }, option: { '&&': { minHeight: 24, padding: '3px 10px', border: 0, fontSize: 13, fontWeight: 400, '&.Mui-focused': pointed } } } },
      MuiChip: { styleOverrides: { root: { fontSize: 12 }, sizeSmall: { height: 20, fontSize: 12 } } },
      MuiTooltip: { styleOverrides: { tooltip: { fontSize: 11, fontWeight: 400, padding: '3px 7px' } } },
      MuiToggleButton: { styleOverrides: { root: { padding: '2px 10px', fontSize: 13 } } }
    }
  }
}

/** OS X 10.8: the window's frame is one piece of brushed grey, and the sidebar is blue. */
function mountainLion(dark: boolean): ThemeOptions[] {
  const c = dark ? {
    frame: down('#565656', '#3a3a3a'), frameLine: '#111', frameText: '#ddd', frameEtch: '0 -1px 0 rgba(0,0,0,.6)',
    window: '#2d2d2d', content: '#1f1f1f', side: '#33363b', sideLine: '#111', heading: '#8e97a3', headingEtch: '0 1px 0 rgba(0,0,0,.6)',
    button: down('#6a6a6a', '#4a4a4a'), buttonLine: '#1a1a1a', ink: '#e8e8e8', soft: '#a5a5a5', line: '#444', field: '#1a1a1a', fieldLine: '#555',
    menu: 'rgba(50,50,50,.97)', scroll: 'rgba(255,255,255,.35)', folder: '#9aa7b6'
  } : {
    frame: down('#ececec', '#b9b9b9'), frameLine: '#8b8b8b', frameText: '#3c3c3c', frameEtch: '0 1px 0 rgba(255,255,255,.7)',
    window: '#ededed', content: '#fff', side: down('#e5eaf0', '#d2dae3'), sideLine: '#a5a5a5', heading: '#707e8c', headingEtch: '0 1px 0 rgba(255,255,255,.8)',
    button: down('#fff', '#f3f3f3 50%', '#e6e6e6'), buttonLine: '#a0a0a0', ink: '#000', soft: '#5f5f5f', line: '#c6c6c6', field: '#fff', fieldLine: '#a8a8a8',
    menu: 'rgba(255,255,255,.97)', scroll: 'rgba(0,0,0,.4)', folder: '#6f8197'
  }
  const DEFAULT_BUTTON = dark ? down('#6c9bd0', '#3a6fb0') : down('#cfe6fb', '#8fc3f5 50%', '#6cb0f2 50%', '#a9dbff')
  const DEFAULT_INK = dark ? '#fff' : '#000'
  const CHOSEN = down('#6aa5e0', '#2a6fc4')
  const push = {
    minHeight: 21, padding: '1px 12px', borderRadius: 4, border: `1px solid ${c.buttonLine}`, color: c.ink, background: c.button,
    boxShadow: dark ? 'none' : '0 1px 1px rgba(0,0,0,.12)', fontSize: 13, fontWeight: 400, textShadow: 'none'
  }
  const frame = { background: c.frame, color: c.frameText, textShadow: c.frameEtch, borderBottom: `1px solid ${c.frameLine}`, boxShadow: 'inset 0 1px 0 rgba(255,255,255,.3)' }
  const WIDE = '@media (min-width: 600px)'

  const globals = {
    body: { backgroundColor: c.window, backgroundImage: 'none' },
    '.mt-app, .mt-gate': { backgroundColor: c.content, backgroundImage: 'none' },
    '.mt-nav.mt-nav': { ...frame, height: 40, padding: '0 8px', '&&': { borderColor: c.frameLine, [WIDE]: { borderColor: c.frameLine } }, [WIDE]: frame },
    '.mt-nav .mt-nav-title': { fontSize: 13, fontWeight: 700, lineHeight: '38px' },
    '.mt-nav .MuiIconButton-root.MuiIconButton-root': { [WIDE]: { color: dark ? '#ccc' : '#5a5a5a' } },
    '.mt-search.mt-search': {
      '& > .MuiTextField-root .MuiOutlinedInput-root': { height: 22, borderRadius: 11, paddingLeft: 7 }
    },
    '.mt-sidebar.mt-sidebar': { background: c.side, borderColor: c.sideLine },
    '.mt-heading': { textTransform: 'uppercase', fontWeight: 700, color: c.heading, textShadow: c.headingEtch, paddingLeft: 8 },
    '.mt-views': { padding: 0 },
    // A row is lit from edge to edge.
    '.mt-row.mt-row': {
      minHeight: 23, paddingLeft: 16, fontWeight: 400, textShadow: 'none',
      '& .MuiButton-startIcon': { color: c.folder },
      '&:active, &.mt-on': { fontWeight: 700, color: '#fff', background: CHOSEN, textShadow: '0 1px 1px rgba(0,0,0,.45)', '& .MuiButton-startIcon': { color: '#fff' } },
      '&.mt-on:hover': { background: CHOSEN }
    },
    '.mt-dim .mt-row.mt-on.mt-on, .mt-dim .mt-row.mt-on.mt-on:hover': { background: down('#a9b6c6', '#8796a9') },
    '.mt-folder.mt-folder': { color: c.folder, filter: 'none' },
    '.mt-panel.mt-panel': { backgroundColor: c.window, backgroundImage: 'none', borderColor: c.sideLine },
    '.mt-day.mt-day': {
      color: c.ink, textShadow: 'none', background: 'none', border: 0, paddingLeft: 12,
      '& .MuiCheckbox-root': { filter: 'none' }, '& .MuiTypography-caption': { opacity: 0.7 }
    },
    'div.mt-tile': { borderRadius: 3, boxShadow: '0 1px 4px rgba(0,0,0,.5)' },
    'div.mt-tile[data-selected="true"]::before': { boxShadow: 'inset 0 0 0 3px #ffc700, inset 0 0 0 4px rgba(0,0,0,.35)' }
  }

  return [common({ tint: '#2a6fc4', menuHover: down('#5b8df7', '#2360ea'), ink: c.ink, soft: c.soft, line: c.line, outline: c.fieldLine, scroll: c.scroll }), {
    palette: { background: { default: c.window, paper: c.content }, text: { primary: c.ink, secondary: c.soft }, divider: c.line },
    components: {
      MuiCssBaseline: { styleOverrides: globals as never },
      MuiPaper: { styleOverrides: { outlined: { background: c.content, borderColor: c.line, borderRadius: 4 } } },
      MuiButton: {
        styleOverrides: {
          root: { lineHeight: 1.35 }, sizeSmall: { fontSize: 12 },
          text: { ...push, '&:hover': { background: c.button }, '&.Mui-disabled': { color: c.ink } },
          outlined: { ...push, '&:hover': { borderColor: c.buttonLine, background: c.button }, '&.Mui-disabled': { borderColor: c.buttonLine, color: c.ink } },
          // The default button is the blue one, with its name in the ink of the others.
          contained: { ...push, color: DEFAULT_INK, borderColor: dark ? '#1a1a1a' : '#5c7ca6', background: DEFAULT_BUTTON, '&:hover, &.Mui-disabled': { color: DEFAULT_INK, background: DEFAULT_BUTTON } },
          containedError: { color: '#fff', borderColor: '#8c1711', '&:hover, &.Mui-disabled': { color: '#fff' } }
        }
      },
      MuiOutlinedInput: { styleOverrides: { root: { borderRadius: 0, color: c.ink, backgroundColor: c.field, colorScheme: dark ? 'dark' : 'light', boxShadow: 'inset 0 1px 2px rgba(0,0,0,.2)', '& .MuiSvgIcon-root': { color: c.soft } }, notchedOutline: { borderColor: c.fieldLine } } },
      MuiSelect: { styleOverrides: { select: { '&&': { padding: '2px 24px 2px 9px', borderRadius: 4 }, color: c.ink, fontWeight: 400, background: c.button, '&:focus': { borderRadius: 4, background: c.button } }, icon: { '&&': { color: c.ink } }, root: { borderRadius: 4 } } },
      MuiTabs: { styleOverrides: { root: { '&&': { background: c.window, borderColor: c.line } }, flexContainer: { borderRadius: 4, borderColor: c.buttonLine, background: c.button } } },
      MuiTab: { styleOverrides: { root: { color: c.ink, fontWeight: 400, '& + &': { borderLeftColor: c.buttonLine }, '&.Mui-selected': { color: DEFAULT_INK, textShadow: 'none', background: DEFAULT_BUTTON } } } },
      MuiToggleButton: { styleOverrides: { root: { color: c.ink, fontWeight: 400, '&&.Mui-selected, &&.Mui-selected:hover': { color: DEFAULT_INK, textShadow: 'none', background: DEFAULT_BUTTON } } } },
      // A sheet comes down from the window's frame and stays joined to it.
      MuiDialog: { styleOverrides: { scrollPaper: { alignItems: 'flex-start' }, paper: { marginTop: 0, border: `1px solid ${c.frameLine}`, borderTop: 0, borderRadius: '0 0 5px 5px', backgroundColor: c.window, backgroundImage: 'none', boxShadow: '0 6px 22px rgba(0,0,0,.55)' }, paperFullScreen: { marginTop: 0, border: 0, borderRadius: 0 } } },
      MuiDialogTitle: { styleOverrides: { root: { color: c.ink, textShadow: 'none', [WIDE]: { background: 'none', color: c.ink, textShadow: 'none' } } } },
      MuiDialogActions: { styleOverrides: { root: { [WIDE]: { background: 'none' }, '& .MuiButton-text': { ...push, '&:hover': { background: c.button, filter: 'none' }, [WIDE]: { borderColor: c.buttonLine, background: c.button, '&:hover': { background: c.button } } }, '& .MuiButton-contained': { height: 'auto', borderRadius: 4, fontSize: 13 } } } },
      MuiBackdrop: { styleOverrides: { root: { backgroundColor: 'rgba(0,0,0,.18)' }, invisible: { backgroundColor: 'transparent' } } },
      MuiPopover: { styleOverrides: { paper: { border: `1px solid ${dark ? '#111' : '#b5b5b5'}`, borderTopColor: dark ? '#111' : '#b5b5b5', borderRadius: 5, backgroundColor: c.menu, boxShadow: '0 5px 14px rgba(0,0,0,.4)', '& .MuiList-root': { padding: '4px 0' } } } },
      MuiMenuItem: { styleOverrides: { root: { '&.Mui-selected, &.Mui-selected:hover, &:active': { textShadow: 'none', '& .MuiSvgIcon-root': { color: 'inherit' }, '& .MuiTypography-root': { color: 'inherit' } } } } },
      // There were no switches on a Mac yet: a setting is a checkbox.
      MuiSwitch: {
        styleOverrides: {
          root: {
            '&&': { width: 14, height: 14 },
            '& .MuiSwitch-switchBase.MuiSwitch-switchBase': { '&.Mui-checked': { transform: 'none', '& .MuiSwitch-thumb': { borderColor: '#3f6ea8', background: `${TICK} center / 14px no-repeat, ${down('#7db9f2', '#2f7bd6')}` } } },
            '& .MuiSwitch-thumb.MuiSwitch-thumb': { boxSizing: 'border-box', width: 14, height: 14, borderRadius: 3, borderColor: c.buttonLine, background: c.button, boxShadow: '0 1px 1px rgba(0,0,0,.15)' },
            '& .MuiSwitch-track.MuiSwitch-track': { display: 'none' }
          }
        }
      },
      MuiChip: { styleOverrides: { root: { borderRadius: 10 } } },
      MuiCard: { styleOverrides: { root: { background: dark ? '#3a3a3a' : '#fff' } } },
      // The yellow note of the time.
      MuiTooltip: { styleOverrides: { tooltip: { border: '1px solid #c9c48f', borderRadius: 0, color: '#000', background: '#ffffc7', boxShadow: '0 2px 5px rgba(0,0,0,.3)' } } }
    }
  }]
}

/** macOS 11 to 15: a sidebar the whole height of the window, and a toolbar that is part of the page. */
function bigSur(dark: boolean): ThemeOptions[] {
  const c = dark ? {
    tint: '#0a84ff', window: '#2a2a2c', content: '#1e1e1e', side: '#323234', ink: 'rgba(255,255,255,.88)', soft: '#a1a1a6', line: '#3d3d40', chosen: 'rgba(255,255,255,.13)', dim: 'rgba(255,255,255,.07)',
    control: '#5a5a5d', controlShadow: 'inset 0 .5px 0 rgba(255,255,255,.18), 0 0 0 .5px rgba(0,0,0,.4), 0 1px 1px rgba(0,0,0,.3)', hover: 'rgba(255,255,255,.08)', field: 'rgba(255,255,255,.07)', strip: 'rgba(255,255,255,.08)', segment: '#636366', menu: 'rgba(44,44,46,.9)', scroll: 'rgba(255,255,255,.3)', off: 'rgba(255,255,255,.2)'
  } : {
    tint: '#007aff', window: '#f5f5f5', content: '#fff', side: '#e9e8eb', ink: 'rgba(0,0,0,.85)', soft: '#6e6e73', line: '#dcdcde', chosen: 'rgba(0,0,0,.1)', dim: 'rgba(0,0,0,.055)',
    control: '#fff', controlShadow: '0 0 0 .5px rgba(0,0,0,.14), 0 1px 1.5px rgba(0,0,0,.18)', hover: 'rgba(0,0,0,.055)', field: '#fff', strip: 'rgba(0,0,0,.06)', segment: '#fff', menu: 'rgba(246,246,246,.92)', scroll: 'rgba(0,0,0,.28)', off: 'rgba(0,0,0,.15)'
  }
  const push = { minHeight: 22, padding: '2px 10px', borderRadius: 5, border: 0, color: c.ink, background: c.control, boxShadow: c.controlShadow, fontSize: 13, fontWeight: 400 }

  const globals = {
    body: { backgroundColor: c.content },
    '.mt-app.mt-app': { background: c.content },
    '.mt-nav.mt-nav': { height: 52, padding: '0 12px', background: c.content, WebkitBackdropFilter: 'none', backdropFilter: 'none', borderBottom: `1px solid ${c.line}` },
    '.mt-nav .mt-nav-title': { lineHeight: '50px' },
    '.mt-sidebar .mt-nav.mt-nav': { background: 'none', borderColor: 'transparent' },
    // An icon in the toolbar has no edge until the pointer is over it.
    '.mt-nav .MuiIconButton-root.MuiIconButton-root': { borderRadius: 6, color: c.soft, '&:hover': { background: c.hover } },
    '.mt-search.mt-search': {
      '& > .MuiTextField-root .MuiOutlinedInput-root': { height: 28, borderRadius: 6, paddingLeft: 8, backgroundColor: c.field },
      '& > .MuiTextField-root .MuiOutlinedInput-notchedOutline': { border: `1px solid ${c.line}` }
    },
    '.mt-sidebar.mt-sidebar': { background: c.side, borderColor: c.line },
    '.mt-row.mt-row': {
      minHeight: 28, borderRadius: 6, '& .MuiButton-startIcon': { color: c.tint },
      '@media (hover: hover)': { '&:hover': { background: 'none' } },
      '&:active, &.mt-on, &.mt-on:hover': { background: c.chosen },
      '& .MuiIconButton-root': { color: c.soft }
    },
    'div.mt-row.mt-row': { marginLeft: 8, marginRight: 8 },
    '.mt-dim .mt-row.mt-on.mt-on, .mt-dim .mt-row.mt-on.mt-on:hover': { background: c.dim },
    '.mt-folder.mt-folder': { color: c.tint },
    '.mt-panel.mt-panel': { background: c.window, borderColor: c.line },
    '.mt-gallery': { background: c.content },
    '.mt-day.mt-day': { paddingLeft: 6, '& .MuiTypography-root': { fontSize: 15, fontWeight: 700 }, '& .MuiTypography-caption': { fontSize: 11 } },
    'div.mt-tile': { borderRadius: 2 },
    '.mt-viewer.mt-viewer': { background: c.content },
    '.mt-viewer-bar.mt-viewer-bar': {
      background: c.content, WebkitBackdropFilter: 'none', backdropFilter: 'none', borderBottom: `1px solid ${c.line}`,
      '& .MuiIconButton-root:not([aria-pressed="true"])': { borderRadius: 6, color: c.soft, '&:hover': { background: c.hover } }
    }
  }

  return [common({ tint: c.tint, menuHover: c.tint, ink: c.ink, soft: c.soft, line: c.line, outline: c.line, scroll: c.scroll }), {
    palette: { background: { default: c.window, paper: dark ? '#2a2a2c' : '#fff' }, text: { primary: c.ink, secondary: c.soft }, divider: c.line },
    components: {
      MuiCssBaseline: { styleOverrides: globals as never },
      MuiButton: {
        styleOverrides: {
          root: { fontSize: 13, '&:active': { opacity: 1, filter: 'brightness(.88)' } }, sizeSmall: { fontSize: 13 },
          text: { ...push, '&:hover': { background: c.control } },
          outlined: { ...push, '&:hover': { border: 0, background: c.control }, '&.Mui-disabled': { border: 0 } },
          contained: { minHeight: 22, padding: '2px 10px', borderRadius: 5, fontSize: 13, fontWeight: 400, boxShadow: '0 1px 1.5px rgba(0,0,0,.2)', '&:active': { opacity: 1 } }
        }
      },
      MuiIconButton: { styleOverrides: { root: { borderRadius: 6, '&:active': { opacity: 0.6 } } } },
      MuiOutlinedInput: { styleOverrides: { root: { borderRadius: 5, backgroundColor: c.field, '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: c.tint, boxShadow: `0 0 0 3px ${c.tint}55` } }, notchedOutline: { borderColor: c.line } } },
      MuiSelect: {
        styleOverrides: {
          root: { borderRadius: 5, background: c.control, boxShadow: c.controlShadow },
          select: { '&&': { padding: '2px 26px 2px 9px' }, color: c.ink },
          // The arrows are on a small square of the accent colour.
          icon: { '&&': { right: 3, borderRadius: 4, color: '#fff', background: c.tint } }
        }
      },
      MuiTabs: { styleOverrides: { root: { '&&': { background: c.content, borderColor: 'transparent' } }, flexContainer: { padding: 1, border: 0, borderRadius: 6, background: c.strip } } },
      MuiTab: { styleOverrides: { root: { '&&': { minHeight: 22 }, color: c.ink, borderRadius: 5, '& + &': { borderLeftColor: 'transparent' }, '&.Mui-selected': { color: c.ink, background: c.segment, boxShadow: '0 1px 2px rgba(0,0,0,.2)' } } } },
      MuiToggleButton: { styleOverrides: { root: { borderColor: c.line, color: c.ink, '&&.Mui-selected, &&.Mui-selected:hover': { color: c.ink, background: c.chosen } } } },
      MuiDialog: { styleOverrides: { paper: { borderRadius: 10, background: c.window, boxShadow: '0 0 0 .5px rgba(0,0,0,.25), 0 16px 50px rgba(0,0,0,.4)' } } },
      MuiBackdrop: { styleOverrides: { root: { backgroundColor: 'rgba(0,0,0,.2)' }, invisible: { backgroundColor: 'transparent' } } },
      MuiPopover: { styleOverrides: { paper: { borderRadius: 6, background: c.menu, WebkitBackdropFilter: 'blur(30px)', backdropFilter: 'blur(30px)', boxShadow: '0 0 0 .5px rgba(0,0,0,.2), 0 8px 24px rgba(0,0,0,.25)', '& .MuiList-root': { padding: 5 } } } },
      MuiMenuItem: { styleOverrides: { root: { borderRadius: 4 } } },
      MuiAutocomplete: { styleOverrides: { paper: { borderRadius: 6 }, listbox: { padding: 5 }, option: { '&&': { borderRadius: 4 } } } },
      MuiSwitch: {
        styleOverrides: {
          root: {
            '&&': { width: 38, height: 22 },
            '& .MuiSwitch-switchBase.MuiSwitch-switchBase': { padding: 1, '&.Mui-checked': { transform: 'translateX(16px)' }, '&.Mui-checked + .MuiSwitch-track': { borderColor: c.tint, background: c.tint } },
            '& .MuiSwitch-thumb.MuiSwitch-thumb': { width: 20, height: 20, boxShadow: '0 1px 2px rgba(0,0,0,.3)' },
            '& .MuiSwitch-track': { height: 22, border: 0, background: c.off }
          }
        }
      },
      MuiSlider: { styleOverrides: { root: { '&&': { height: 4 } }, thumb: { '&&': { width: 18, height: 18 } } } },
      MuiTooltip: { styleOverrides: { tooltip: { borderRadius: 4, color: c.ink, backgroundColor: c.menu, boxShadow: '0 0 0 .5px rgba(0,0,0,.25), 0 2px 6px rgba(0,0,0,.2)' } } }
    }
  }]
}

/**
 * macOS 26: the sidebar is a pane of glass over the window, the tags are an inspector that goes to
 * its edge, and the photos run under the toolbar. A control is a rounded rectangle up to the
 * medium size and a capsule from the large one.
 */
function tahoe(dark: boolean): ThemeOptions[] {
  const c = dark ? {
    tint: '#0091ff', content: '#1e1e1e', veil: 'rgba(30,30,30,.8)', inspector: '#262628', ink: 'rgba(255,255,255,.9)', soft: '#a0a0a8', line: 'rgba(255,255,255,.1)', fill: 'rgba(255,255,255,.12)', dim: 'rgba(255,255,255,.06)', hover: 'rgba(255,255,255,.07)', scroll: 'rgba(255,255,255,.3)'
  } : {
    tint: '#0088ff', content: '#fff', veil: 'rgba(255,255,255,.8)', inspector: '#f8f8fa', ink: 'rgba(0,0,0,.86)', soft: '#6c6c72', line: 'rgba(0,0,0,.1)', fill: 'rgba(0,0,0,.075)', dim: 'rgba(0,0,0,.04)', hover: 'rgba(0,0,0,.05)', scroll: 'rgba(0,0,0,.28)'
  }
  const edge = 'linear-gradient(#000 calc(100% - 22px), transparent)'

  const globals = {
    body: { backgroundColor: c.content },
    '.mt-app.mt-app': { background: c.content },
    '.mt-gallery': { background: c.content },
    '.mt-nav.mt-nav': { height: 56, padding: '0 12px' },
    '.mt-nav .mt-nav-title': { lineHeight: '56px' },
    '.mt-nav .MuiIconButton-root.MuiIconButton-root': { width: 30, height: 30, background: 'none', '&:hover': { background: c.fill } },
    '.mt-sidebar .mt-nav.mt-nav': { height: 46 },
    // The search field is a piece of glass of its own.
    '.mt-search.mt-search': {
      position: 'relative', zIndex: 0, height: 36, padding: '0 6px 0 2px', borderRadius: 18,
      '& > .MuiTextField-root .MuiOutlinedInput-root': { height: 34 }
    },
    '.mt-row.mt-row': {
      minHeight: 30, borderRadius: 9, fontSize: 13, '& .MuiButton-startIcon': { color: c.tint },
      '@media (hover: hover)': { '&:hover': { background: 'none' } },
      '&:active, &.mt-on, &.mt-on:hover': { background: c.fill },
      '&.mt-on': { fontWeight: 600 }, '& .MuiIconButton-root': { color: c.soft }
    },
    '.mt-dim .mt-row.mt-on.mt-on, .mt-dim .mt-row.mt-on.mt-on:hover': { background: c.dim },
    '.mt-panel.mt-panel': { margin: 0, borderRadius: 0, borderLeft: `1px solid ${c.line}`, background: c.inspector, boxShadow: 'none', '&.MuiDrawer-paper': { height: '100%' } },
    '.mt-day.mt-day': { paddingLeft: 8, '& .MuiTypography-root': { fontSize: 15 }, '& .MuiTypography-caption': { fontSize: 11 } },
    'div.mt-tile': { borderRadius: 6 },
    '.mt-scroll.mt-scroll': { paddingBottom: 16 },
    '.leaflet-bottom.leaflet-bottom': { bottom: 0 },

    // The photos go on under the toolbar, where they blur and fade out.
    '.mt-under': { position: 'absolute', top: 0, left: 0, zIndex: 4, '&&': { background: 'none' } },
    '.mt-head-over': {
      position: 'absolute', top: 0, left: 0, right: 0, zIndex: 3, paddingTop: 52, paddingBottom: 14, pointerEvents: 'none', '& > *': { pointerEvents: 'auto' },
      '&::before': {
        content: '""', position: 'absolute', inset: 0, zIndex: -1, background: c.veil,
        WebkitBackdropFilter: 'blur(14px) saturate(1.6)', backdropFilter: 'blur(14px) saturate(1.6)', WebkitMaskImage: edge, maskImage: edge,
        '@media (prefers-reduced-transparency: reduce)': { background: c.content }
      }
    },
    '.mt-viewer.mt-viewer': { background: c.content }
  }

  return [common({ tint: c.tint, menuHover: c.tint, ink: c.ink, soft: c.soft, line: c.line, outline: c.line, scroll: c.scroll }), {
    palette: { background: { default: c.content }, text: { primary: c.ink, secondary: c.soft } },
    components: {
      MuiCssBaseline: { styleOverrides: globals as never },
      MuiButton: {
        styleOverrides: {
          root: { minHeight: 28, padding: '3px 14px', fontSize: 13 },
          sizeSmall: { minHeight: 24, padding: '2px 10px', borderRadius: 7, fontSize: 13 },
          text: { color: c.ink, background: c.fill, '&:hover': { backgroundColor: c.fill, filter: 'brightness(.95)' } },
          outlined: { color: c.ink }
        }
      },
      MuiOutlinedInput: { styleOverrides: { root: { borderRadius: 7 } } },
      MuiSelect: { styleOverrides: { select: { '&&': { padding: '3px 24px 3px 10px' }, fontWeight: 400 }, icon: { '&&': { color: c.ink } } } },
      MuiTabs: { styleOverrides: { root: { '&&': { padding: '8px 12px' } }, indicator: { top: 1, bottom: 1 } } },
      MuiTab: { styleOverrides: { root: { '&&': { minHeight: 26 } } } },
      MuiDialog: { styleOverrides: { paper: { borderRadius: 26 } } },
      MuiDialogActions: { styleOverrides: { root: { '& .MuiButton-root': { minHeight: 28, borderRadius: 99 } } } },
      MuiPopover: { styleOverrides: { paper: { borderRadius: 13, '& .MuiList-root': { padding: 5 } } } },
      MuiMenuItem: { styleOverrides: { root: { borderRadius: 8 } } },
      MuiAutocomplete: { styleOverrides: { paper: { borderRadius: 13 }, listbox: { padding: 5 }, option: { '&&': { borderRadius: 8 } } } },
      MuiSwitch: {
        styleOverrides: {
          root: {
            '&&': { width: 46, height: 22 },
            '& .MuiSwitch-switchBase.MuiSwitch-switchBase': { '&.Mui-checked': { transform: 'translateX(16px)' }, '&.Mui-checked + .MuiSwitch-track': { background: c.tint } },
            '& .MuiSwitch-thumb.MuiSwitch-thumb': { width: 26, height: 18, borderRadius: 9 },
            '& .MuiSwitch-track': { height: 22, borderRadius: 11 }
          }
        }
      },
      MuiSlider: { styleOverrides: { root: { '&&': { height: 5 } }, thumb: { '&&': { width: 24, height: 16 } } } },
      MuiTooltip: { styleOverrides: { tooltip: { borderRadius: 8 } } }
    }
  }]
}

export function macLayers(look: AppleLook, dark: boolean): ThemeOptions[] {
  return (look === 'ios6' ? mountainLion : look === 'ios7' ? bigSur : tahoe)(dark)
}

/** The system font of the time comes first; the others are what a machine without it has. */
export function macTypography(look: AppleLook): ThemeOptions['typography'] {
  return {
    fontSize: 13, body1: { fontSize: 13 }, body2: { fontSize: 13 }, subtitle1: { fontSize: 13 }, subtitle2: { fontSize: 13 }, h6: { fontSize: 15 },
    ...(look === 'ios6' ? { fontFamily: '"Lucida Grande", "Lucida Sans Unicode", "Helvetica Neue", Arial, sans-serif' } : {})
  }
}
