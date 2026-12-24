import { ThemeOptions } from '@mui/material'
import { Css, Marks, WindowsSpec, common, folderPictures, magnifierLast, svgUrl, tileFrame, tileHover, viewer } from './winCommon'

/*
 * Windows 8, 10 and 11: flat, with a light and a dark theme of their own. The colours of 10 and 11
 * are the resources of their control library (the XAML colour ramp and WinUI 2.8).
 */

const chevron = (stroke: string) => svgUrl(`<path d='M2 4.2l4 4 4-4' fill='none' stroke='${stroke}' stroke-width='1.2'/>`, 12)

/** A photo: a sky with the sun over a hill. */
const photo = (sky: string, hill: string, round: number) =>
  svgUrl(`<clipPath id='p'><rect x='2' y='3' width='16' height='14' rx='${round}'/></clipPath><g clip-path='url(#p)'><path d='M0 0h20v20H0z' fill='${sky}'/><circle cx='13.6' cy='7.4' r='1.7' fill='#fff'/><path d='M0 17.5l7-7.7 4.4 4.6 2.4-2.3L20 18.5z' fill='${hill}'/></g>`, 20)

/** Thin bars to scroll with: a thumb and nothing else. */
const scrollBars = (size: number, thumb: string, hover: string, track: string, round = 0, inset = 0): Css => ({
  '*::-webkit-scrollbar': { width: size, height: size },
  '*::-webkit-scrollbar-track, *::-webkit-scrollbar-corner': { background: track },
  '*::-webkit-scrollbar-thumb': { border: `${inset}px solid transparent`, borderRadius: round, background: thumb, backgroundClip: 'padding-box', '&:hover': { background: hover, backgroundClip: 'padding-box' } }
})

/** Five dots that chase each other round. */
const dots = (fill: string) => svgUrl([0, 28, 54, 78, 100].map(at => `<circle cx='10' cy='2' r='1.3' fill='${fill}' transform='rotate(${-at} 10 10)'/>`).join(''), 20)

const dottedRing = (fill: string): Css => ({
  animation: 'mt-turn 1.4s cubic-bezier(.4,.15,.6,.85) infinite', background: `${dots(fill)} center / contain no-repeat`, '& svg': { display: 'none' }
})

const TICK_20 = 'M5 10.2l3.4 3.4L15 7'

/** A switch: a track with a thumb that is `thumb` px and slides from end to end. */
function slidingSwitch(size: { width: number; height: number; thumb: number; gap: number }, off: { track: Css; thumb: string }, on: { track: Css; thumb: string }, thumbStyle: Css = {}) {
  const inset = (size.height - size.thumb) / 2
  return {
    styleOverrides: {
      root: {
        '&&': { width: size.width, height: size.height, padding: 0, margin: '2px 10px 2px 11px', overflow: 'visible', flexShrink: 0 },
        '& .MuiSwitch-switchBase.MuiSwitch-switchBase': {
          top: 0, left: 0, padding: `${inset}px ${size.gap}px`, '&:hover': { background: 'none' }, '&.Mui-disabled': { opacity: 0.4 },
          '&.Mui-checked': { transform: `translateX(${size.width - size.thumb - 2 * size.gap}px)`, '& .MuiSwitch-thumb': { background: on.thumb } },
          '&.Mui-checked + .MuiSwitch-track': { opacity: 1, ...on.track }, '&.Mui-disabled + .MuiSwitch-track': { opacity: 0.4 }
        },
        '& .MuiSwitch-thumb.MuiSwitch-thumb': { width: size.thumb, height: size.thumb, boxShadow: 'none', background: off.thumb, ...thumbStyle },
        '& .MuiSwitch-track.MuiSwitch-track': { boxSizing: 'border-box', height: size.height, borderRadius: size.height / 2, opacity: 1, ...off.track }
      }
    }
  }
}

/**
 * Windows 8: type does the work. Its sizes are 42, 20, 11 and 9 pt, what is less important is the
 * same colour at 60 %, and everything stands on a grid of 20 px. Controls are squares with thick edges.
 */
export function win8(dark: boolean): ThemeOptions[] {
  const c = dark ? {
    ground: '#1d1d1d', ink: '#fff', soft: 'rgba(255,255,255,.6)', hoverInk: 'rgba(255,255,255,.8)', line: 'rgba(255,255,255,.2)', edge: '#fff', side: '#111', accent: '#9466ff', fill: '#5b2ec5', hover: 'rgba(255,255,255,.13)',
    press: '#fff', pressInk: '#000', field: 'rgba(255,255,255,.9)', fieldInk: '#000', menu: '#fff', menuInk: '#000', band: '#2b2b2b', scroll: '#6b6b6b', track: '#2b2b2b', red: '#ff7a7a', button: 'transparent'
  } : {
    ground: '#fff', ink: '#000', soft: 'rgba(0,0,0,.6)', hoverInk: 'rgba(0,0,0,.8)', line: 'rgba(0,0,0,.2)', edge: 'rgba(0,0,0,.35)', side: '#f0f0f0', accent: '#4f1acb', fill: '#4617b4', hover: 'rgba(0,0,0,.1)',
    press: '#000', pressInk: '#fff', field: '#fff', fieldInk: '#000', menu: '#fff', menuInk: '#000', band: '#fff', scroll: '#cdcdcd', track: '#f0f0f0', red: '#c4001a', button: 'rgba(182,182,182,.35)'
  }
  const LIGHT = '"Segoe UI Light", "Segoe UI", "Open Sans", sans-serif'
  const focus = { outline: `1px dashed ${c.ink}`, outlineOffset: 2 }
  const box = (inside: string) => `<rect x='1' y='1' width='18' height='18' fill='#fff' stroke='${dark ? '#fff' : '#7a7a7a'}' stroke-width='2'/>${inside}`
  const ring = (inside: string) => `<circle cx='10' cy='10' r='9' fill='#fff' stroke='${dark ? '#fff' : '#7a7a7a'}' stroke-width='2'/>${inside}`
  const marks: Marks = {
    size: 20,
    empty: box(''), checked: box(`<path d='M4.5 10l4 4.2L15.5 5' fill='none' stroke='#000' stroke-width='2.4'/>`), some: box(`<path d='M6 6h8v8H6z' fill='#000'/>`),
    radio: ring(''), dot: ring(`<circle cx='10' cy='10' r='4.5' fill='#000'/>`)
  }
  const spec: WindowsSpec = {
    dark, marks, font: '"Segoe UI Semilight", "Segoe UI", "Open Sans", sans-serif', size: 15, ink: c.ink, soft: c.soft, accent: c.accent, accentInk: '#fff', red: c.red,
    face: c.ground, content: c.ground, line: c.line, control: 32, row: 40, boxes: false, radius: 0,
    pointed: { color: '#000', background: '#dedede' }
  }
  const push = {
    padding: '4px 14px', border: `2px solid ${c.edge}`, borderRadius: 0, color: c.ink, background: c.button, fontFamily: '"Segoe UI Semibold", "Segoe UI", sans-serif', fontWeight: 600,
    '&:hover': { borderColor: c.edge, background: c.hover }, '&:active': { borderColor: c.press, color: c.pressInk, background: c.press },
    '&.Mui-focusVisible': focus, '&.Mui-disabled': { borderColor: c.line, color: c.line, background: 'none' }
  }

  const globals = {
    ...viewer(c.ground, { background: dark ? 'rgba(0,0,0,.75)' : 'rgba(255,255,255,.85)' }, c.ink, c.soft, c.hover),
    ...tileFrame(`inset 0 0 0 4px ${c.fill}`), ...scrollBars(17, c.scroll, dark ? '#8a8a8a' : '#a6a6a6', c.track),
    // The corner of a chosen tile is folded over, with a tick on it.
    'div.mt-tile[data-selected="true"]::after': {
      content: '""', position: 'absolute', top: 0, right: 0, zIndex: 1, width: 40, height: 40, pointerEvents: 'none',
      background: `${svgUrl("<path d='M22 9l5 5 9-10' fill='none' stroke='#fff' stroke-width='2.5'/>", 40)}, linear-gradient(45deg, transparent 50%, ${c.fill} 50%)`
    },
    'div.mt-tile[data-selected="true"] .drag-hint': { display: 'none' },
    'div.mt-tile:hover': { outline: `3px solid ${dark ? 'rgba(255,255,255,.3)' : 'rgba(0,0,0,.2)'}` },

    // The names of the views are the headings of the page: light, large, and dimmer when not open.
    '.mt-nav.mt-nav': { minHeight: 80, border: 0, background: c.ground, '&&': { padding: '0 20px 0 12px' }, '@media (max-width: 899.95px)': { minHeight: 56, '&&': { padding: '0 4px' } } },
    '.mt-nav .MuiTabs-root.MuiTabs-root': {
      minWidth: 0, padding: 0,
      '& .MuiTab-root.MuiTab-root.MuiTab-root': {
        minWidth: 0, padding: '0 10px', border: 0, color: c.soft, background: 'none', fontFamily: LIGHT, fontSize: 27, lineHeight: '40px', fontWeight: 300, opacity: 1,
        '&:hover': { color: c.hoverInk }, '&.Mui-selected': { color: c.ink },
        '@media (max-width: 1499.95px)': { padding: '0 8px', fontSize: 21 },
        // The search field needs its part of the row.
        '@media (min-width: 900px) and (max-width: 1199.95px)': { padding: '0 6px', fontSize: 17 }
      }
    },
    '.mt-nav .MuiDivider-root': { display: 'none' },
    // The pane of the settings has a head in the colour of the app.
    '.mt-sidebar.mt-sidebar': { border: 0, background: c.side },
    '.mt-sidebar .mt-nav.mt-nav': { color: '#fff', background: c.fill, '&&': { padding: '0 12px 0 20px' }, '& .MuiIconButton-root': { color: '#fff' } },
    '.mt-sidebar .mt-nav .mt-nav-title': { fontFamily: LIGHT, fontSize: 27, lineHeight: '40px', fontWeight: 300 },
    '.mt-add': { padding: '20px 20px 10px', gap: 10 },
    '.mt-row.mt-row': {
      borderRadius: 0, paddingLeft: 16, background: 'none', border: 0, fontFamily: 'inherit',
      '&:hover': { background: c.hover }, '&:active': { color: c.pressInk, background: c.press },
      '&.mt-on, &.mt-on:hover': { color: '#fff', background: c.fill }, '&.Mui-focusVisible': { ...focus, outlineOffset: -2 }
    },
    '.mt-folder.mt-folder': { color: 'inherit' },
    '.mt-search.mt-search': { padding: '8px 12px', border: 0, gap: 6 },
    '.mt-search .MuiButton-root': { display: 'none' }, '.mt-search .MuiOutlinedInput-root': { paddingRight: 0 },
    '.mt-search .MuiOutlinedInput-root > .MuiSvgIcon-root': { order: 1, boxSizing: 'border-box', width: 32, height: 28, margin: 0, padding: '4px 6px', color: '#fff', background: c.fill },
    '.mt-search.mt-search .MuiIconButton-root': { color: c.ink },
    '.mt-gallery': { background: c.ground },
    '.mt-day.mt-day': { paddingLeft: 14, '& .MuiTypography-root': { fontFamily: LIGHT, fontSize: 24, lineHeight: '30px', fontWeight: 300 }, '& .MuiTypography-caption': { fontSize: 15 }, '& .MuiCheckbox-root': { marginRight: 6 } },
    '.mt-panel.mt-panel': { border: 0, background: c.side }
  }

  return [common(spec), {
    typography: { subtitle2: { fontFamily: '"Segoe UI Semibold", "Segoe UI", sans-serif' }, h6: { fontFamily: LIGHT, fontSize: 27, fontWeight: 300, lineHeight: 1.3 } },
    components: {
      MuiCssBaseline: { styleOverrides: globals as never },
      MuiPaper: { styleOverrides: { outlined: { borderWidth: 2, borderColor: c.line } } },
      MuiCard: { styleOverrides: { root: { borderRadius: 0, background: c.side, boxShadow: 'none' } } },
      MuiButton: {
        styleOverrides: {
          root: { lineHeight: '20px' }, sizeSmall: { fontSize: 14 }, text: push, outlined: push,
          contained: { ...push, color: '#fff', borderColor: c.fill, background: c.fill, '&:hover': { borderColor: c.fill, background: dark ? '#7241e4' : '#5f37be' }, '&.Mui-disabled': push['&.Mui-disabled'] },
          containedError: { borderColor: '#b81b1b', background: '#b81b1b', '&:hover': { borderColor: '#b81b1b', background: '#d13438' } }
        }
      },
      MuiIconButton: { styleOverrides: { root: { transition: 'none', '&:hover': { background: c.hover }, '&:active': { color: c.pressInk, background: c.press }, '&.Mui-focusVisible': focus } } },
      MuiCheckbox: { styleOverrides: { root: { '&&:active': { background: 'none' }, '&.Mui-focusVisible': focus } } },
      MuiRadio: { styleOverrides: { root: { '&&:active': { background: 'none' }, '&.Mui-focusVisible': focus } } },
      // Whatever the theme, one types on white.
      MuiOutlinedInput: {
        styleOverrides: {
          root: { borderRadius: 0, color: c.fieldInk, background: c.field, colorScheme: 'light', '& .MuiSvgIcon-root': { color: '#444' }, '&:hover .MuiOutlinedInput-notchedOutline': { borderWidth: 2, borderColor: dark ? '#fff' : 'rgba(0,0,0,.5)' }, '&.Mui-focused': { background: '#fff' }, '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: c.fill } },
          notchedOutline: { borderWidth: 2, borderColor: dark ? 'transparent' : 'rgba(0,0,0,.27)' }
        }
      },
      MuiSelect: { styleOverrides: { select: { '&:focus': { background: 'none' } }, icon: { '&&': { top: 'calc(50% - 6px)', right: 8, width: 12, height: 12, color: 'transparent', background: `${chevron('#000')} center / contain no-repeat` } } } },
      MuiTabs: { styleOverrides: { root: { '&&': { padding: '4px 10px' } }, indicator: { display: 'none' } } },
      MuiTab: { styleOverrides: { root: { '&&': { minWidth: 0, padding: '4px 10px', fontFamily: LIGHT, fontSize: 21, fontWeight: 300 }, color: c.soft, opacity: 1, '&:hover': { color: c.hoverInk }, '&.Mui-selected': { color: c.ink }, '& .MuiTab-iconWrapper': { display: 'none' } } } },
      MuiToggleButton: { styleOverrides: { root: { borderWidth: 2, borderColor: c.edge, borderRadius: 0, color: c.ink, fontSize: 14, '&:hover': { background: c.hover }, '&&.Mui-selected, &&.Mui-selected:hover': { color: '#fff', background: c.fill } } } },
      // A message is a band from one edge of the screen to the other, with the text in its middle.
      MuiDialog: {
        styleOverrides: {
          paper: {
            '&&': { width: '100%', maxWidth: 'none', margin: 0, borderRadius: 0 }, maxHeight: 'calc(100% - 80px)', padding: '16px 0', background: c.band, boxShadow: '0 0 30px rgba(0,0,0,.5)',
            '--mt-side': 'max(20px, calc(50vw - 300px))', '&.MuiDialog-paperWidthMd, &.MuiDialog-paperWidthLg': { '--mt-side': 'max(20px, calc(50vw - 480px))' }
          },
          paperFullScreen: { '&&': { maxHeight: 'none' } }
        }
      },
      MuiDialogTitle: { styleOverrides: { root: { padding: '4px var(--mt-side, 20px)', fontFamily: LIGHT, fontSize: 27, lineHeight: '36px', fontWeight: 300 } } },
      MuiDialogContent: { styleOverrides: { root: { padding: '0 var(--mt-side, 20px) 10px', '.MuiDialogTitle-root + &': { paddingTop: 10 } } } },
      MuiDialogActions: { styleOverrides: { root: { padding: '10px var(--mt-side, 20px)', '& .MuiButton-root': { minWidth: 100 } } } },
      MuiBackdrop: { styleOverrides: { root: { backgroundColor: 'rgba(0,0,0,.5)' }, invisible: { backgroundColor: 'transparent' } } },
      MuiPopover: { styleOverrides: { paper: { border: `2px solid ${dark ? '#fff' : '#2a2a2a'}`, borderRadius: 0, background: c.band, boxShadow: 'none', '&.MuiMenu-paper': { color: c.menuInk, background: c.menu, colorScheme: 'light' }, '& .MuiList-root': { padding: '5px 0' } } } },
      MuiAutocomplete: { styleOverrides: { paper: { border: '2px solid #2a2a2a', borderRadius: 0, color: '#000', background: '#fff', boxShadow: 'none' }, noOptions: { color: 'rgba(0,0,0,.6)' }, groupLabel: { color: 'rgba(0,0,0,.6)', background: '#fff' } } },
      MuiMenuItem: { styleOverrides: { root: { padding: '4px 20px', '&&.Mui-selected, &&.Mui-selected:hover': { color: '#fff', background: c.fill }, '&&:active': { color: '#fff', background: '#000' } } } },
      MuiChip: { styleOverrides: { root: { borderRadius: 0 }, filled: { '&.MuiChip-colorDefault': { background: c.hover }, '&.MuiChip-colorPrimary': { color: '#fff', background: c.fill } } } },
      MuiSwitch: slidingSwitch({ width: 50, height: 19, thumb: 12, gap: 0 },
        { track: { border: `2px solid ${dark ? 'rgba(255,255,255,.6)' : '#a6a6a6'}`, borderRadius: 0, background: `${dark ? 'rgba(255,255,255,.27)' : '#a6a6a6'} content-box`, padding: 1 }, thumb: dark ? '#fff' : '#000' },
        { track: { background: `${c.fill} content-box` }, thumb: dark ? '#fff' : '#000' }, { height: 19, marginTop: -3.5, borderRadius: 0 }),
      MuiCircularProgress: { styleOverrides: { indeterminate: dottedRing(c.accent) } },
      MuiLinearProgress: { styleOverrides: { root: { '&&': { height: 6, borderRadius: 0 }, background: c.line }, bar: { borderRadius: 0, background: c.accent } } },
      MuiSlider: { styleOverrides: { root: { '&&': { height: 11 }, borderRadius: 0 }, rail: { opacity: 1, background: c.line }, track: { border: 0, background: c.accent }, thumb: { width: 11, height: 11, borderRadius: 0, background: c.ink, '&:hover, &.Mui-focusVisible, &.Mui-active': { boxShadow: 'none' }, '&::before': { display: 'none' } } } },
      MuiAlert: { styleOverrides: { root: { borderRadius: 0 } } },
      MuiSnackbarContent: { styleOverrides: { root: { borderRadius: 0, color: '#fff', background: c.fill } } },
      MuiTooltip: { styleOverrides: { tooltip: { padding: '5px 8px', border: '2px solid #808080', borderRadius: 0, color: '#000', background: '#fff' } } }
    }
  }]
}

/** What the navigation pane of 10 and 11 has in common: a mark of the accent colour at the row that is open. */
const paneMark = (accent: string, left: number, height: number, width: number, round: number): Css => ({
  '&.mt-on::before': { content: '""', position: 'absolute', left, top: `calc(50% - ${height / 2}px)`, width, height, borderRadius: round, background: accent }
})

/** Windows 10: square corners, controls filled with a little of the ink, and an edge that shows under the pointer. */
export function win10(dark: boolean): ThemeOptions[] {
  const c = dark ? {
    ground: '#000', pane: '#1f1f1f', panel: '#171717', ink: '#fff', soft: 'rgba(255,255,255,.6)', low: 'rgba(255,255,255,.2)', midLow: 'rgba(255,255,255,.4)', mid: 'rgba(255,255,255,.6)', list: 'rgba(255,255,255,.1)', listMid: 'rgba(255,255,255,.2)',
    accent: '#4ba0e8', fill: '#0078d7', menu: '#2b2b2b', field: 'rgba(0,0,0,.4)', box: '#1f1f1f', line: '#333', red: '#ff6b74', acrylic: 'rgba(31,31,31,.8)'
  } : {
    ground: '#fff', pane: '#e6e6e6', panel: '#f2f2f2', ink: '#000', soft: 'rgba(0,0,0,.6)', low: 'rgba(0,0,0,.2)', midLow: 'rgba(0,0,0,.4)', mid: 'rgba(0,0,0,.6)', list: 'rgba(0,0,0,.1)', listMid: 'rgba(0,0,0,.2)',
    accent: '#0067b8', fill: '#0078d7', menu: '#f2f2f2', field: '#fff', box: '#fff', line: '#ccc', red: '#c50500', acrylic: 'rgba(242,242,242,.8)'
  }
  const focus = { outline: `2px solid ${c.ink}`, outlineOffset: 1 }
  const box = (inside: string, fill = 'none', stroke = dark ? '#ccc' : '#333') => `<rect x='1' y='1' width='18' height='18' fill='${fill}' stroke='${stroke}' stroke-width='2'/>${inside}`
  const ring = (inside: string, stroke = dark ? '#ccc' : '#333') => `<circle cx='10' cy='10' r='9' fill='none' stroke='${stroke}' stroke-width='2'/>${inside}`
  const marks: Marks = {
    size: 20,
    empty: box(''), checked: box(`<path d='${TICK_20}' fill='none' stroke='#fff' stroke-width='1.6'/>`, c.fill, c.fill), some: box(`<path d='M5 5h10v10H5z' fill='${dark ? '#ccc' : '#333'}'/>`, 'none', c.fill),
    radio: ring(''), dot: ring(`<circle cx='10' cy='10' r='5' fill='${dark ? '#ccc' : '#333'}'/>`, c.fill)
  }
  const spec: WindowsSpec = {
    dark, marks, font: '"Segoe UI", "Open Sans", sans-serif', size: 14, ink: c.ink, soft: c.soft, accent: c.accent, accentInk: dark ? '#000' : '#fff', red: c.red,
    face: c.ground, content: c.ground, line: c.line, control: 32, row: 40, boxes: false, radius: 0, pointed: { background: c.list }
  }
  const push = {
    padding: '4px 12px', border: '2px solid transparent', borderRadius: 0, color: c.ink, background: c.low,
    '&:hover': { borderColor: c.midLow, background: c.low }, '&:active': { borderColor: 'transparent', background: c.midLow },
    '&.Mui-focusVisible': focus, '&.Mui-disabled': { borderColor: 'transparent', color: c.midLow, background: c.low }
  }
  // On a command bar: nothing but its name until it is pointed at.
  const bare = {
    minWidth: 0, padding: '4px 10px', border: '2px solid transparent', color: c.ink, background: 'none',
    '&:hover': { borderColor: 'transparent', background: c.list }, '&:active': { background: c.listMid }, '&.Mui-disabled': { color: c.midLow, background: 'none' }
  }
  const title = { fontSize: 20, lineHeight: '24px', fontWeight: 400 }

  const globals = {
    ...viewer(c.ground, { background: c.acrylic, WebkitBackdropFilter: 'blur(30px)', backdropFilter: 'blur(30px)' }, c.ink, c.soft, c.list),
    ...magnifierLast, ...tileHover(`inset 0 0 0 2px ${dark ? 'rgba(255,255,255,.6)' : 'rgba(0,0,0,.4)'}`),
    ...folderPictures(svgUrl(`<path d='M1.5 4h6.3l1.7 2h9v10.5h-17z' fill='#dc9f33'/><path d='M1.5 7.5h17v9.5h-17z' fill='#ffd76e'/>`, 20), photo('#4aa0e0', '#0f5c9c', 0)),
    ...tileFrame(`inset 0 0 0 3px ${c.fill}, inset 0 0 0 4px ${dark ? '#000' : '#fff'}`), ...scrollBars(12, c.midLow, c.mid, 'transparent', 0, 3),
    'div.mt-tile[data-selected="true"]::after': {
      content: '""', position: 'absolute', top: 8, left: 8, zIndex: 1, width: 20, height: 20, pointerEvents: 'none', background: `${svgUrl(marks.checked, 20)} center / contain no-repeat`
    },
    'div.mt-tile[data-selected="true"] .drag-hint': { display: 'none' },

    '.mt-nav.mt-nav': { minHeight: 52, border: 0, background: c.ground, '&&': { padding: '0 24px' }, '@media (max-width: 899.95px)': { '&&': { padding: '0 12px 0 4px' } } },
    '.mt-nav .mt-nav-title': { fontSize: 24, lineHeight: '28px', fontWeight: 300, fontFamily: '"Segoe UI Semilight", "Segoe UI", sans-serif' },
    '.mt-sidebar.mt-sidebar': { border: 0, background: c.pane },
    '.mt-heading.mt-heading': { padding: '10px 14px 4px', fontWeight: 600 }, '.mt-views': { padding: '4px 0 0' }, '.mt-foot': { borderTop: `1px solid ${c.listMid}` },
    '.mt-add.mt-add': { padding: '0 0 8px', gap: 4, '& > .MuiTextField-root': { width: 'auto', margin: '0 12px' } },
    '.mt-bar.mt-bar': { padding: '8px 14px 8px 24px', '& .MuiButton-text, & .MuiButton-outlined': bare },
    '.mt-gallery .mt-bar.mt-bar': { paddingTop: 4, paddingBottom: 0 }, '.mt-sort.mt-sort': { padding: '4px 24px', '& .MuiButton-text': bare },
    // The content begins where the title does.
    '@media (min-width: 900px)': { '.mt-scroll.mt-scroll:not(:has(> .mt-bar))': { paddingLeft: 24, paddingRight: 24 } },
    '.mt-row.mt-row': {
      position: 'relative', padding: '0 12px 0 16px', borderRadius: 0, background: 'none', '& .MuiButton-startIcon': { marginRight: 14 },
      // The edges of a row come to light with it.
      '&:hover': { background: c.list, boxShadow: `inset 0 0 0 1px ${c.listMid}` }, '&:active': { background: c.listMid }, '&.mt-on': { background: 'none' }, '&.mt-on:hover': { background: c.list },
      '&.Mui-focusVisible': { ...focus, outlineOffset: -2 }, ...paneMark(dark ? c.accent : c.fill, 0, 24, 4, 0)
    },
    'div.mt-row.mt-row': { minHeight: 36, paddingLeft: undefined },
    '.mt-dim .mt-row.mt-on.mt-on::before': { background: c.midLow },
    '.mt-folder.mt-folder': { color: dark ? '#e8c36a' : '#c8960c' },
    '.mt-search.mt-search': { padding: '8px 12px', border: 0 },
    '.mt-gallery': { background: c.ground },
    '.mt-day.mt-day': { paddingLeft: 20, '& .MuiTypography-root': title, '& .MuiTypography-caption': { fontSize: 12 }, '& .MuiCheckbox-root': { marginRight: 4 } },
    '.mt-panel.mt-panel': { border: 0, background: c.panel }
  }

  return [common(spec), {
    typography: { h6: title },
    components: {
      MuiCssBaseline: { styleOverrides: globals as never },
      MuiPaper: { styleOverrides: { outlined: { borderColor: c.listMid } } },
      MuiCard: { styleOverrides: { root: { borderRadius: 0, background: c.panel, boxShadow: 'none', '&:hover': { boxShadow: `inset 0 0 0 1px ${c.midLow}` } } } },
      MuiButton: {
        styleOverrides: {
          root: { lineHeight: '20px' }, text: push, outlined: push,
          contained: { ...push, color: '#fff', background: c.fill, '&:hover': { borderColor: dark ? '#66aee7' : '#004275', background: c.fill }, '&:active': { background: '#005a9e' }, '&.Mui-disabled': push['&.Mui-disabled'] },
          containedError: { background: '#c50500', '&:hover': { borderColor: '#7a0300', background: '#c50500' }, '&:active': { background: '#9b0400' } }
        }
      },
      MuiIconButton: { styleOverrides: { root: { borderRadius: 0, transition: 'none', '&:hover': { background: c.list }, '&:active': { background: c.listMid }, '&.Mui-focusVisible': focus } } },
      MuiCheckbox: { styleOverrides: { root: { '&&:active': { background: 'none' }, '&.Mui-focusVisible': focus } } },
      MuiRadio: { styleOverrides: { root: { '&&:active': { background: 'none' }, '&.Mui-focusVisible': focus } } },
      MuiOutlinedInput: { styleOverrides: { root: { borderRadius: 0, background: c.field, '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: c.ink }, '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderWidth: 2, borderColor: c.fill } }, notchedOutline: { borderColor: c.mid } } },
      MuiSelect: { styleOverrides: { select: { '&&': { padding: '4px 32px 4px 11px' }, '&:focus': { background: 'none' } }, icon: { '&&': { top: 'calc(50% - 6px)', right: 9, width: 12, height: 12, color: 'transparent', background: `${chevron(dark ? '#fff' : '#000')} center / contain no-repeat` } } } },
      // A pivot: the open one is underlined.
      MuiTabs: { styleOverrides: { root: { '&&': { padding: '0 12px' } }, indicator: { height: 3, background: dark ? c.accent : c.fill } } },
      MuiTab: { styleOverrides: { root: { '&&': { minHeight: 44, minWidth: 0, padding: '6px 12px', fontSize: 15, fontWeight: 600 }, color: c.soft, opacity: 1, '&:hover': { color: dark ? 'rgba(255,255,255,.8)' : 'rgba(0,0,0,.8)' }, '&.Mui-selected': { color: c.ink } } } },
      MuiToggleButton: { styleOverrides: { root: { border: '2px solid transparent', borderRadius: 0, color: c.ink, background: c.low, '&:hover': { borderColor: c.midLow, background: c.low }, '&&.Mui-selected, &&.Mui-selected:hover': { color: '#fff', background: c.fill } } } },
      MuiDialog: { styleOverrides: { paper: { border: `1px solid ${dark ? '#767676' : '#ccc'}`, borderRadius: 0, background: dark ? '#1f1f1f' : '#fff', boxShadow: '0 12px 40px rgba(0,0,0,.4)' }, paperFullScreen: { border: 0 } } },
      MuiDialogTitle: { styleOverrides: { root: { padding: '20px 24px 8px', ...title } } },
      MuiDialogContent: { styleOverrides: { root: { padding: '0 24px 16px', '.MuiDialogTitle-root + &': { paddingTop: 8 } } } },
      // Side by side they fill the width of the dialog.
      MuiDialogActions: { styleOverrides: { root: { gap: 4, padding: '8px 24px 24px', '& .MuiButton-root': { minWidth: 120 }, '&:not(:has(> :nth-of-type(3), > .MuiTypography-root)) > .MuiButton-root': { flex: '1 1 0', maxWidth: '50%' } } } },
      MuiBackdrop: { styleOverrides: { root: { backgroundColor: dark ? 'rgba(0,0,0,.6)' : 'rgba(255,255,255,.6)' }, invisible: { backgroundColor: 'transparent' } } },
      // What comes and goes is acrylic.
      MuiPopover: { styleOverrides: { paper: { border: `1px solid ${dark ? '#767676' : '#ccc'}`, borderRadius: 0, background: c.acrylic, WebkitBackdropFilter: 'blur(30px) saturate(1.25)', backdropFilter: 'blur(30px) saturate(1.25)', boxShadow: '0 4px 14px rgba(0,0,0,.25)', '@media (prefers-reduced-transparency: reduce)': { background: c.menu }, '& .MuiList-root': { padding: '7px 0' } } } },
      MuiAutocomplete: { styleOverrides: { paper: { border: `1px solid ${dark ? '#767676' : '#ccc'}`, borderRadius: 0, background: c.menu, boxShadow: '0 4px 14px rgba(0,0,0,.25)' } } },
      MuiMenuItem: { styleOverrides: { root: { '&&': { minHeight: 32 }, '&&.Mui-selected': { background: dark ? 'rgba(0,120,215,.6)' : 'rgba(0,120,215,.4)' }, '&&.Mui-selected:hover': { background: dark ? 'rgba(0,120,215,.8)' : 'rgba(0,120,215,.6)' } } } },
      MuiChip: { styleOverrides: { root: { borderRadius: 0 }, filled: { '&.MuiChip-colorDefault': { background: c.low }, '&.MuiChip-colorPrimary': { color: '#fff', background: c.fill } } } },
      MuiSwitch: slidingSwitch({ width: 44, height: 20, thumb: 10, gap: 5 },
        { track: { border: `2px solid ${dark ? '#ccc' : '#333'}`, background: 'none' }, thumb: dark ? '#ccc' : '#333' }, { track: { borderColor: c.fill, background: c.fill }, thumb: '#fff' }),
      MuiCircularProgress: { styleOverrides: { indeterminate: dottedRing(dark ? c.accent : c.fill) } },
      MuiLinearProgress: { styleOverrides: { root: { '&&': { height: 4, borderRadius: 0 }, background: c.low }, bar: { borderRadius: 0, background: dark ? c.accent : c.fill } } },
      MuiSlider: { styleOverrides: { root: { '&&': { height: 2 }, borderRadius: 0 }, rail: { opacity: 1, background: c.midLow }, track: { border: 0, background: dark ? c.accent : c.fill }, thumb: { width: 8, height: 24, borderRadius: 4, background: c.fill, '&:hover, &.Mui-focusVisible, &.Mui-active': { boxShadow: 'none', background: c.ink }, '&::before': { display: 'none' } } } },
      MuiAlert: { styleOverrides: { root: { borderRadius: 0 } } },
      MuiSnackbarContent: { styleOverrides: { root: { borderRadius: 0, color: '#fff', background: '#1f1f1f' } } },
      MuiTooltip: { styleOverrides: { tooltip: { padding: '5px 8px', border: `1px solid ${dark ? '#767676' : '#ccc'}`, borderRadius: 0, color: c.ink, background: c.menu } } }
    }
  }]
}

/**
 * Windows 11: two layers. Mica lies under the navigation and the bars, and the page is a lighter
 * sheet on it with one round corner. Corners are 4 px on controls and 8 px on what floats.
 */
export function win11(dark: boolean): ThemeOptions[] {
  const c = dark ? {
    // Mica takes a tint of the wallpaper; there is none to ask for, so it is that of the default one.
    base: '#202020', mica: 'linear-gradient(120deg, #1c2026, #202020 45%, #231f25)', layer: '#272727', layerLine: 'rgba(0,0,0,.35)', card: 'rgba(255,255,255,.05)', cardLine: 'rgba(0,0,0,.25)',
    ink: '#fff', soft: 'rgba(255,255,255,.77)', faint: 'rgba(255,255,255,.55)', off: 'rgba(255,255,255,.36)', control: 'rgba(255,255,255,.06)', controlHot: 'rgba(255,255,255,.085)', controlDown: 'rgba(255,255,255,.03)',
    edge: 'rgba(255,255,255,.07)', edgeStrong: 'rgba(255,255,255,.095)', strong: 'rgba(255,255,255,.55)', subtle: 'rgba(255,255,255,.06)', subtleDown: 'rgba(255,255,255,.04)', alt: 'rgba(0,0,0,.1)', input: '#1e1e1e',
    accent: '#60cdff', accentHot: 'rgba(96,205,255,.9)', accentDown: 'rgba(96,205,255,.8)', onAccent: '#000', dialog: '#2b2b2b', dialogFoot: '#202020', menu: 'rgba(44,44,44,.86)', menuSolid: '#2c2c2c', line: 'rgba(255,255,255,.084)', red: '#ff99a4', redFill: '#ff99a4'
  } : {
    base: '#f3f3f3', mica: 'linear-gradient(120deg, #eaf1f9, #f3f3f3 45%, #f6f0f6)', layer: '#f9f9f9', layerLine: 'rgba(0,0,0,.06)', card: 'rgba(255,255,255,.7)', cardLine: 'rgba(0,0,0,.06)',
    ink: 'rgba(0,0,0,.894)', soft: 'rgba(0,0,0,.62)', faint: 'rgba(0,0,0,.45)', off: 'rgba(0,0,0,.36)', control: 'rgba(255,255,255,.7)', controlHot: 'rgba(249,249,249,.5)', controlDown: 'rgba(249,249,249,.3)',
    edge: 'rgba(0,0,0,.06)', edgeStrong: 'rgba(0,0,0,.16)', strong: 'rgba(0,0,0,.45)', subtle: 'rgba(0,0,0,.036)', subtleDown: 'rgba(0,0,0,.024)', alt: 'rgba(0,0,0,.024)', input: '#fff',
    accent: '#005fb8', accentHot: 'rgba(0,95,184,.9)', accentDown: 'rgba(0,95,184,.8)', onAccent: '#fff', dialog: '#fff', dialogFoot: '#f3f3f3', menu: 'rgba(249,249,249,.85)', menuSolid: '#f9f9f9', line: 'rgba(0,0,0,.06)', red: '#c42b1c', redFill: '#c42b1c'
  }
  const focus = { outline: `2px solid ${c.ink}`, outlineOffset: 1 }
  const stroke = dark ? '#8b8b8b' : '#868686'
  const box = (inside: string) => `<rect x='.5' y='.5' width='19' height='19' rx='4' fill='${dark ? '#1d1d1d' : '#f6f6f6'}' stroke='${stroke}'/>${inside}`
  const filled = (inside: string) => `<rect width='20' height='20' rx='4' fill='${c.accent}'/>${inside}`
  const marks: Marks = {
    size: 20,
    empty: box(''), checked: filled(`<path d='${TICK_20}' fill='none' stroke='${c.onAccent}' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/>`), some: filled(`<path d='M6 10h8' stroke='${c.onAccent}' stroke-width='1.5' stroke-linecap='round'/>`),
    radio: `<circle cx='10' cy='10' r='9.5' fill='${dark ? '#1d1d1d' : '#f6f6f6'}' stroke='${stroke}'/>`, dot: `<circle cx='10' cy='10' r='10' fill='${c.accent}'/><circle cx='10' cy='10' r='5' fill='${dark ? '#000' : '#fff'}'/>`
  }
  const TEXT = '"Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI", sans-serif'
  const DISPLAY = '"Segoe UI Variable Display", "Segoe UI Variable", "Segoe UI", sans-serif'
  const spec: WindowsSpec = {
    dark, marks, font: TEXT, size: 14, ink: c.ink, soft: c.soft, accent: c.accent, accentInk: c.onAccent, red: c.red,
    face: c.base, content: c.layer, line: c.line, control: 32, row: 36, boxes: false, radius: 4, pointed: { background: c.subtle }
  }
  const push = {
    padding: '4px 11px', border: `1px solid ${c.edge}`, borderBottomColor: dark ? c.edge : c.edgeStrong, borderTopColor: dark ? c.edgeStrong : c.edge, borderRadius: 4, color: c.ink, background: c.control, backgroundClip: 'padding-box',
    '&:hover': { borderColor: c.edge, borderBottomColor: dark ? c.edge : c.edgeStrong, background: c.controlHot, backgroundClip: 'padding-box' },
    '&:active': { borderColor: c.edge, color: c.soft, background: c.controlDown }, '&.Mui-focusVisible': focus,
    '&.Mui-disabled': { borderColor: c.edge, color: c.off, background: c.controlDown }
  }
  // On a command bar: nothing but its name until it is pointed at.
  const bare = {
    minWidth: 0, padding: '5px 11px', border: 0, color: c.ink, background: 'none',
    '&:hover': { background: c.subtle }, '&:active': { color: c.soft, background: c.subtleDown }, '&.Mui-disabled': { color: c.off, background: 'none' }
  }
  const title = { fontFamily: DISPLAY, fontSize: 20, lineHeight: '28px', fontWeight: 600 }

  const globals = {
    ...viewer(c.base, { background: c.mica }, c.ink, c.soft, c.control),
    ...magnifierLast, ...tileHover(`inset 0 0 0 2px ${dark ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.45)'}`),
    ...folderPictures(svgUrl(`<linearGradient id='f' x1='0' y1='0' x2='.4' y2='1'><stop offset='0' stop-color='#ffe48a'/><stop offset='1' stop-color='#fdc02f'/></linearGradient><path d='M1.5 5.2c0-1 .8-1.7 1.7-1.7h3.7c.5 0 .9.2 1.2.5L9.5 5.5h7.3c1 0 1.7.8 1.7 1.7V13h-17z' fill='#e39b16'/><rect x='1.5' y='7' width='17' height='10' rx='1.8' fill='url(#f)'/>`, 20), photo('#3aa0f3', '#0a4f94', 3)),
    ...tileFrame(`inset 0 0 0 3px ${c.accent}, inset 0 0 0 4px ${dark ? '#000' : '#fff'}`), ...scrollBars(12, c.strong, c.soft, 'transparent', 6, 4),
    'div.mt-tile[data-selected="true"]::after': {
      content: '""', position: 'absolute', top: 8, left: 8, zIndex: 1, width: 20, height: 20, pointerEvents: 'none', background: `${svgUrl(marks.checked, 20)} center / contain no-repeat`
    },
    'div.mt-tile[data-selected="true"] .drag-hint': { display: 'none' },
    body: { backgroundColor: c.base },
    '.mt-app.mt-app': { background: c.mica },

    '.mt-nav.mt-nav': { minHeight: 56, border: 0, background: 'none', '&&': { padding: '0 16px 0 24px' }, '@media (max-width: 899.95px)': { '&&': { padding: '0 12px 0 4px' } } },
    // The title of a page is the largest text on it.
    '.mt-nav .mt-nav-title': { ...title, '@media (min-width: 900px)': { fontSize: 28, lineHeight: '36px' } },
    '.mt-sidebar.mt-sidebar': { border: 0, background: 'none', '&.MuiDrawer-paper': { borderRadius: '0 8px 8px 0', background: c.menuSolid } },
    '.mt-heading.mt-heading': { padding: '10px 16px 4px', fontWeight: 600 }, '.mt-views': { padding: '4px 4px 0' }, '.mt-foot': { padding: 4 },
    '.mt-add.mt-add': { padding: '0 4px 8px', gap: 2, '& > .MuiTextField-root': { width: 'auto', margin: '0 8px' } },
    '.mt-bar.mt-bar': { padding: '8px 14px 8px 24px', borderColor: c.line, '& .MuiButton-text, & .MuiButton-outlined': bare },
    '.mt-gallery .mt-bar.mt-bar': { paddingBottom: 0 }, '.mt-sort.mt-sort': { padding: '4px 24px', '& .MuiButton-text': bare },
    // The content begins where the title does.
    '@media (min-width: 900px)': { '.mt-scroll.mt-scroll:not(:has(> .mt-bar))': { paddingLeft: 24, paddingRight: 24 } },
    '.mt-row.mt-row': {
      position: 'relative', margin: '2px 0', padding: '0 12px', border: 0, borderRadius: 4, background: 'none', '& .MuiButton-startIcon': { marginRight: 14, color: c.ink },
      '&:hover, &.mt-on, &.mt-on:hover': { background: c.subtle }, '&:active': { background: c.subtleDown }, '&.Mui-focusVisible': { ...focus, outlineOffset: -2 }, ...paneMark(c.accent, 0, 16, 3, 1.5)
    },
    'div.mt-row.mt-row': { minHeight: 32, margin: '2px 4px', padding: '0 8px 0 4px' },
    '.mt-dim .mt-row.mt-on.mt-on::before': { background: c.strong },
    '.mt-folder.mt-folder': { color: dark ? '#f2c94c' : '#e0a400' },
    '.mt-search.mt-search': { padding: '8px 12px', border: 0 },

    // The sheet of the page, with the tags on it too. Where there is no pane beside it, it goes from edge to edge.
    '.mt-page': { border: `1px solid ${c.layerLine}`, borderWidth: '1px 0 0', background: c.layer },
    '.mt-sidebar:not(.MuiDrawer-paper) ~ * .mt-page': { borderLeftWidth: 1, borderRadius: '8px 0 0 0' },
    '.mt-day.mt-day': { paddingLeft: 20, '& .MuiTypography-root': { fontSize: 14, lineHeight: '20px', fontWeight: 600 }, '& .MuiTypography-caption': { fontSize: 12, fontWeight: 400 }, '& .MuiCheckbox-root': { marginRight: 4 } },
    '.mt-panel.mt-panel': { borderColor: c.line, background: 'none', '&.MuiDrawer-paper': { background: c.layer, boxShadow: '0 8px 16px rgba(0,0,0,.2)' } }
  }

  return [common(spec), {
    typography: { h6: title },
    components: {
      MuiCssBaseline: { styleOverrides: globals as never },
      MuiPaper: { styleOverrides: { outlined: { borderColor: c.cardLine, borderRadius: 4, background: c.card } } },
      MuiCard: { styleOverrides: { root: { border: `1px solid ${c.cardLine}`, borderRadius: 4, background: c.card, boxShadow: 'none', '&:hover': { background: c.controlHot } } } },
      MuiButton: {
        styleOverrides: {
          root: { lineHeight: '20px' }, text: push, outlined: push,
          contained: { ...push, color: c.onAccent, borderColor: 'rgba(255,255,255,.08)', borderBottomColor: dark ? 'rgba(0,0,0,.14)' : 'rgba(0,0,0,.4)', background: c.accent, '&:hover': { borderColor: 'rgba(255,255,255,.08)', background: c.accentHot }, '&:active': { background: c.accentDown }, '&.Mui-disabled': push['&.Mui-disabled'] },
          containedError: { background: c.redFill, '&:hover': { background: c.redFill, opacity: 0.9 }, '&:active': { background: c.redFill, opacity: 0.8 } }
        }
      },
      MuiIconButton: { styleOverrides: { root: { borderRadius: 4, transition: 'background-color .083s', '&:hover': { background: c.subtle }, '&:active': { background: c.subtleDown }, '&.Mui-focusVisible': focus } } },
      MuiCheckbox: { styleOverrides: { root: { '&&:active': { background: 'none' }, '&.Mui-focusVisible': focus } } },
      MuiRadio: { styleOverrides: { root: { '&&:active': { background: 'none' }, '&.Mui-focusVisible': focus } } },
      // The lower edge of a field is its strongest, and takes the accent when one types.
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 4, background: c.control, backgroundClip: 'padding-box', '&:hover': { background: c.controlHot }, '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: c.edge, borderBottomColor: c.strong },
            '&.Mui-focused': { background: c.input }, '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderWidth: '1px 1px 2px', borderColor: c.edge, borderBottomColor: c.accent }
          },
          notchedOutline: { borderColor: c.edge, borderBottomColor: c.strong }
        }
      },
      MuiSelect: {
        styleOverrides: {
          root: { '& .MuiOutlinedInput-notchedOutline, &:hover .MuiOutlinedInput-notchedOutline': { borderBottomColor: dark ? c.edge : c.edgeStrong } }, select: { '&&': { padding: '4px 32px 4px 11px' }, '&:focus': { background: 'none' } },
          icon: { '&&': { top: 'calc(50% - 6px)', right: 9, width: 12, height: 12, color: 'transparent', background: `${chevron(dark ? '#cfcfcf' : '#5c5c5c')} center / contain no-repeat` } }
        }
      },
      MuiTabs: { styleOverrides: { root: { '&&': { padding: '0 12px' }, background: 'none' }, indicator: { height: 3, borderRadius: 1.5, background: 'none', display: 'flex', justifyContent: 'center', '&::after': { content: '""', width: 16, height: 3, borderRadius: 1.5, background: c.accent } } } },
      MuiTab: { styleOverrides: { root: { '&&': { minHeight: 40, minWidth: 0, padding: '6px 12px' }, color: c.soft, opacity: 1, '&:hover': { color: c.ink }, '&.Mui-selected': { color: c.ink } } } },
      MuiToggleButton: { styleOverrides: { root: { borderColor: c.edge, borderRadius: 4, color: c.ink, background: c.control, '&:hover': { background: c.controlHot }, '&&.Mui-selected, &&.Mui-selected:hover': { color: c.onAccent, background: c.accent } } } },
      MuiDialog: { styleOverrides: { paper: { border: `1px solid rgba(117,117,117,.4)`, borderRadius: 8, background: c.dialog, backgroundClip: 'padding-box', boxShadow: '0 32px 64px rgba(0,0,0,.19), 0 2px 21px rgba(0,0,0,.15)' }, paperFullScreen: { border: 0, borderRadius: 0 } } },
      MuiDialogTitle: { styleOverrides: { root: { padding: '24px 24px 12px', ...title } } },
      MuiDialogContent: { styleOverrides: { root: { padding: '0 24px 24px', '.MuiDialogTitle-root + &': { paddingTop: 4 } } } },
      MuiDialogActions: { styleOverrides: { root: { padding: 24, borderTop: `1px solid ${c.cardLine}`, background: c.dialogFoot, '& .MuiButton-root': { minWidth: 120 }, '&:not(:has(> :nth-of-type(3), > .MuiTypography-root)) > .MuiButton-root': { flex: '1 1 0', maxWidth: '50%' } } } },
      // Smoke, the same in both themes.
      MuiBackdrop: { styleOverrides: { root: { backgroundColor: 'rgba(0,0,0,.3)' }, invisible: { backgroundColor: 'transparent' } } },
      MuiPopover: { styleOverrides: { paper: { border: `1px solid ${dark ? 'rgba(0,0,0,.2)' : 'rgba(0,0,0,.06)'}`, borderRadius: 8, background: c.menu, WebkitBackdropFilter: 'blur(30px) saturate(1.5)', backdropFilter: 'blur(30px) saturate(1.5)', boxShadow: '0 8px 16px rgba(0,0,0,.2)', '@media (prefers-reduced-transparency: reduce)': { background: c.menuSolid }, '& .MuiList-root': { padding: '2px 0' } } } },
      MuiAutocomplete: { styleOverrides: { paper: { border: `1px solid ${c.edge}`, borderRadius: 8, background: c.menuSolid, boxShadow: '0 8px 16px rgba(0,0,0,.2)' }, listbox: { padding: 4 }, option: { '&.MuiAutocomplete-option.MuiAutocomplete-option': { margin: '2px 0', borderRadius: 4 } } } },
      MuiMenuItem: { styleOverrides: { root: { position: 'relative', '&&': { minHeight: 32 }, margin: '2px 4px', padding: '4px 11px', borderRadius: 4, '&&.Mui-selected, &&.Mui-selected:hover': { background: c.subtle }, '&.Mui-selected::before': { content: '""', position: 'absolute', left: 0, top: 'calc(50% - 8px)', width: 3, height: 16, borderRadius: 1.5, background: c.accent } } } },
      MuiChip: { styleOverrides: { root: { borderRadius: 4 }, filled: { '&.MuiChip-colorDefault': { border: `1px solid ${c.edge}`, background: c.control } } } },
      MuiSwitch: slidingSwitch({ width: 40, height: 20, thumb: 12, gap: 4 }, { track: { border: `1px solid ${stroke}`, background: c.alt }, thumb: dark ? '#cfcfcf' : '#5c5c5c' }, { track: { borderColor: c.accent, background: c.accent }, thumb: dark ? '#000' : '#fff' }),
      MuiCircularProgress: { defaultProps: { thickness: 3.2 }, styleOverrides: { circle: { strokeLinecap: 'round' } } },
      MuiLinearProgress: { styleOverrides: { root: { '&&': { height: 3, borderRadius: 1.5 }, overflow: 'visible', background: `linear-gradient(${c.strong}, ${c.strong}) center / 100% 1px no-repeat` }, bar: { borderRadius: 1.5, background: c.accent } } },
      MuiSlider: { styleOverrides: { root: { '&&': { height: 4 } }, rail: { opacity: 1, background: c.strong }, track: { border: 0, background: c.accent }, thumb: { width: 20, height: 20, border: `4px solid ${dark ? '#454545' : '#fff'}`, background: c.accent, boxShadow: `0 0 0 1px ${c.edgeStrong}, 0 1px 3px rgba(0,0,0,.2)`, '&:hover, &.Mui-focusVisible, &.Mui-active': { borderWidth: 3, boxShadow: `0 0 0 1px ${c.edgeStrong}, 0 1px 3px rgba(0,0,0,.2)` }, '&::before': { display: 'none' } } } },
      MuiSnackbarContent: { styleOverrides: { root: { borderRadius: 8, color: c.ink, background: c.menuSolid, boxShadow: '0 8px 16px rgba(0,0,0,.25)' } } },
      MuiTooltip: { styleOverrides: { tooltip: { padding: '5px 9px', border: `1px solid ${c.edge}`, borderRadius: 4, color: c.ink, background: c.menuSolid, boxShadow: '0 4px 8px rgba(0,0,0,.14)' } } }
    }
  }]
}
