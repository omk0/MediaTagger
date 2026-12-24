import { ThemeOptions } from '@mui/material'
import { down } from './shared'
import { Css, Marks, WindowsSpec, arrow, common, folderPictures, magnifierLast, svgUrl, tileFrame, tileHover, viewer } from './winCommon'

/*
 * Windows 98, XP and Vista. Each has its name in a bar over the window; the page starts below it.
 * None had a dark theme, so theirs here keep the edges and change the colours.
 */

const TICK = 'M3 5v3l2.5 2.5L10 6V3L5.5 7.5z'

function captioned(height: number): Css {
  return {
    '.mt-caption': { height },
    '.mt-app.mt-app': { paddingTop: height }
  }
}

/** Bars to scroll with that have a face and two arrows, as they had before Windows 8. */
function scrollBars(size: number, track: string, thumb: Css, thumbHover: Css, ink: string): Css {
  const button = (way: string, turn: number) => ({
    [`*::-webkit-scrollbar-button:single-button:${way}`]: { ...thumb, display: 'block', width: size, height: size, backgroundImage: `${arrow(ink, turn)}${thumb.backgroundImage ? `, ${thumb.backgroundImage as string}` : ''}`, backgroundSize: '7px 7px, auto', backgroundPosition: 'center', backgroundRepeat: 'no-repeat, repeat' }
  })
  return {
    '*::-webkit-scrollbar': { width: size, height: size },
    '*::-webkit-scrollbar-track, *::-webkit-scrollbar-corner': { background: track },
    '*::-webkit-scrollbar-thumb': thumb,
    '*::-webkit-scrollbar-thumb:hover': thumbHover,
    ...button('vertical:decrement', 180), ...button('vertical:increment', 0),
    ...button('horizontal:decrement', 90), ...button('horizontal:increment', -90)
  }
}

/**
 * Windows 98. Every edge is made of four lines lit from the upper left, in the combinations of
 * "Design of Visual Elements": raised and sunken, each with an outer and an inner line.
 */
export function win98(dark: boolean): ThemeOptions[] {
  const c = dark ? {
    face: '#3c3c3c', light: '#4c4c4c', high: '#6e6e6e', shadow: '#202020', frame: '#000', field: '#1c1c1c', ink: '#e8e8e8', soft: '#b4b4b4', off: '#8a8a8a',
    chosen: '#2c4a9c', accent: '#8ea9f5', accentInk: '#000', caption: 'linear-gradient(to right, #10204f, #2f5aa8)', ground: '#262626', red: '#ff8a80'
  } : {
    face: '#c0c0c0', light: '#dfdfdf', high: '#fff', shadow: '#808080', frame: '#000', field: '#fff', ink: '#000', soft: '#404040', off: '#808080',
    chosen: '#000080', accent: '#000080', accentInk: '#fff', caption: 'linear-gradient(to right, #000080, #1084d0)', ground: '#808080', red: '#a00000'
  }
  const edge = (topOuter: string, topInner: string, bottomInner: string, bottomOuter: string) =>
    `inset -1px -1px ${bottomOuter}, inset 1px 1px ${topOuter}, inset -2px -2px ${bottomInner}, inset 2px 2px ${topInner}`
  const WINDOW = edge(c.light, c.high, c.shadow, c.frame)
  const BUTTON = edge(c.high, c.light, c.shadow, c.frame)
  const PRESSED = edge(c.frame, c.shadow, c.light, c.high)
  const FIELD = edge(c.shadow, c.frame, c.light, c.high)
  // On a toolbar a button has one line, and only under the pointer.
  const HOT = `inset 1px 1px ${c.high}, inset -1px -1px ${c.shadow}`
  const SET = `inset 1px 1px ${c.shadow}, inset -1px -1px ${c.high}`
  const GROOVE = { borderBottom: `1px solid ${c.shadow}`, boxShadow: `0 1px 0 ${c.high}` }
  const CHECKERS = `repeating-conic-gradient(${c.high} 0 25%, ${c.face} 0 50%) 0 0 / 2px 2px`
  const engraved = { color: c.off, textShadow: `1px 1px 0 ${c.high}`, opacity: 1 }
  const dotted = { outline: `1px dotted ${c.ink}`, outlineOffset: -4 }

  const sunkenBox = (inside: string, field = c.field) =>
    `<g shape-rendering='crispEdges'><rect width='13' height='13' fill='${c.high}'/><path d='M0 13V0h13L12 1H1v11z' fill='${c.shadow}'/><path d='M1 1h11v11H1z' fill='${c.light}'/><path d='M1 12V1h11l-1 1H2v9z' fill='${c.frame}'/><path d='M2 2h9v9H2z' fill='${field}'/></g>${inside}`
  const sunkenRing = (inside: string) =>
    `<circle cx='6.5' cy='6.5' r='4.5' fill='${c.field}'/><g fill='none' stroke-width='1'><path d='M2.3 10.7a5.9 5.9 0 0 1 8.4-8.4' stroke='${c.shadow}'/><path d='M2.3 10.7a5.9 5.9 0 0 0 8.4-8.4' stroke='${c.high}'/><path d='M3 10a4.9 4.9 0 0 1 7-7' stroke='${c.frame}'/><path d='M3 10a4.9 4.9 0 0 0 7-7' stroke='${c.light}'/></g>${inside}`
  const marks: Marks = {
    size: 13,
    empty: sunkenBox(''), checked: sunkenBox(`<path d='${TICK}' fill='${c.ink}'/>`), some: sunkenBox(`<path d='${TICK}' fill='${c.shadow}'/>`, c.light),
    radio: sunkenRing(''), dot: sunkenRing(`<circle cx='6.5' cy='6.5' r='2' fill='${c.ink}'/>`)
  }
  const spec: WindowsSpec = {
    dark, marks, font: '"MediaTagger 98", "MS Sans Serif", "Microsoft Sans Serif", Tahoma, Geneva, Verdana, sans-serif', size: 11, ink: c.ink, soft: c.soft,
    accent: c.accent, accentInk: c.accentInk, red: c.red, face: c.face, content: c.field, line: c.shadow,
    control: 23, row: 20, boxes: true, radius: 0,
    pointed: { color: '#fff', background: c.chosen, '& .MuiSvgIcon-root, & .MuiTypography-root': { color: '#fff' } }
  }
  const push = {
    minWidth: 24, padding: '3px 12px', border: 0, borderRadius: 0, color: c.ink, background: c.face, boxShadow: BUTTON,
    '&:hover': { border: 0, background: c.face, boxShadow: BUTTON },
    // Pressed, its name goes down and to the right by a pixel.
    '&:active': { boxShadow: PRESSED, padding: '4px 11px 2px 13px' },
    '&.Mui-focusVisible': dotted, '&.Mui-disabled': { ...engraved, border: 0, background: c.face, boxShadow: BUTTON }
  }
  const caption = { color: '#fff', background: c.caption, fontSize: 11, fontWeight: 700, lineHeight: '18px' }

  const globals = {
    // The font of the system has no bold cut any more, and one made up by the browser smears: Tahoma lends its own.
    '@font-face': { fontFamily: '"MediaTagger 98"', fontWeight: '100 500', src: 'local("Microsoft Sans Serif")' },
    // An object holds one of them, and of a list only the last would stay.
    '@media all': { '@font-face': { fontFamily: '"MediaTagger 98"', fontWeight: '600 900', src: 'local("Tahoma Bold")' } },
    ...captioned(22), ...viewer(c.ground, { background: c.face, boxShadow: HOT }, c.ink, c.soft, c.light), ...tileFrame(`inset 0 0 0 3px ${c.chosen}, inset 0 0 0 4px #fff`),
    ...scrollBars(16, CHECKERS, { background: c.face, backgroundColor: c.face, boxShadow: WINDOW }, {}, c.ink),
    body: { backgroundColor: c.face },
    '.mt-caption': { ...caption, height: 22, lineHeight: '18px', gap: 4, padding: '0 4px', border: `2px solid ${c.face}`, '& > .MuiSvgIcon-root': { fontSize: 14 } },
    '.mt-sidebar.mt-sidebar': { background: c.face, border: 0, '&.MuiDrawer-paper': { boxShadow: WINDOW } },
    '.mt-nav.mt-nav': { minHeight: 50, background: c.face, border: 0, ...GROOVE },
    '.mt-sidebar .mt-nav.mt-nav': { minHeight: 24, height: 24, '& .MuiIconButton-root': { padding: 2 } },
    '.mt-nav .mt-nav-title': { fontWeight: 400 },
    // The toolbar: every picture over its name, flat until it is pointed at, and checkered where it stays pressed.
    '.mt-nav .MuiTabs-root.MuiTabs-root': {
      padding: 0, boxShadow: 'none',
      '& .MuiTab-root.MuiTab-root.MuiTab-root': {
        minHeight: 44, minWidth: 62, margin: 0, padding: '3px 6px', border: 0, borderRadius: 0, background: 'none', boxShadow: 'none', '& .MuiTab-iconWrapper': { margin: '0 0 2px', fontSize: 22 },
        '&:hover': { boxShadow: HOT }, '&:active': { boxShadow: SET },
        '&.Mui-selected': { background: CHECKERS, boxShadow: SET, zIndex: 0 }
      },
      '@media (max-width: 599.95px)': { flex: 1, '& .MuiTab-root.MuiTab-root.MuiTab-root': { minWidth: 0 } }
    },
    '.mt-nav .MuiIconButton-root, .mt-search .MuiIconButton-root': { color: c.ink },
    '.mt-search.mt-search': { padding: 6, border: 0 },
    '.mt-add': { paddingBottom: 6 },
    '.mt-tree.mt-tree': { margin: '0 6px 6px', padding: '4px 3px', background: c.field, boxShadow: FIELD },
    '.mt-row.mt-row': {
      borderRadius: 0, paddingTop: 1, paddingBottom: 1, '&:hover': { background: 'none' },
      '&.mt-on, &.mt-on:hover': { color: '#fff', background: c.chosen }, '&.Mui-focusVisible': dotted
    },
    'button.mt-row.mt-row': { boxShadow: 'none', '&:hover': { boxShadow: HOT }, '&:active': { boxShadow: SET, padding: '2px 11px 0 13px' } },
    '.mt-folder.mt-folder': { color: '#e8c33a', stroke: dark ? '#000' : '#5a4a00', strokeWidth: 0.8 },
    '.mt-head': { background: c.face, ...GROOVE, paddingBottom: 4 },
    '.mt-gallery': { background: c.field },
    '.mt-day.mt-day': { paddingLeft: 6, borderBottom: `1px solid ${c.shadow}`, '& .MuiTypography-root': { fontWeight: 700 }, '& .MuiTypography-caption': { fontWeight: 400 } },
    '.mt-panel.mt-panel': { background: c.face, border: 0, boxShadow: WINDOW },
    '.mt-scroll': { background: c.field }
  }

  return [common(spec), {
    // Nothing faded or slid in yet: a window is there or it is not.
    transitions: { create: () => 'none' },
    components: {
      MuiCssBaseline: { styleOverrides: globals as never },
      MuiPaper: { styleOverrides: { outlined: { border: 0, borderRadius: 0, boxShadow: `inset 0 0 0 1px ${c.shadow}, inset 1px 1px 0 1px ${c.high}, 1px 1px 0 ${c.high}` } } },
      MuiCard: { styleOverrides: { root: { borderRadius: 0, background: c.face, boxShadow: WINDOW, padding: 2 } } },
      MuiButton: {
        styleOverrides: {
          root: { lineHeight: '15px' }, text: push, outlined: push,
          // The one Enter presses has a black line more around it.
          contained: { ...push, outline: `1px solid ${c.frame}`, '&.Mui-disabled': { ...engraved, background: c.face, boxShadow: BUTTON, outline: 0 } },
          containedError: { color: c.ink, '&:hover': { background: c.face } }
        }
      },
      MuiIconButton: { styleOverrides: { root: { borderRadius: 0, transition: 'none', '&:hover': { background: 'none', boxShadow: HOT }, '&:active': { boxShadow: SET }, '&.Mui-focusVisible': dotted } } },
      MuiCheckbox: { styleOverrides: { root: { '&&:hover, &&:active': { boxShadow: 'none' }, '&.Mui-focusVisible': dotted } } },
      MuiRadio: { styleOverrides: { root: { '&&:hover, &&:active': { boxShadow: 'none' }, '&.Mui-focusVisible': dotted } } },
      MuiOutlinedInput: { styleOverrides: { root: { borderRadius: 0, background: c.field, boxShadow: FIELD, '&.Mui-disabled': { background: c.face } }, notchedOutline: { '&&': { border: 0 } } } },
      MuiSelect: {
        styleOverrides: {
          select: { '&:focus': { background: 'none' } },
          icon: { '&&': { top: 2, right: 2, width: 16, height: 'calc(100% - 4px)', color: 'transparent', background: `${arrow(c.ink)} center / 7px no-repeat ${c.face}`, boxShadow: WINDOW, transform: 'none' } }
        }
      },
      // The tabs of a property sheet: the chosen one is taller and has no line under it.
      MuiTabs: { styleOverrides: { root: { '&&': { padding: '8px 8px 0' }, boxShadow: `inset 0 -1px ${c.high}` }, scroller: { overflow: 'visible !important' }, indicator: { display: 'none' } } },
      MuiTab: {
        styleOverrides: {
          root: {
            '&&': { minHeight: 22, minWidth: 60, marginTop: 2, padding: '3px 10px', borderRadius: '3px 3px 0 0', color: c.ink, background: c.face, opacity: 1, boxShadow: `inset 1px 0 ${c.high}, inset 0 1px ${c.high}, inset -1px 0 ${c.frame}, inset -2px 0 ${c.shadow}, inset 0 -1px ${c.high}` },
            '&&.Mui-selected': { zIndex: 1, margin: '0 -2px', padding: '5px 12px', boxShadow: `inset 1px 0 ${c.high}, inset 0 1px ${c.high}, inset -1px 0 ${c.frame}, inset -2px 0 ${c.shadow}` },
            '&.Mui-focusVisible': dotted
          }
        }
      },
      MuiToggleButton: {
        styleOverrides: { root: { '&&': { margin: 0, border: 0, borderRadius: 0, color: c.ink, boxShadow: BUTTON }, '&:hover': { background: c.face }, '&&.Mui-selected, &&.Mui-selected:hover': { background: CHECKERS, boxShadow: PRESSED } } }
      },
      MuiDialog: { styleOverrides: { paper: { padding: 3, borderRadius: 0, boxShadow: `${WINDOW}, 2px 2px 8px rgba(0,0,0,.35)` } } },
      MuiDialogTitle: { styleOverrides: { root: { ...caption, padding: '0 6px' } } },
      MuiDialogContent: { styleOverrides: { root: { padding: '11px 11px 4px' } } },
      MuiDialogActions: { styleOverrides: { root: { padding: 11, '& .MuiButton-root': { minWidth: 75 } } } },
      MuiBackdrop: { styleOverrides: { root: { backgroundColor: 'rgba(0,0,0,.12)' }, invisible: { backgroundColor: 'transparent' } } },
      MuiPopover: { styleOverrides: { paper: { padding: 3, borderRadius: 0, background: c.face, boxShadow: WINDOW, '& .MuiList-root': { padding: 0 } } } },
      MuiAutocomplete: { styleOverrides: { paper: { borderRadius: 0, background: c.field, border: `1px solid ${c.frame}`, boxShadow: 'none' }, popupIndicator: { boxShadow: 'none' } } },
      MuiMenuItem: { styleOverrides: { root: { '&&.Mui-selected': { background: 'none', fontWeight: 700 }, '&&.Mui-selected:hover': spec.pointed } } },
      MuiChip: { styleOverrides: { root: { borderRadius: 0 }, filled: { '&.MuiChip-colorDefault': { background: c.face, boxShadow: SET } } } },
      MuiLinearProgress: { styleOverrides: { root: { '&&': { height: 16, borderRadius: 0 }, padding: 2, background: c.field, boxShadow: SET }, bar: { top: 3, bottom: 3, background: `repeating-linear-gradient(to right, ${c.chosen} 0 9px, transparent 9px 11px)` } } },
      MuiSlider: { styleOverrides: { root: { '&&': { height: 2 } }, rail: { height: 4, borderRadius: 0, opacity: 1, background: c.field, boxShadow: SET }, track: { display: 'none' }, thumb: { width: 11, height: 21, borderRadius: 0, background: c.face, boxShadow: BUTTON, '&:hover, &.Mui-focusVisible, &.Mui-active': { boxShadow: BUTTON }, '&::before': { display: 'none' } } } },
      MuiAlert: { styleOverrides: { root: { borderRadius: 0 } } },
      MuiSnackbarContent: { styleOverrides: { root: { borderRadius: 0, color: c.ink, background: c.face, boxShadow: WINDOW } } },
      MuiTooltip: { styleOverrides: { tooltip: { padding: '2px 4px', border: '1px solid #000', borderRadius: 0, color: '#000', background: '#ffffe1' } } }
    }
  }]
}

/** Windows XP with its blue theme, Luna. What the pointer is over turns orange. */
export function winXp(dark: boolean): ThemeOptions[] {
  const c = dark ? {
    face: '#333336', field: '#1f1f22', content: '#1a1a1c', ink: '#e9e9ec', soft: '#b0b0b8', off: '#7c7c84', line: '#54545c', fieldLine: '#6b7a94',
    button: down('#5c5c64', '#46464c 86%', '#36363b'), buttonDown: down('#2c2c30', '#3a3a40'), buttonLine: '#0d0d10', chosen: '#3b62ad', accent: '#8ab0f5', accentInk: '#0a1430',
    caption: down('#6a6f7c', '#33363e 9%', '#2b2d34 45%', '#3b3f49 90%', '#1d1f24'), captionLine: '#101114',
    pane: down('#3a4262', '#262b42'), box: '#2d3247', boxLine: '#4a5170', boxHead: 'linear-gradient(to right, #4a5272, #353b55)', link: '#b9cdf8', linkHot: '#fff',
    bar: down('#45454a', '#333336'), tab: down('#4a4a50', '#38383d'), menu: '#2b2b2e', scroll: '#4c5a7c', scrollTo: '#3a4662', scrollInk: '#d5def5', ground: '#1a1a1c', red: '#ff8a80'
  } : {
    face: '#ece9d8', field: '#fff', content: '#fff', ink: '#000', soft: '#5a5a5a', off: '#a1a192', line: '#aca899', fieldLine: '#7f9db9',
    button: down('#fff', '#ecebe5 86%', '#d8d0c4'), buttonDown: down('#cdcac3', '#e3e3db 8%', '#e5e5de 94%', '#f2f2f1'), buttonLine: '#003c74', chosen: '#316ac5', accent: '#215dc6', accentInk: '#fff',
    caption: down('#0997ff', '#0053ee 8%', '#0050ee 40%', '#0066ff 88%', '#0066ff 93%', '#005bff 95%', '#003dd7'), captionLine: '#0831d9',
    pane: down('#7ba2e7', '#6375d6'), box: '#d6dff7', boxLine: '#fff', boxHead: 'linear-gradient(to right, #fff, #c6d3f7)', link: '#215dc6', linkHot: '#428eff',
    bar: down('#f7f6ef', '#ece9d8'), tab: down('#fff', '#fafaf9 26%', '#f0f0ea 95%', '#ecebe5'), menu: '#fff', scroll: '#c8d6fb', scrollTo: '#b5c9f7', scrollInk: '#4d6185', ground: '#eef2fb', red: '#b00000'
  }
  const HOT = 'inset -1px 1px #fff0cf, inset 1px 2px #fdd889, inset -2px 2px #fbc761, inset 2px -2px #e5a01a'
  const FOCUS = 'inset -1px 1px #cee7ff, inset 1px 2px #98b8ea, inset -2px 2px #bcd4f6, inset 2px -2px #89ade4'
  const dotted = { outline: `1px dotted ${c.ink}`, outlineOffset: -4 }

  const fill = (id: string, from: string, to: string) => `<linearGradient id='${id}' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='${from}'/><stop offset='1' stop-color='${to}'/></linearGradient>`
  const id = dark ? 'xpd' : 'xp'
  const shade = dark ? fill(id, '#17171a', '#3a3a40') : fill(id, '#dcdcd7', '#fff')
  const line = dark ? '#7f9ac0' : '#1c5180'
  const box = (inside: string) => `${shade}<rect x='.5' y='.5' width='12' height='12' fill='url(#${id})' stroke='${line}'/>${inside}`
  const ring = (inside: string) => `${shade}<circle cx='6.5' cy='6.5' r='6' fill='url(#${id})' stroke='${line}'/>${inside}`
  const marks: Marks = {
    size: 13,
    empty: box(''), checked: box(`<path d='${TICK}' fill='#21a121'/>`), some: box(`<path d='M3 3h7v7H3z' fill='#21a121'/>`),
    radio: ring(''), dot: ring(`<circle cx='6.5' cy='6.5' r='2.6' fill='#21a121'/>`)
  }
  const spec: WindowsSpec = {
    dark, marks, font: 'Tahoma, "Segoe UI", Geneva, Verdana, sans-serif', size: 11, ink: c.ink, soft: c.soft, accent: c.accent, accentInk: c.accentInk, red: c.red,
    face: c.face, content: c.content, line: c.line, control: 23, row: 21, boxes: true, radius: 0,
    pointed: { color: '#fff', background: c.chosen, '& .MuiSvgIcon-root, & .MuiTypography-root': { color: '#fff' } }
  }
  const push = {
    padding: '3px 12px', border: `1px solid ${c.buttonLine}`, borderRadius: 3, color: c.ink, background: c.button, boxShadow: 'none',
    '&:hover': { borderColor: c.buttonLine, background: c.button, boxShadow: HOT },
    '&:active': { background: c.buttonDown, boxShadow: 'none' },
    '&.Mui-focusVisible': { ...dotted, boxShadow: FOCUS },
    '&.Mui-disabled': { color: c.off, borderColor: dark ? '#4a4a50' : '#c9c7ba', background: dark ? '#3a3a3e' : '#f5f4ea' }
  }
  const caption = { color: '#fff', background: c.caption, borderRadius: '7px 7px 0 0', fontFamily: '"Trebuchet MS", Tahoma, sans-serif', fontSize: 13, fontWeight: 700, textShadow: '1px 1px 1px #0f1089' }
  const well = { margin: '0 12px', borderStyle: 'solid', borderColor: c.boxLine, borderWidth: '0 1px', background: c.box }
  const thumb = { border: `1px solid ${dark ? '#26304a' : '#fff'}`, borderRadius: 2, backgroundColor: c.scroll, backgroundImage: `linear-gradient(to right, ${c.scroll}, ${c.scrollTo})`, boxShadow: `inset 0 0 0 1px ${dark ? '#5d6d94' : '#b4c8f6'}` }

  const globals = {
    ...captioned(28), ...viewer(c.ground, { background: c.bar, borderBottom: `1px solid ${c.line}` }, c.ink, c.soft, c.box), ...tileFrame(`inset 0 0 0 4px ${c.chosen}`),
    ...scrollBars(17, dark ? '#26262a' : '#f3f3ec', thumb, { filter: 'brightness(1.05)', backgroundImage: `linear-gradient(to right, ${dark ? '#5b6b92, #4a5878' : '#d8e4ff, #c4d6ff'})` }, c.scrollInk),
    body: { backgroundColor: c.face },
    '.mt-caption': { ...caption, height: 28, gap: 5, padding: '0 8px', borderRadius: 0, borderBottom: `1px solid ${c.captionLine}` },
    '.mt-sidebar.mt-sidebar': { border: 0, background: c.pane, '&.MuiDrawer-paper': { boxShadow: '3px 0 8px rgba(0,0,0,.4)' } },

    // The task pane: boxes with a heading each, and in them links that are underlined when pointed at.
    '.mt-heading.mt-heading': {
      margin: '12px 12px 0', padding: '0 11px', height: 25, borderRadius: '4px 4px 0 0', color: c.link, background: c.boxHead, fontSize: 11, lineHeight: '25px', fontWeight: 700,
      '.mt-views > .mt-row + &': { marginTop: 16, position: 'relative', '&::before': { content: '""', position: 'absolute', left: 0, right: 0, top: -16, height: 5, border: `1px solid ${c.boxLine}`, borderTop: 0, background: c.box } }
    },
    '.mt-views > .mt-row.mt-row': { ...well, width: 'calc(100% - 24px)', padding: '2px 11px' },
    '.mt-add': { ...well, padding: '8px 10px 4px' }, '.mt-add > .mt-row.mt-row': { padding: '2px 5px', background: 'none' },
    '.mt-tree.mt-tree': { ...well, padding: '2px 4px 8px', borderWidth: '0 1px 1px' },
    '.mt-foot': { padding: '10px 12px 12px', '& > .mt-row.mt-row': { padding: '2px 11px', border: `1px solid ${c.boxLine}`, background: c.box } },
    '.mt-row.mt-row': {
      borderRadius: 0, color: c.link, '& .MuiButton-startIcon': { color: c.link },
      '&:hover': { color: c.linkHot, textDecoration: 'underline' },
      '&.mt-on': { fontWeight: 700, color: dark ? '#fff' : '#0c327d' }, '&.Mui-focusVisible': dotted
    },
    'div.mt-row.mt-row': { '&:hover': { background: 'none' }, '&.mt-on, &.mt-on:hover': { color: '#fff', background: c.chosen, textDecoration: 'none' } },
    '.mt-dim div.mt-row.mt-on.mt-on, .mt-dim div.mt-row.mt-on.mt-on:hover': { color: c.link, background: dark ? '#434a68' : '#b9c9ef' },
    '.mt-folder.mt-folder': { color: '#f3c94d', stroke: '#b8860b', strokeWidth: 0.6 },

    // The address bar says where one is.
    '.mt-nav.mt-nav': { minHeight: 36, background: c.bar, borderBottom: `1px solid ${c.line}` },
    '.mt-nav .mt-nav-title': { height: 22, padding: '0 8px', border: `1px solid ${c.fieldLine}`, background: c.field, fontSize: 11, lineHeight: '20px' },
    '.mt-nav .mt-search.mt-search': { marginLeft: 8 },
    '.mt-search.mt-search': { padding: 6, background: c.bar },
    '.mt-head': { background: c.bar, borderBottom: `1px solid ${c.line}`, paddingBottom: 5 },
    '.mt-gallery': { background: c.content }, '.mt-scroll': { background: c.content },
    // A group has its name over a line that fades out.
    '.mt-day.mt-day': {
      paddingLeft: 8, position: 'relative', '& .MuiTypography-root': { fontWeight: 700 }, '& .MuiTypography-caption': { fontWeight: 400 },
      '&::after': { content: '""', position: 'absolute', left: 14, right: '35%', bottom: 4, height: '1px', background: `linear-gradient(to right, ${dark ? '#6a86c8' : '#70bfff'}, transparent)` }
    },
    'div.mt-tile': { boxShadow: `0 0 0 1px ${dark ? '#4a4a52' : '#d0ccbf'}` },
    '.mt-panel.mt-panel': { background: c.face, borderColor: c.line }
  }

  return [common(spec), {
    components: {
      MuiCssBaseline: { styleOverrides: globals as never },
      MuiPaper: { styleOverrides: { outlined: { borderColor: dark ? c.line : '#d0d0bf', borderRadius: 4 } } },
      MuiCard: { styleOverrides: { root: { border: `1px solid ${dark ? c.line : '#d0ccbf'}`, borderRadius: 0, background: c.field, boxShadow: 'none' } } },
      MuiButton: {
        styleOverrides: {
          root: { lineHeight: '15px' }, text: push, outlined: push,
          contained: { ...push, boxShadow: FOCUS, '&.Mui-disabled': push['&.Mui-disabled'] }, containedError: { color: c.ink, '&:hover': { background: c.button } }
        }
      },
      MuiIconButton: { styleOverrides: { root: { border: '1px solid transparent', borderRadius: 3, '&:hover': { borderColor: dark ? '#6a6a74' : '#cecec3', background: dark ? '#4a4a50' : down('#fdfdfa', '#f0efe6') }, '&:active': { background: dark ? '#2a2a2e' : '#dedcd0' }, '&.Mui-focusVisible': dotted } } },
      MuiCheckbox: { styleOverrides: { root: { '&&': { border: 0 }, '&.Mui-focusVisible': dotted } } },
      MuiRadio: { styleOverrides: { root: { '&&': { border: 0 }, '&.Mui-focusVisible': dotted } } },
      MuiOutlinedInput: { styleOverrides: { root: { borderRadius: 0, background: c.field, '&:hover .MuiOutlinedInput-notchedOutline, &.Mui-focused .MuiOutlinedInput-notchedOutline': { borderWidth: 1, borderColor: c.fieldLine } }, notchedOutline: { borderColor: c.fieldLine } } },
      MuiSelect: {
        styleOverrides: {
          select: { '&:focus': { background: 'none' } },
          icon: { '&&': { top: 2, right: 2, width: 15, height: 'calc(100% - 4px)', borderRadius: 2, color: 'transparent', background: `${arrow(c.scrollInk)} center / 7px no-repeat, linear-gradient(${dark ? '#5b6b92, #3a4662' : '#e1eafe, #aec8f7'})`, transform: 'none' } }
        }
      },
      MuiTabs: { styleOverrides: { root: { '&&': { padding: '8px 8px 0' }, background: c.face, boxShadow: `inset 0 -1px ${dark ? c.line : '#919b9c'}` }, indicator: { display: 'none' } } },
      MuiTab: {
        styleOverrides: {
          root: {
            '&&': { minHeight: 21, minWidth: 60, marginTop: 2, marginRight: 2, padding: '3px 12px', border: `1px solid ${dark ? c.line : '#91a7b4'}`, borderRadius: '3px 3px 0 0', color: c.ink, background: c.tab, opacity: 1 },
            '&&:hover, &&.Mui-selected': { borderTopColor: '#e68b2c', boxShadow: 'inset 0 2px #ffc73c' },
            '&&.Mui-selected': { marginTop: 0, padding: '4px 13px', borderBottomColor: dark ? c.content : '#fcfcfe', background: dark ? c.content : '#fcfcfe' }, '&.Mui-focusVisible': dotted
          }
        }
      },
      MuiToggleButton: { styleOverrides: { root: { borderColor: c.buttonLine, color: c.ink, background: c.button, '&:hover': { background: c.button, boxShadow: HOT }, '&&.Mui-selected, &&.Mui-selected:hover': { color: c.ink, background: c.buttonDown, fontWeight: 700 } } } },
      MuiDialog: { styleOverrides: { paper: { border: `3px solid ${dark ? '#2b2d34' : '#0855dd'}`, borderTop: 0, borderRadius: '8px 8px 0 0', boxShadow: '3px 3px 10px rgba(0,0,0,.4)' }, paperFullScreen: { borderRadius: 0 } } },
      MuiDialogTitle: { styleOverrides: { root: { ...caption, padding: '0 8px', lineHeight: '28px', borderRadius: '5px 5px 0 0', flexShrink: 0 } } },
      MuiDialogContent: { styleOverrides: { root: { padding: '11px 11px 4px' } } },
      MuiDialogActions: { styleOverrides: { root: { padding: 11, '& .MuiButton-root': { minWidth: 75 } } } },
      MuiBackdrop: { styleOverrides: { root: { backgroundColor: 'rgba(0,0,0,.15)' }, invisible: { backgroundColor: 'transparent' } } },
      MuiPopover: { styleOverrides: { paper: { padding: 2, border: `1px solid ${c.line}`, borderRadius: 0, background: c.menu, boxShadow: '3px 3px 4px rgba(0,0,0,.35)', '& .MuiList-root': { padding: 0 } } } },
      MuiAutocomplete: { styleOverrides: { paper: { border: `1px solid ${c.fieldLine}`, borderRadius: 0, background: c.field, boxShadow: '3px 3px 4px rgba(0,0,0,.3)' } } },
      MuiMenuItem: { styleOverrides: { root: { '&&.Mui-selected': { background: 'none', fontWeight: 700 }, '&&.Mui-selected:hover': spec.pointed } } },
      MuiChip: { styleOverrides: { root: { borderRadius: 3 }, filled: { '&.MuiChip-colorDefault': { background: c.box } } } },
      MuiLinearProgress: { styleOverrides: { root: { '&&': { height: 15, borderRadius: 3 }, border: `1px solid ${dark ? '#777' : '#686868'}`, background: c.field }, bar: { top: 2, bottom: 2, background: `repeating-linear-gradient(to right, transparent 0 2px, ${dark ? '#3da63d' : '#3fd03f'} 2px 10px)`, boxShadow: 'inset 0 3px 3px rgba(255,255,255,.55)' } } },
      MuiSlider: { styleOverrides: { root: { '&&': { height: 3 } }, rail: { height: 4, borderRadius: 2, opacity: 1, border: `1px solid ${dark ? '#666' : '#9d9c99'}`, background: dark ? '#222' : '#f0f0ea' }, track: { display: 'none' }, thumb: { width: 11, height: 20, borderRadius: '2px 2px 5px 5px', border: `1px solid ${dark ? '#0d0d10' : '#778892'}`, background: c.button, boxShadow: 'inset 0 -3px #21c121', '&:hover, &.Mui-focusVisible, &.Mui-active': { boxShadow: 'inset 0 -3px #e79715' }, '&::before': { display: 'none' } } } },
      MuiSnackbarContent: { styleOverrides: { root: { border: '1px solid #000', borderRadius: 7, color: '#000', background: '#ffffe1' } } },
      MuiTooltip: { styleOverrides: { tooltip: { padding: '2px 5px', border: '1px solid #000', borderRadius: 0, color: '#000', background: '#ffffe1', boxShadow: '2px 2px 3px rgba(0,0,0,.3)' } } }
    }
  }]
}

/**
 * Windows Vista, by its Explorer and its Photo Gallery: a frame of blue glass with the address and
 * the search field on it, a glossy teal command bar with white names, links in the navigation pane.
 */
export function winVista(dark: boolean): ThemeOptions[] {
  const CAPTION = 28
  const ADDRESS = 38
  const c = dark ? {
    face: '#2d3136', field: '#1d2024', content: '#15191d', ink: '#e9edf2', soft: '#a7b0bb', off: '#737c86', line: '#444b54', fieldLine: '#59626d',
    title: '#8fbdf5', accent: '#7ab8f5', accentInk: '#06203c', link: '#7ab8f5', glassGround: '#171c22',
    button: down('#4a5058 45%', '#3e444b 45%', '#33383e'), buttonHot: down('#4d6a82 45%', '#355a78 45%', '#3b6c90'), buttonDown: down('#27475e', '#2b5877 50%', '#1f4a68 50%', '#2a6288'), buttonLine: '#15181b', buttonHotLine: '#6fb2dd', inner: 'inset 0 0 0 1px rgba(255,255,255,.12)',
    bar: ['#02283f', '#0b3c46'], barLine: '#0a0d10', pane: '#1b2025', chosen: down('#24495a', '#1b5068'), chosenLine: '#4aa3c7', hot: down('#232e36', '#22343e'), hotLine: '#33596a', foot: '#262a2f', menu: '#2b2f34', ground: '#1c2128', scroll: '#4a5159', track: '#23272b', red: '#ff8a80'
  } : {
    face: '#f0f0f0', field: '#fff', content: '#fff', ink: '#000', soft: '#5a6370', off: '#838383', line: '#d5dfe5', fieldLine: '#abadb3',
    title: '#003399', accent: '#0066cc', accentInk: '#fff', link: '#0066cc', glassGround: '#5fa9ee',
    button: down('#f2f2f2 45%', '#ebebeb 45%', '#cfcfcf'), buttonHot: down('#eaf6fd 45%', '#bee6fd 45%', '#a7d9f5'), buttonDown: down('#e5f4fc', '#c4e5f6 50%', '#98d1ef 50%', '#68b3db'), buttonLine: '#707070', buttonHotLine: '#3c7fb1', inner: 'inset 0 0 0 1px rgba(255,255,255,.8)',
    bar: ['#064974', '#196976'], barLine: '#6b99a3', pane: '#fcfcfc', chosen: down('#f2f9fd', '#c4e8fa'), chosenLine: '#99defd', hot: down('#f8fcfe', '#e3f4fd'), hotLine: '#c3e7f7', foot: '#f0f0f0', menu: '#f0f0f0', ground: '#eef3fa', scroll: '#d6d6d6', track: '#f0f0f0', red: '#b00000'
  }
  // One sheet of glass from the title to the address bar. What shines through it are wide slanting bands.
  const bands = (light: number, shade: number) => `linear-gradient(112deg, rgba(255,255,255,${light}) 9%, transparent 16% 21%, rgba(0,50,130,${shade}) 25% 33%, rgba(255,255,255,${light * 0.8}) 37% 43%, transparent 49%, rgba(0,50,130,${shade * 0.7}) 60% 66%, rgba(255,255,255,${light}) 71% 77%, transparent 86%)`
  const GLASS = { background: `${dark ? bands(0.09, 0.14) : bands(0.4, 0.42)}, linear-gradient(${dark ? 'rgba(255,255,255,.2), rgba(255,255,255,.03) 14px, transparent' : 'rgba(255,255,255,.5), rgba(255,255,255,.12) 14px, rgba(255,255,255,.12)'}), ${c.glassGround}` }
  const glassAt = (top: number) => ({ ...GLASS, backgroundSize: `100% ${CAPTION + ADDRESS}px`, backgroundPosition: `0 ${-top}px` })
  // Light falls on the upper half of a command bar and comes back along its lower edge, however high it is.
  const gloss = (top: number, bottom: number) => `linear-gradient(rgba(255,255,255,${top}), rgba(255,255,255,${top * 0.45}) 15px, transparent 16px), linear-gradient(to top, rgba(255,255,255,${bottom}), transparent 14px)`
  const BAR = { background: `${gloss(dark ? 0.26 : 0.46, dark ? 0.1 : 0.2)}, linear-gradient(to right, ${c.bar[0]}, ${c.bar[1]})`, color: '#fff' }
  const focus = { outline: `1px dotted ${c.ink}`, outlineOffset: -4 }
  const chosen = { color: c.ink, background: c.chosen, boxShadow: `inset 0 0 0 1px ${c.chosenLine}, inset 0 0 0 2px rgba(255,255,255,${dark ? 0.08 : 0.5})`, borderRadius: 3 }
  const hot = { color: c.ink, background: c.hot, boxShadow: `inset 0 0 0 1px ${c.hotLine}, inset 0 0 0 2px rgba(255,255,255,${dark ? 0.05 : 0.6})`, borderRadius: 3 }

  const id = dark ? 'wvd' : 'wv'
  const shade = `<linearGradient id='${id}' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='${dark ? '#15181b' : '#cbcfd5'}'/><stop offset='1' stop-color='${dark ? '#43494f' : '#f6f6f6'}'/></linearGradient>`
  const [outer, inner, mark] = dark ? ['#8a949f', '#2c3136', '#a9cdf7'] : ['#8e8f8f', '#f4f4f4', '#31347c']
  const box = (inside: string) => `${shade}<rect x='.5' y='.5' width='12' height='12' fill='${inner}' stroke='${outer}'/><rect x='2.5' y='2.5' width='8' height='8' fill='url(#${id})' stroke='${dark ? '#59626d' : '#aeb3b9'}'/>${inside}`
  const ring = (inside: string) => `${shade}<circle cx='6.5' cy='6.5' r='6' fill='${inner}' stroke='${outer}'/><circle cx='6.5' cy='6.5' r='4' fill='url(#${id})' stroke='${dark ? '#59626d' : '#aeb3b9'}'/>${inside}`
  const marks: Marks = {
    size: 13,
    empty: box(''), checked: box(`<path d='M3 6.4l2.4 3 4.4-6.8' fill='none' stroke='${mark}' stroke-width='2'/>`), some: box(`<path d='M3.5 3.5h6v6h-6z' fill='${mark}'/>`),
    radio: ring(''), dot: ring(`<circle cx='6.5' cy='6.5' r='2.7' fill='${dark ? '#6fb2ee' : '#1f6da8'}'/><circle cx='5.8' cy='5.6' r='1' fill='#fff' opacity='.7'/>`)
  }
  const spec: WindowsSpec = {
    dark, marks, font: '"Segoe UI", "Noto Sans", Tahoma, sans-serif', size: 12, ink: c.ink, soft: c.soft, accent: c.accent, accentInk: c.accentInk, red: c.red,
    face: c.face, content: c.content, line: c.line, control: 23, row: 22, boxes: true, radius: 0, pointed: hot
  }
  // The edges of a field: the upper one is the darkest.
  const edges = dark ? { rest: '#59626d', hot: '#7fa9c9', typed: '#7fc1ee' }
    : { rest: '#abadb3 #dbdfe6 #e3e9ef #e2e3ea', hot: '#5794bf #b7d5ea #c7e2f1 #c5daed', typed: '#3d7bad #a4c9e3 #b7d9ed #b5cfe7' }
  // A command: without edges until it is pointed at, on the page and, lit from above, on the bar.
  const command = {
    minWidth: 0, padding: '2px 8px', border: '1px solid transparent', color: c.ink, background: 'none', boxShadow: 'none',
    '&:hover': { borderColor: c.hotLine, background: c.hot, boxShadow: c.inner }, '&:active': { borderColor: c.chosenLine, background: c.chosen, boxShadow: 'none' },
    '&.Mui-disabled': { color: c.off, background: 'none' }
  }
  const barCommand = {
    ...command, color: '#fff', textShadow: '0 1px 1px rgba(0,0,0,.5)',
    '&:hover': { borderColor: 'rgba(255,255,255,.5)', background: down('rgba(255,255,255,.45)', 'rgba(255,255,255,.2) 50%', 'rgba(160,230,255,.08) 50%', 'rgba(160,240,255,.4)'), boxShadow: '0 0 0 1px rgba(0,30,50,.45)' },
    '&:active': { borderColor: 'rgba(255,255,255,.3)', background: 'rgba(0,20,40,.4)', boxShadow: '0 0 0 1px rgba(0,30,50,.45)' }, '&.Mui-disabled': { color: 'rgba(255,255,255,.5)', background: 'none' }
  }
  const PICTURE = svgUrl(`<linearGradient id='s' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#3f97e0'/><stop offset='1' stop-color='#d3ecff'/></linearGradient><rect x='1.5' y='3' width='17' height='14' fill='#fff' stroke='#7b8da3'/><path d='M3 4.5h14v11H3z' fill='url(#s)'/><circle cx='13.6' cy='7.6' r='1.6' fill='#fff6b8'/><path d='M3 15.5V13l4-4.2 3.4 3.7 2-2 4.6 4.3v.7z' fill='#4d973a'/>`, 20)
  const FOLDER = svgUrl(`<linearGradient id='f' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#fff6cf'/><stop offset='1' stop-color='#f6d36c'/></linearGradient><path d='M2.5 4.5h5.6l1.4 1.8h7.6v9.7H2.5z' fill='#e7b84a' stroke='#b88a26' stroke-width='.8'/><path d='M4.2 8h15l-2 8.3H2.4z' fill='url(#f)' stroke='#c2942f' stroke-width='.8'/>`, 20)
  // The icons of Aero were pictures in many colours.
  const VIEW_COLOURS = dark ? ['#6db3f2', '#86c96a', '#5cc2a0', '#f0ac52', '#f0776c', '#e6c04c', '#9db4d6'] : ['#2b78c9', '#4c8f2f', '#1f8f74', '#d67a10', '#c5362b', '#bf8a00', '#58749c']

  const push = {
    padding: '2px 12px', border: `1px solid ${c.buttonLine}`, borderRadius: 3, color: c.ink, background: c.button, boxShadow: c.inner,
    '&:hover': { borderColor: c.buttonHotLine, background: c.buttonHot, boxShadow: c.inner },
    '&:active': { borderColor: c.buttonHotLine, background: c.buttonDown, boxShadow: 'inset 1px 1px 2px rgba(0,0,0,.3)' },
    '&.Mui-focusVisible': focus,
    '&.Mui-disabled': { color: c.off, borderColor: dark ? '#3a4047' : '#adb2b5', background: dark ? '#2f343a' : '#f4f4f4', boxShadow: 'none' }
  }
  const thumb = { border: `1px solid ${dark ? '#5b636c' : '#979797'}`, borderRadius: 2, backgroundColor: c.scroll, backgroundImage: `linear-gradient(to right, ${dark ? '#565e67 45%, #474e56 45%, #4d555d' : '#f5f5f5 45%, #dfdfdf 45%, #d0d0d0'})` }

  const globals = {
    ...captioned(CAPTION), ...magnifierLast, ...folderPictures(FOLDER, PICTURE),
    // The toolbar of the Photo Gallery was nearly black.
    ...viewer(dark ? c.ground : '#eef3fa', { background: down('#787d89', '#49516d 30%', '#2a2e3d 49%', '#101015 50%', '#15161f 80%', '#313e60'), borderBottom: '1px solid #05070c' }, '#fff', '#c3ccd8', '#3a434d'),
    ...scrollBars(17, c.track, thumb, { borderColor: c.buttonHotLine, backgroundImage: `linear-gradient(to right, ${dark ? '#4d6a82 45%, #355a78 45%, #3b6c90' : '#e3f4fc 45%, #bee6fd 45%, #a9dbf6'})` }, dark ? '#c3ccd6' : '#505050'),
    body: { backgroundColor: c.face },
    '@keyframes mt-glow': { '50%': { boxShadow: `${c.inner}, inset 0 0 4px 2px ${dark ? '#58b7ee' : '#34c6f4'}` } },
    '.mt-caption': { ...glassAt(0), height: CAPTION, gap: 6, padding: '0 10px', color: dark ? '#fff' : '#000', fontSize: 12, textShadow: dark ? '0 0 8px #000' : '0 0 8px #fff, 0 0 8px #fff, 0 0 12px #fff', '& > .MuiSvgIcon-root': { color: c.accent } },

    // The address bar goes the whole width of the window, over the navigation pane.
    '.mt-app.mt-app': { paddingTop: CAPTION + ADDRESS },
    '.mt-nav.mt-nav': { ...glassAt(CAPTION), position: 'fixed', top: CAPTION, left: 0, right: 0, zIndex: 4, height: ADDRESS, borderBottom: `1px solid ${dark ? '#000' : '#4d7ba6'}` },
    '.mt-nav .mt-nav-title': { height: 24, padding: '0 10px', border: `1px solid ${dark ? '#59626d' : '#5f86ad'}`, borderRadius: 2, background: dark ? c.field : 'rgba(255,255,255,.88)', fontSize: 12, lineHeight: '22px', '&::before': { content: '"▸"', marginRight: 7, paddingLeft: 23, color: c.soft, background: `${PICTURE} left center / 16px no-repeat` } },
    '.mt-nav .mt-search.mt-search': { flex: '0 1 340px', marginLeft: 6 },
    '.mt-nav .mt-search .MuiOutlinedInput-notchedOutline.MuiOutlinedInput-notchedOutline': { borderColor: dark ? '#59626d' : '#5f86ad' },
    '.mt-nav .mt-search .MuiOutlinedInput-root': { background: dark ? c.field : 'rgba(255,255,255,.88)' }, '.mt-search .MuiInputBase-input::placeholder': { fontStyle: 'italic' },
    '.mt-search.mt-search': { padding: 6 }, 'div:not(.mt-nav) > .mt-search': { background: c.glassGround },

    '.mt-sidebar.mt-sidebar': { background: c.pane, borderColor: c.line, '&.MuiDrawer-paper': { boxShadow: '3px 0 10px rgba(0,0,0,.4)' } },
    '.mt-heading.mt-heading': { padding: '10px 6px 4px', color: c.soft },
    // The favorite links are over the folders, which have a band of their own to open and close them.
    '.mt-views > .mt-heading:last-child': {
      margin: '8px -6px 4px', padding: '4px 12px', borderTop: `1px solid ${dark ? '#39424c' : '#dfe5e9'}`, color: dark ? '#8fbdf5' : '#1e4d92', background: dark ? down('#28303a', '#1b2025') : down('#eef5fb', '#fcfcfc')
    },
    '.mt-views .mt-row.mt-row': { minHeight: 24, color: c.link, '&:hover, &.mt-on': { color: c.ink } },
    '.mt-views': { padding: '0 6px' }, '.mt-add.mt-add': { padding: '0 6px 4px', '& > .MuiTextField-root': { width: 'auto', margin: '2px 8px 4px 18px' } },
    ...Object.fromEntries(VIEW_COLOURS.map((colour, i) => [`.mt-views .mt-row.mt-row:nth-of-type(${i + 1}) .MuiButton-startIcon`, { color: colour, ...(dark ? {} : { filter: 'drop-shadow(0 1px 0 #fff) drop-shadow(0 1px 1px rgba(0,0,0,.3))' }) }])),
    '.mt-add .mt-row .MuiButton-startIcon.MuiButton-startIcon': { '& svg': { color: 'transparent', background: `${FOLDER} center / contain no-repeat` } }, '.mt-foot': { padding: 6, borderTop: `1px solid ${c.line}` },
    '.mt-row.mt-row': {
      padding: '1px 8px 1px 18px', borderRadius: 3, background: 'none', boxShadow: 'none', '& .MuiButton-startIcon': { color: c.accent, marginRight: 6 },
      '&:hover': hot, '&.mt-on': chosen, '&.mt-on:hover': chosen, '&.Mui-focusVisible': focus
    },
    'div.mt-row.mt-row': { margin: '0 6px' },
    '.mt-dim .mt-row.mt-on.mt-on, .mt-dim .mt-row.mt-on.mt-on:hover': { background: dark ? '#30363d' : down('#fafafb', '#e5e5e5'), boxShadow: `inset 0 0 0 1px ${dark ? '#4b535c' : '#d9d9d9'}` },

    // The command bar. Under it, on the page, is how the photos are arranged.
    '.mt-bar.mt-bar': {
      ...BAR, minHeight: 32, padding: '3px 8px 3px 14px', borderBottom: `1px solid ${c.barLine}`,
      '& .MuiTypography-root, & .MuiSvgIcon-root, & .MuiIconButton-root': { color: 'inherit' }, '& .MuiButton-text, & .MuiButton-outlined': barCommand
    },
    '.mt-sort.mt-sort': {
      padding: '6px 14px 2px', '& .MuiButton-text': command,
      '& .MuiOutlinedInput-root.MuiOutlinedInput-root': { background: 'none', boxShadow: 'none', '&:hover': { background: c.hot } }, '& .MuiOutlinedInput-root:not(:hover) .MuiOutlinedInput-notchedOutline': { borderColor: 'transparent' }
    },
    '.mt-scroll .MuiTypography-subtitle2': { color: c.title, fontWeight: 400 },
    '.mt-page': { background: c.content }, '.mt-panel .MuiButton-fullWidth.MuiButton-contained': { display: 'flex', width: 'auto', minWidth: 75, marginLeft: 'auto' },
    '.mt-gallery': { background: c.content }, '.mt-scroll': { background: c.content },
    // The line goes on from the name of a group to the edge.
    '.mt-day.mt-day': {
      paddingLeft: 8, '& .MuiTypography-root': { color: c.title, fontWeight: 400 }, '& .MuiTypography-caption': { color: c.soft },
      '&::after': { content: '""', flex: 1, height: '1px', marginLeft: 8, background: dark ? '#3a4654' : '#e2e8f3' }
    },
    // A print with a white margin, lying on the page.
    'div.mt-tile': { border: `3px solid ${dark ? '#6f7981' : '#fff'}`, boxShadow: `0 0 0 1px ${dark ? '#000' : '#c4c9d0'}, 2px 3px 5px rgba(0,0,0,${dark ? 0.7 : 0.35})` },
    '@media (hover: hover)': { 'div.mt-tile.mt-tile:hover': { boxShadow: `0 0 0 1px ${dark ? '#4aa3c7' : '#8fd6f7'}, 0 0 8px 3px ${dark ? 'rgba(74,163,199,.55)' : 'rgba(110,200,245,.75)'}` } },
    // Chosen, it lies on a plate, as an item of a folder does.
    'div.mt-tile.mt-tile[data-selected="true"]': { boxShadow: `0 0 0 4px ${dark ? '#245a72' : '#cfeefc'}, 0 0 0 5px ${dark ? '#4aa3c7' : '#6fc9f0'}` },
    // What the details pane says of a file lies on the palest blue.
    '.mt-panel.mt-panel': { background: dark ? 'linear-gradient(to right, #20282e, #1b3140)' : 'linear-gradient(to right, #f1fbfe 35%, #dcf0f9 70%, #bddaf0)', borderColor: dark ? '#3a424c' : '#a9c6dc' }
  }

  return [common(spec), {
    typography: { subtitle2: { color: 'inherit', fontWeight: 600 }, h6: { fontSize: 16, color: c.title } },
    components: {
      MuiCssBaseline: { styleOverrides: globals as never },
      MuiPaper: { styleOverrides: { outlined: { borderColor: c.line, borderRadius: 3 } } },
      MuiCard: { styleOverrides: { root: { border: `1px solid ${c.line}`, borderRadius: 3, background: c.field, boxShadow: 'none', '&:hover': { borderColor: c.hotLine } } } },
      MuiButton: {
        styleOverrides: {
          root: { lineHeight: '17px' }, text: push, outlined: push,
          // The default button of a dialog glows, now more, now less.
          contained: {
            ...push, borderColor: c.buttonHotLine,
            '.MuiDialogActions-root &:not(:hover):not(.Mui-disabled)': { boxShadow: `${c.inner}, inset 0 0 0 1px ${dark ? '#3f86b5' : '#6fcdf5'}`, '@media (prefers-reduced-motion: no-preference)': { animation: 'mt-glow 2s ease-in-out infinite' } }
          }, containedError: { color: c.ink, '&:hover': { background: c.buttonHot } }
        }
      },
      MuiIconButton: { styleOverrides: { root: { borderRadius: 3, '&:hover': { background: c.hot, boxShadow: `inset 0 0 0 1px ${c.hotLine}` }, '&:active': { background: c.chosen }, '&.Mui-focusVisible': focus } } },
      MuiCheckbox: { styleOverrides: { root: { '&&:hover, &&:active': { background: 'none', boxShadow: 'none' }, '&.Mui-focusVisible': focus } } },
      MuiRadio: { styleOverrides: { root: { '&&:hover, &&:active': { background: 'none', boxShadow: 'none' }, '&.Mui-focusVisible': focus } } },
      MuiOutlinedInput: { styleOverrides: { root: { borderRadius: 2, background: c.field, '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: edges.hot }, '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderWidth: 1, borderColor: edges.typed } }, notchedOutline: { borderColor: edges.rest } } },
      MuiSelect: {
        styleOverrides: {
          // A list to choose from has the face of a button.
          root: { borderRadius: 3, background: c.button, boxShadow: c.inner, '& .MuiOutlinedInput-notchedOutline': { borderColor: c.buttonLine }, '&:hover': { background: c.buttonHot }, '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: c.buttonHotLine } }, select: { '&:focus': { background: 'none' } },
          icon: { '&&': { top: 'calc(50% - 4px)', right: 7, width: 7, height: 7, color: 'transparent', background: `${arrow(c.ink)} center / 7px no-repeat` } }
        }
      },
      MuiTabs: { styleOverrides: { root: { '&&': { padding: '8px 8px 0' }, background: c.face, boxShadow: `inset 0 -1px ${dark ? c.line : '#8e8f8f'}` }, indicator: { display: 'none' } } },
      MuiTab: {
        styleOverrides: {
          root: {
            '&&': { minHeight: 22, minWidth: 60, margin: '2px 0 0 -1px', padding: '2px 10px', border: `1px solid ${dark ? c.line : '#8e8f8f'}`, color: c.ink, background: c.button, opacity: 1 },
            '&&:hover': { background: c.buttonHot },
            '&&.Mui-selected': { zIndex: 1, marginTop: 0, padding: '3px 12px 4px', borderBottomColor: c.content, background: c.content }, '&.Mui-focusVisible': focus
          }
        }
      },
      MuiToggleButton: { styleOverrides: { root: { borderColor: c.buttonLine, borderRadius: 3, color: c.ink, background: c.button, '&:hover': { background: c.buttonHot }, '&&.Mui-selected, &&.Mui-selected:hover': { color: c.ink, background: c.buttonDown, boxShadow: 'inset 1px 1px 2px rgba(0,0,0,.3)' } } } },
      // The name is on the glass of the frame. Inside, white where the question is and grey under the buttons.
      MuiDialog: {
        styleOverrides: {
          paper: { padding: '0 7px 7px', border: `1px solid ${dark ? '#000' : '#4c5f73'}`, borderRadius: 7, ...GLASS, boxShadow: `inset 0 0 0 1px rgba(255,255,255,${dark ? 0.2 : 0.7}), 0 4px 22px rgba(0,0,0,.5)` },
          paperFullScreen: { padding: 0, border: 0, borderRadius: 0, boxShadow: 'none' }
        }
      },
      MuiDialogTitle: { styleOverrides: { root: { padding: '6px 3px !important', fontSize: 12, lineHeight: '16px', fontWeight: 400, color: dark ? '#fff' : '#000', textShadow: dark ? '0 0 8px #000' : '0 0 8px #fff, 0 0 8px #fff' } } },
      MuiDialogContent: {
        styleOverrides: {
          root: {
            padding: 11, border: `1px solid ${dark ? '#000' : '#71869c'}`, borderBottom: 0, background: c.content, '.MuiDialogTitle-root + &': { paddingTop: 11 },
            // What Windows calls the main instruction, over each part.
            '& .MuiTypography-subtitle2': { fontSize: 15, fontWeight: 400, color: c.title }
          }
        }
      },
      MuiDialogActions: { styleOverrides: { root: { padding: 11, border: `1px solid ${dark ? '#000' : '#71869c'}`, borderTopColor: dark ? '#3a4047' : '#dfdfdf', background: c.foot, '& .MuiButton-root': { minWidth: 75 } } } },
      MuiBackdrop: { styleOverrides: { root: { backgroundColor: 'rgba(0,0,0,.15)' }, invisible: { backgroundColor: 'transparent' } } },
      MuiPopover: { styleOverrides: { paper: { padding: 2, border: `1px solid ${dark ? '#59626d' : '#979797'}`, borderRadius: 0, background: c.menu, boxShadow: '4px 4px 4px -1px rgba(0,0,0,.4)', '& .MuiList-root': { padding: 0 } } } },
      MuiAutocomplete: { styleOverrides: { paper: { border: `1px solid ${dark ? '#59626d' : '#979797'}`, borderRadius: 0, background: c.field, boxShadow: '4px 4px 4px -1px rgba(0,0,0,.35)' } } },
      MuiMenuItem: { styleOverrides: { root: { '&&.Mui-selected': chosen, '&&.Mui-selected:hover': chosen } } },
      MuiChip: { styleOverrides: { root: { borderRadius: 3 }, filled: { '&.MuiChip-colorDefault': { background: dark ? '#3a434d' : '#e3ecf7' } } } },
      MuiLinearProgress: { styleOverrides: { root: { '&&': { height: 15, borderRadius: 3 }, border: `1px solid ${dark ? '#666' : '#b2b2b2'}`, background: dark ? down('#3a3f45', '#23272b') : down('#fdfdfd', '#dbdbdb 50%', '#cbcbcb 50%', '#e2e2e2') }, bar: { background: down('#ade9b0', '#6bd873 45%', '#0fbf2a 50%', '#3ae256') } } },
      MuiSlider: { styleOverrides: { root: { '&&': { height: 3 } }, rail: { height: 4, borderRadius: 1, opacity: 1, border: `1px solid ${dark ? '#59626d' : '#b0b0b0'}`, background: dark ? '#1d2024' : '#e7eaea' }, track: { display: 'none' }, thumb: { width: 11, height: 20, borderRadius: '2px 2px 5px 5px', border: `1px solid ${c.buttonLine}`, background: c.button, boxShadow: c.inner, '&:hover, &.Mui-focusVisible, &.Mui-active': { background: c.buttonHot, boxShadow: c.inner }, '&::before': { display: 'none' } } } },
      MuiSnackbarContent: { styleOverrides: { root: { border: `1px solid ${dark ? '#59626d' : '#767676'}`, borderRadius: 7, color: c.ink, background: dark ? '#2f343a' : down('#fff', '#e4e5f0') } } },
      MuiTooltip: { styleOverrides: { tooltip: { padding: '3px 7px', border: `1px solid ${dark ? '#59626d' : '#767676'}`, borderRadius: 3, color: dark ? '#e9edf2' : '#4c4c4c', background: dark ? '#2f343a' : down('#fff', '#e4e5f0'), boxShadow: '2px 2px 4px rgba(0,0,0,.35)' } } }
    }
  }]
}
