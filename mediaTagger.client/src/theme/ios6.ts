import { ThemeOptions } from '@mui/material'
import { down, pickedMark } from './shared'

/*
 * iOS 6 and earlier: surfaces with light from above. As on the devices, a phone has blue bars
 * and anything wider an iPad's silver ones; a black style stands in for the dark theme, which
 * there was none of. The same colours as on the pages for old browsers (Legacy/ios6.css).
 */

const WIDE = '@media (min-width: 600px)'

function palette(dark: boolean) {
  return dark ? {
    cloth: '#2b2d31',
    clothImage: 'linear-gradient(to right, rgba(255,255,255,.035) 1px, transparent 1px), linear-gradient(to bottom, rgba(0,0,0,.14) 1px, transparent 1px)',
    clothSize: '3px 3px',
    sheet: '#232529', cell: '#3b3e43', line: '#111', cellBorder: '#0f1012',
    ink: '#fff', soft: '#b9bec8', link: '#8fb4ee', etch: '0 1px 0 rgba(0,0,0,.8)',
    bar: down('#6b6b6b 0%', '#363636 50%', '#1d1d1d 50%', '#111 100%'), barLine: '#000',
    wideBar: down('#6b6b6b 0%', '#363636 50%', '#1d1d1d 50%', '#111 100%'), wideBarLine: '#000',
    title: '#fff', wideTitle: '#fff', titleShadow: '0 -1px 0 rgba(0,0,0,.7)', wideTitleShadow: '0 -1px 0 rgba(0,0,0,.7)',
    barButton: down('#707070 0%', '#3c3c3c 50%', '#262626 50%', '#2b2b2b 100%'), barButtonLine: '#000',
    wideBarButton: down('#707070 0%', '#3c3c3c 50%', '#262626 50%', '#2b2b2b 100%'), wideBarButtonLine: '#000',
    button: down('#5a5d63', '#33353a'), buttonLine: '#0c0d0e', buttonShine: '0 1px 0 rgba(255,255,255,.12)',
    field: '#d9dbdf', fieldInk: '#000', fieldLine: '#000',
    strip: down('#4c4f55', '#26282b'), stripLine: '#000',
    section: down('#53575e', '#33363b'), sectionTop: '#5c6066', sectionBottom: '#1d1f22',
    photos: '#17181a', hover: 'rgba(255,255,255,.06)',
    token: down('#5a7099', '#42557a'), tokenLine: '#1c2537', tokenInk: '#fff'
  } : {
    cloth: '#c5ccd4',
    clothImage: 'linear-gradient(to right, #c5ccd4 5px, #cbd2d8 5px)',
    clothSize: '7px 7px',
    sheet: '#fff', cell: '#fff', line: '#d0d3d8', cellBorder: '#a9abae',
    ink: '#000', soft: '#4c566c', link: '#324f85', etch: '0 1px 0 rgba(255,255,255,.7)',
    bar: down('#b0bccd 0%', '#889bb3 50%', '#8195af 50%', '#6d84a2 100%'), barLine: '#2d3642',
    wideBar: down('#f4f5f7 0%', '#b2b6c0 100%'), wideBarLine: '#787d85',
    title: '#fff', wideTitle: '#5f666e', titleShadow: '0 -1px 0 rgba(0,0,0,.5)', wideTitleShadow: '0 1px 0 #fff',
    barButton: down('#8ea4c1 0%', '#5877a2 50%', '#476999 50%', '#4a6c9b 100%'), barButtonLine: '#375073',
    wideBarButton: down('#a5abb6 0%', '#7c8390 50%', '#717886 50%', '#747a87 100%'), wideBarButtonLine: '#555b66',
    button: down('#fff', '#dcdfe3'), buttonLine: '#8a96a3', buttonShine: '0 1px 0 rgba(255,255,255,.7)',
    field: '#fff', fieldInk: '#000', fieldLine: '#7a8794',
    strip: down('#dfe4e9', '#b3bec9'), stripLine: '#8a96a3',
    section: down('#90a0ac', '#b8c1c8'), sectionTop: '#717d85', sectionBottom: '#989ea4',
    photos: '#fff', hover: 'rgba(50,79,133,.1)',
    token: down('#e4ecfa', '#c3d3f1'), tokenLine: '#9db2dc', tokenInk: '#1d2c4d'
  }
}

const BLUE = down('#7ea6f0 0%', '#3f7be6 50%', '#2463de 50%', '#2a69e0 100%')
const RED = down('#f0918c 0%', '#d8453d 50%', '#c4241c 50%', '#cf2f27 100%')
const GREEN = down('#9bd48a 0%', '#5bb046 50%', '#45982f 50%', '#4fa339 100%')
const CHOSEN = down('#058cf5', '#015de6')
const CHOSEN_SEGMENT = down('#6f9be0', '#3b74cc')
const ENGRAVED = '0 -1px 0 rgba(0,0,0,.4)'

export function ios6Theme(dark: boolean): ThemeOptions {
  const c = palette(dark)

  const barButton = {
    height: 30, minHeight: 0, padding: '0 11px', color: '#fff', fontSize: 12, textShadow: ENGRAVED,
    border: `1px solid ${c.barButtonLine}`, borderRadius: 5, background: c.barButton, boxShadow: '0 1px 0 rgba(255,255,255,.3)',
    '&:hover': { background: c.barButton, filter: 'brightness(1.06)' },
    [WIDE]: {
      borderColor: c.wideBarButtonLine, background: c.wideBarButton, '&:hover': { background: c.wideBarButton }
    }
  }
  const chosen = { color: '#fff', background: CHOSEN, textShadow: 'none' }
  const cloth = { backgroundColor: c.cloth, backgroundImage: c.clothImage, backgroundSize: c.clothSize }
  const bar = {
    background: c.bar, color: c.title, textShadow: c.titleShadow, borderColor: c.barLine,
    [WIDE]: { background: c.wideBar, color: c.wideTitle, textShadow: c.wideTitleShadow, borderColor: c.wideBarLine }
  }

  const globals = {
    body: cloth,
    '.mt-app, .mt-gate': cloth,
    '.mt-nav.mt-nav': { ...bar, borderBottom: '1px solid', boxShadow: '0 1px 3px rgba(0,0,0,.4)', ...withBorder(c) },
    '.mt-nav .mt-nav-title': { fontSize: 20, fontWeight: 700, lineHeight: '42px' },
    // The icons on a bar are cut out of it.
    '.mt-nav .MuiIconButton-root.MuiIconButton-root': {
      color: dark ? '#ddd' : '#fff', filter: 'drop-shadow(0 -1px 0 rgba(0,0,0,.4))',
      [WIDE]: dark ? {} : { color: '#5f666e', filter: 'drop-shadow(0 1px 0 #fff)' }
    },

    '.mt-search.mt-search': {
      padding: '6px 8px', borderColor: c.stripLine, background: c.strip,
      '& > .MuiTextField-root .MuiOutlinedInput-root': { height: 31, borderRadius: 16, paddingLeft: 10 },
      '& > .MuiIconButton-root': dark ? {} : { filter: 'drop-shadow(0 1px 0 rgba(255,255,255,.7))' },
      '& > .MuiButton-root': { height: 30 }
    },
    '.mt-gallery': { background: c.photos },
    '.mt-day.mt-day': {
      color: '#fff', textShadow: '0 1px 0 rgba(0,0,0,.4)', background: c.section, paddingLeft: 6,
      borderTop: `1px solid ${c.sectionTop}`, borderBottom: `1px solid ${c.sectionBottom}`,
      '& .MuiTypography-root': { fontWeight: 700 }, '& .MuiTypography-caption': { color: 'inherit', opacity: 0.85 },
      '& .MuiCheckbox-root': { filter: 'drop-shadow(0 1px 1px rgba(0,0,0,.35))' }
    },
    'div.mt-tile[data-selected="true"]::after': { backgroundImage: pickedMark('#d8322b', true), filter: 'drop-shadow(0 1px 2px rgba(0,0,0,.6))' },

    // The folders: a plain table, one row under another.
    '.mt-sidebar.mt-sidebar': { background: c.sheet, borderColor: '#000' },
    '.mt-row.mt-row': {
      minHeight: 34, border: 0, borderBottom: `1px solid ${c.line}`, borderRadius: 0, background: 'none', boxShadow: 'none',
      color: c.ink, fontSize: 13, fontWeight: 700, textShadow: 'none',
      '& .MuiTypography-root': { fontWeight: 'inherit' },
      '@media (hover: hover)': { '&:hover': { background: c.hover } },
      '&:active, &.mt-on': chosen,
      '&.mt-on:hover': { background: CHOSEN }
    },
    '.mt-folder.mt-folder': { color: dark ? '#86b4e4' : '#6fa3d8', filter: 'drop-shadow(0 1px 0 rgba(0,0,0,.25))' },
    '.mt-on .mt-folder.mt-folder': { color: '#fff' },

    '.mt-panel.mt-panel': { ...cloth, borderColor: '#000' },
    '.mt-panel .MuiFormLabel-root, .mt-panel .MuiFormHelperText-root, .mt-panel .MuiTypography-caption': { textShadow: c.etch },
    '.mt-panel img': { boxShadow: '0 1px 3px rgba(0,0,0,.5)' },

    '.MuiDialogContent-root > .MuiTypography-subtitle2, .MuiDialogContent-root > .MuiBox-root > .MuiBox-root > .MuiTypography-subtitle2': { color: c.soft, fontSize: 16, fontWeight: 700, textShadow: c.etch },

    '.mt-tabbar.mt-tabbar': {
      borderTop: '1px solid #000', background: down('#434343 0%', '#1c1c1c 50%', '#000 50%', '#000 100%'),
      '& .MuiTab-root.MuiTab-root.MuiTab-root': {
        color: '#999', fontWeight: 700, textShadow: 'none',
        '& svg': { fill: 'url(#mt-unlit)' },
        '&.Mui-selected': {
          color: '#fff', '& svg': { fill: 'url(#mt-lit)' },
          '&::before': { content: '""', position: 'absolute', inset: 2, borderRadius: 4, background: 'rgba(255,255,255,.16)' }
        }
      }
    },

    // One photo: black in any theme, with bars one can see through.
    '.mt-viewer-bar.mt-viewer-bar': {
      paddingTop: 6, paddingBottom: 6, borderBottom: '1px solid #000',
      background: down('rgba(110,110,110,.7) 0%', 'rgba(45,45,45,.7) 50%', 'rgba(10,10,10,.7) 50%', 'rgba(0,0,0,.7) 100%'),
      '& > .MuiTypography-body2': { fontWeight: 700, textShadow: '0 -1px 0 rgba(0,0,0,.7)' }
    },
    '.mt-viewer-bar .MuiChip-root.MuiChip-root': { background: 'rgba(255,255,255,.18)', border: 0, boxShadow: 'none', textShadow: 'none' }
  }

  return {
    palette: {
      mode: dark ? 'dark' : 'light',
      primary: { main: dark ? '#5b93ea' : '#2463de', contrastText: '#fff' },
      secondary: { main: dark ? '#8fb4ee' : '#516691' },
      error: { main: dark ? '#ff8078' : '#c0201a' },
      warning: { main: dark ? '#f0b04a' : '#a85f00' },
      success: { main: dark ? '#86cf73' : '#38801f' },
      info: { main: dark ? '#8fb4ee' : '#516691' },
      background: { default: c.cloth, paper: c.sheet },
      text: { primary: c.ink, secondary: c.soft },
      divider: dark ? '#111' : '#b4bac2'
    },
    shape: { borderRadius: 6 },
    typography: {
      fontFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif',
      button: { textTransform: 'none', fontWeight: 700, letterSpacing: 0 },
      h6: { fontWeight: 700 }
    },
    components: {
      MuiCssBaseline: { styleOverrides: globals as never },
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' }, outlined: { background: c.cell, borderColor: c.cellBorder, borderRadius: 10 } } },
      MuiCard: { styleOverrides: { root: { borderRadius: 2, padding: 3, background: dark ? '#e8e8e8' : '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.5)' } } },
      MuiButton: {
        styleOverrides: {
          root: {
            lineHeight: 1.3, borderRadius: 8, border: `1px solid ${c.buttonLine}`, boxShadow: c.buttonShine,
            '&:active': { filter: 'brightness(.8)' }, '&.Mui-disabled': { opacity: 0.5 }
          },
          text: {
            padding: '4px 10px', color: c.link, background: c.button,
            '&:hover': { background: c.button, filter: 'brightness(1.05)' }, '&.Mui-disabled': { color: c.link }
          },
          outlined: {
            borderColor: c.buttonLine, color: c.link, background: c.button,
            '&:hover': { borderColor: c.buttonLine, background: c.button, filter: 'brightness(1.05)' },
            '&.Mui-disabled': { borderColor: c.buttonLine, color: c.link }
          },
          textError: { color: dark ? '#ff8078' : '#c0201a' },
          textWarning: { color: dark ? '#f0b04a' : '#a85f00' },
          contained: {
            color: '#fff', textShadow: ENGRAVED, borderColor: '#1a4fae', background: BLUE, boxShadow: c.buttonShine,
            '&:hover': { background: BLUE, boxShadow: c.buttonShine, filter: 'brightness(1.06)' }, '&.Mui-disabled': { color: '#fff', background: BLUE }
          },
          containedError: { borderColor: '#8c1711', background: RED, '&:hover, &.Mui-disabled': { background: RED } },
          containedWarning: { borderColor: '#8c1711', background: RED, '&:hover, &.Mui-disabled': { background: RED } }
        }
      },
      MuiIconButton: { styleOverrides: { root: { '&:active': { opacity: 0.5 } } } },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 8, color: c.fieldInk, backgroundColor: c.field, boxShadow: 'inset 0 1px 3px rgba(0,0,0,.35)', colorScheme: 'light',
            '& .MuiSvgIcon-root': dark ? { color: '#4c566c' } : {},
            '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: c.fieldLine },
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderWidth: 1, borderColor: '#3f7be6', boxShadow: '0 0 4px rgba(63,123,230,.7)' }
          },
          notchedOutline: { borderColor: c.fieldLine }
        }
      },
      MuiInputLabel: { styleOverrides: { root: { '&.MuiInputLabel-outlined': { color: c.soft, fontSize: 13, fontWeight: 700 } } } },
      MuiSelect: {
        styleOverrides: {
          select: {
            '&&': { minHeight: 0, borderRadius: 8, padding: '6px 30px 6px 12px' }, color: c.link, fontWeight: 700, background: c.button,
            '&:focus': { borderRadius: 8, background: c.button }
          },
          icon: { '&&': { color: c.link } }
        }
      },
      MuiTabs: { styleOverrides: { root: { '&&': { background: c.strip, borderColor: c.stripLine } }, flexContainer: { border: `1px solid ${c.buttonLine}`, borderRadius: 6, background: c.button } } },
      MuiTab: {
        styleOverrides: {
          root: {
            color: dark ? '#c4c8cf' : '#5c6572', fontWeight: 700, opacity: 1, '& + &': { borderLeftColor: c.buttonLine },
            '&.Mui-selected': { color: '#fff', textShadow: ENGRAVED, background: CHOSEN_SEGMENT }
          }
        }
      },
      MuiToggleButton: {
        styleOverrides: {
          root: {
            borderColor: c.buttonLine, color: dark ? '#c4c8cf' : '#5c6572', fontWeight: 700, background: c.button,
            '&&.Mui-selected, &&.Mui-selected:hover': { color: '#fff', textShadow: ENGRAVED, background: CHOSEN_SEGMENT }
          }
        }
      },
      MuiDialog: {
        styleOverrides: { paper: { ...cloth, border: '1px solid #000', borderRadius: 8, boxShadow: '0 8px 30px rgba(0,0,0,.7)' }, paperFullScreen: { border: 0, borderRadius: 0 } }
      },
      MuiDialogTitle: { styleOverrides: { root: { ...bar, borderBottom: '1px solid', ...withBorder(c), fontSize: 18, fontWeight: 700 } } },
      MuiDialogActions: {
        styleOverrides: {
          root: { ...bar, borderTop: '1px solid', ...withBorder(c), textShadow: 'none', padding: '7px 8px', '& .MuiButton-text': barButton, '& .MuiButton-contained': { height: 30, borderRadius: 5, fontSize: 12 } }
        }
      },
      // A popover of the iPad: a thick dark frame around what it holds.
      MuiPopover: {
        styleOverrides: {
          paper: {
            border: '6px solid #1f2b45', borderTopColor: '#4a5673', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,.6)',
            backgroundColor: c.sheet, '& .MuiList-root': { padding: 0 }
          }
        }
      },
      MuiMenuItem: {
        styleOverrides: {
          root: {
            minHeight: 38, fontSize: 15, fontWeight: 700, borderBottom: `1px solid ${c.line}`, '&:last-of-type': { borderBottom: 0 },
            '&:hover': { backgroundColor: c.hover },
            '&.Mui-selected, &.Mui-selected:hover, &:active': { ...chosen, '& .MuiSvgIcon-root': { color: '#fff' }, '& .MuiTypography-root': { color: '#fff' } }
          }
        }
      },
      MuiAutocomplete: {
        styleOverrides: {
          paper: { border: `1px solid ${c.cellBorder}`, borderRadius: 8, boxShadow: '0 4px 14px rgba(0,0,0,.5)' },
          option: { '&&': { fontWeight: 700, borderBottom: `1px solid ${c.line}` } }
        }
      },
      // The names Mail puts in its "To" line.
      MuiChip: {
        styleOverrides: {
          root: { border: `1px solid ${c.tokenLine}`, color: c.tokenInk, background: c.token, '&:hover, &.MuiChip-clickable:hover': { background: c.token, filter: 'brightness(1.05)' } },
          deleteIcon: { '&&': { color: c.tokenInk, opacity: 0.55 } },
          icon: { '&&': { color: 'inherit' } },
          colorSuccess: { '&&': { borderColor: '#2f6d1d', color: '#fff', textShadow: ENGRAVED, background: GREEN } }
        }
      },
      MuiSwitch: {
        styleOverrides: {
          root: {
            '&&': { width: 77, height: 27 },
            '& .MuiSwitch-switchBase.MuiSwitch-switchBase': {
              padding: 0, '&.Mui-checked': { transform: 'translateX(50px)' },
              '&.Mui-checked + .MuiSwitch-track': { opacity: 1, borderColor: '#1b5fc1', background: down('#0f62d6', '#54a2fb 70%') },
              '&.Mui-disabled + .MuiSwitch-track': { opacity: 0.5 }
            },
            '& .MuiSwitch-thumb.MuiSwitch-thumb': { width: 27, height: 27, border: '1px solid #8f8f8f', background: down('#cfcfcf', '#fcfcfc'), boxShadow: '0 0 3px rgba(0,0,0,.4)' },
            // I and O are what every language but English had on it.
            '& .MuiSwitch-track': {
              position: 'relative', boxSizing: 'border-box', height: 27, opacity: 1, border: '1px solid #919191', borderRadius: 14,
              background: down('#d8d8d8', '#fff 60%'), boxShadow: 'inset 0 1px 3px rgba(0,0,0,.4)',
              '&::before, &::after': { position: 'absolute', top: 0, lineHeight: '25px', fontSize: 16, fontWeight: 700 },
              '&::before': { content: '"I"', left: 21, color: '#fff', textShadow: ENGRAVED },
              '&::after': { content: '"O"', right: 16, color: '#7d7d7d' }
            },
            '& .MuiSwitch-switchBase:not(.Mui-checked) + .MuiSwitch-track::before': { display: 'none' },
            '& .Mui-checked + .MuiSwitch-track::after': { display: 'none' }
          }
        }
      },
      MuiSlider: {
        styleOverrides: {
          root: { '&&': { height: 9 } },
          rail: { height: 9, opacity: 1, border: '1px solid #8f8f8f', background: down('#b4b4b4', '#f4f4f4') },
          track: { height: 9, border: '1px solid #1b4fa0', background: down('#1c57b8', '#6ba6f5') },
          thumb: { '&&': { width: 22, height: 22 }, border: '1px solid #8f8f8f', background: down('#cfcfcf', '#fcfcfc'), boxShadow: '0 1px 3px rgba(0,0,0,.4)' }
        }
      },
      MuiLinearProgress: {
        styleOverrides: {
          root: { '&&': { height: 10, borderRadius: 5, border: '1px solid #7a8794', background: down('#c4c8cd', '#fff') } },
          bar: { background: down('#8db9f5 0%', '#3f7be6 50%', '#2463de 50%', '#3f86ee 100%') }
        }
      },
      MuiSnackbarContent: { styleOverrides: { root: { border: '2px solid #e6eaf1', borderRadius: 10, color: '#fff', background: down('rgba(92,108,148,.95)', 'rgba(24,38,82,.95) 40%'), boxShadow: '0 4px 14px rgba(0,0,0,.6)' } } },
      MuiTooltip: { styleOverrides: { tooltip: { color: '#fff', background: down('#5a5a5a', '#1c1c1c 50%', '#000 50%'), boxShadow: '0 1px 4px rgba(0,0,0,.5)' } } }
    }
  }
}

/** The colour of a bar's edge has to win over the `borderColor: divider` the part has of its own. */
function withBorder(c: ReturnType<typeof palette>) {
  return { '&&': { borderColor: c.barLine, [WIDE]: { borderColor: c.wideBarLine } } }
}
