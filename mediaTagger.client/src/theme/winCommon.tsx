import { SvgIcon, ThemeOptions } from '@mui/material'

/*
 * What the looks of Windows share: where things are. The colours and the edges of each are in
 * winClassic.ts (98, XP and Vista) and winModern.ts (8, 10 and 11). What Microsoft's guidelines ask
 * in every one of them:
 *
 * - a field has its name over it, at the same left edge;
 * - the buttons that end a dialog are at the lower right, the one that does it before Cancel;
 * - text is in the system font at its own size, and bold only in titles;
 * - a control shows by itself that it is under the pointer, pressed, chosen or out of use.
 */

export type Css = Record<string, unknown>

/** The insides of the marks of check boxes and radio buttons, as SVG in a square of `size` px. */
export interface Marks {
  size: number
  empty: string
  checked: string
  some: string
  radio: string
  dot: string
}

/** What the common part needs to know of a look. */
export interface WindowsSpec {
  dark: boolean
  font: string
  /** Px of the text everywhere but in titles. */
  size: number
  ink: string
  soft: string
  accent: string
  accentInk: string
  red: string
  /** Behind the controls of a dialog, and behind the photos. */
  face: string
  content: string
  line: string
  marks: Marks
  /** Px a button, a field and a row are high. */
  control: number
  row: number
  /** A row of a menu that the pointer is over. */
  pointed: Css
  /** Whether a setting is a check box, as before Windows 8 brought switches. */
  boxes: boolean
  radius: number
}

function icon(inside: string, size: number) {
  // The small icons of MUI are 20 px for the 24 units of their box.
  const scale = 1.2
  const from = (24 - size * scale) / 2
  return <SvgIcon><g transform={`translate(${from} ${from}) scale(${scale})`} dangerouslySetInnerHTML={{ __html: inside }} /></SvgIcon>
}

export function svgUrl(inside: string, width: number, height = width): string {
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${width} ${height}'>${inside}</svg>`)}")`
}

/** The arrow of a drop-down list or a scroll bar, 7 by 4 px. */
export const arrow = (fill: string, turn = 0) => svgUrl(`<path d='M0 0h7L3.5 4z' transform='rotate(${turn} 3.5 3.5) translate(0 1.5)' fill='${fill}'/>`, 7)

/** The viewer: the picture on `ground`, and a bar of buttons in the colours of the page. */
export function viewer(ground: string, bar: Css, ink: string, soft: string, chip: string): Css {
  return {
    '.mt-viewer.mt-viewer': { background: ground, '&:fullscreen': { background: '#000' } },
    '.mt-viewer-bar.mt-viewer-bar': {
      ...bar, paddingTop: 5, paddingBottom: 5,
      '& > .MuiTypography-body2': { color: ink, '& .MuiTypography-caption': { color: soft } },
      '& .MuiIconButton-root:not([aria-pressed="true"])': { color: ink, '&.Mui-disabled': { opacity: 0.35 } },
      '& > .MuiTypography-caption': { color: soft }
    },
    '.mt-viewer-bar .MuiChip-root.MuiChip-root': { color: ink, background: chip, '& .MuiChip-icon': { color: `${soft} !important` } }
  }
}

/**
 * The magnifier at the end of the search field, as Windows has it since Vista. Where there is a
 * button that searches, on a phone, the field goes without.
 */
export const magnifierLast: Css = {
  '.mt-search .MuiOutlinedInput-root.MuiOutlinedInput-root': { paddingLeft: 0, '& > .MuiSvgIcon-root': { display: 'none' } },
  '.mt-nav .mt-search .MuiOutlinedInput-root.MuiOutlinedInput-root': { paddingRight: 6, '& > .MuiSvgIcon-root': { display: 'block', order: 1, margin: 0 } }
}

/** A tile under the pointer. */
export const tileHover = (shadow: string): Css => ({
  '@media (hover: hover)': {
    'div.mt-tile:not([data-selected="true"]):hover::before': {
      content: '""', position: 'absolute', inset: 0, zIndex: 1, pointerEvents: 'none', borderRadius: 'inherit', boxShadow: shadow
    }
  }
})

/** Draws the folders of the tree, and over them the row of all the folders, as pictures instead of glyphs. */
export const folderPictures = (folder: string, all: string): Css => ({
  '.mt-tree .mt-folder.mt-folder.mt-folder': { color: 'transparent', stroke: 'none', background: `${folder} center / contain no-repeat` },
  '.mt-tree > .mt-dim > .mt-row > .mt-folder.mt-folder.mt-folder': { backgroundImage: all }
})

/** A frame just inside the edges of a chosen tile. */
export const tileFrame = (shadow: string): Css => ({
  'div.mt-tile[data-selected="true"]::before': {
    content: '""', position: 'absolute', inset: 0, zIndex: 1, pointerEvents: 'none', borderRadius: 'inherit', boxShadow: shadow
  }
})

export function common(c: WindowsSpec): ThemeOptions {
  const small = { fontSize: c.size, lineHeight: 1.35, letterSpacing: 0 }
  const globals = {
    '@keyframes mt-turn': { to: { transform: 'rotate(360deg)' } },

    '.mt-nav.mt-nav': {
      '&&': { padding: '0 8px' }, flexShrink: 0, position: 'relative', zIndex: 2,
      '& > .MuiSvgIcon-root': { display: 'none' }
    },
    '.mt-nav .mt-nav-title': { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', letterSpacing: 0 },
    // Where the views are a list, the title takes what the search field leaves.
    '.mt-nav .mt-nav-title.mt-nav-title:not(.MuiTypography-subtitle2)': { flex: '1 1 0' },
    // Enter starts a search, so the field in the bar has no button beside it.
    '.mt-nav > .mt-search.mt-search': {
      flex: '0 1 340px', minWidth: 0, padding: 0, border: 0, gap: 2, '& > .MuiButton-root': { display: 'none' }
    },

    '.mt-sort': { containerType: 'inline-size' },
    // A check box begins where the line does, also when it goes down to the next one.
    '.mt-sort .MuiFormControlLabel-root.MuiFormControlLabel-root': {
      margin: '0 8px 0 0', '& .MuiCheckbox-root': { padding: '4px 7px 4px 0' }, '& .MuiTypography-root': { fontSize: c.size, color: c.ink }
    },
    // The panel of tags says the same; on a line of its own it only pushes the photos down.
    '@container (max-width: 1050px)': { '.mt-hint.mt-hint': { display: 'none' } },

    // The lists of tags draw their boxes themselves: here they get the ones of the look.
    ...Object.fromEntries([['CheckBoxOutlineBlankIcon', c.marks.empty], ['CheckBoxIcon', c.marks.checked]].map(([name, mark]) => [
      `.MuiAutocomplete-option > .MuiSvgIcon-root.MuiSvgIcon-root[data-testid="${name}"]`,
      { color: 'transparent', background: `${svgUrl(mark, c.marks.size)} center / ${c.marks.size}px no-repeat` }
    ])),

    '.mt-caption': {
      position: 'fixed', top: 0, left: 0, right: 0, zIndex: 5, display: 'flex', alignItems: 'center', overflow: 'hidden', whiteSpace: 'nowrap',
      '& > span': { overflow: 'hidden', textOverflow: 'ellipsis' }, '& > .MuiSvgIcon-root': { fontSize: 16, flexShrink: 0 }
    },

    '.mt-row.mt-row': {
      minHeight: c.row, border: 0, fontSize: c.size, fontWeight: 400, color: c.ink, transition: 'none',
      '& .MuiTypography-root': { fontSize: c.size, fontWeight: 'inherit' },
      '& .MuiIconButton-root': { color: 'inherit', minWidth: 0 },
      '& .MuiButton-startIcon': { margin: '0 8px 0 0' }
    },
    '.mt-heading.mt-heading': { fontSize: c.size },

    '.mt-foot .mt-row, .mt-add .mt-row': { fontWeight: 400 },
    '.mt-day.mt-day': { alignItems: 'center', paddingBottom: 0, '& .MuiTypography-root': { paddingBottom: 0 } },
    'div.mt-tile': {
      borderRadius: c.radius, outline: 'none', '&:hover': { transform: 'none' },
      '&[data-revealed="true"]': { outlineStyle: 'solid', outlineWidth: 4, outlineOffset: -4 }
    },
    // Names on a picture stay plain white on dark in any theme.
    '.mt-tile .MuiChip-root.MuiChip-root': { background: 'rgba(0,0,0,.5)', border: 0, boxShadow: 'none', color: '#fff' },

    // The names over the fields push them down, so what stands beside a field goes down too.
    '.mt-panel .MuiFormControl-root ~ .MuiIconButton-root, .mt-panel .MuiAutocomplete-root ~ span > .MuiIconButton-root': { marginTop: Math.round(c.size * 1.35) + 4 },
    '.MuiFormControl-root ~ .MuiButton-root': { alignSelf: 'flex-end' },

    // Made for a mouse, all of this is too small for a finger.
    '@media (pointer: coarse)': {
      '.mt-row.mt-row, .MuiMenuItem-root.MuiMenuItem-root': { minHeight: Math.max(c.row, 40) },
      '.MuiButton-root.MuiButton-root': { minHeight: Math.max(c.control, 36) }
    }
  }

  return {
    palette: {
      mode: c.dark ? 'dark' : 'light',
      primary: { main: c.accent, contrastText: c.accentInk },
      secondary: { main: c.dark ? '#b39ddb' : '#6b3fa0' },
      error: { main: c.red },
      warning: { main: c.dark ? '#f0b429' : '#b05a00' },
      success: { main: c.dark ? '#6ccb5f' : '#0f7b0f' },
      info: { main: c.dark ? '#7cc0e0' : '#1f6f94' },
      background: { default: c.face, paper: c.face },
      text: { primary: c.ink, secondary: c.soft },
      divider: c.line
    },
    shape: { borderRadius: c.radius },
    typography: {
      fontFamily: c.font, fontSize: c.size,
      body1: small, body2: small, subtitle1: small, subtitle2: { ...small, fontWeight: 600 },
      caption: { ...small, fontSize: Math.min(c.size, 12) }, h6: { fontSize: c.size + 3, fontWeight: 400 },
      button: { ...small, textTransform: 'none', fontWeight: 400 }
    },
    components: {
      MuiCssBaseline: { styleOverrides: globals as never },
      MuiButtonBase: { defaultProps: { disableRipple: true } },
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
      MuiButton: { defaultProps: { disableElevation: true }, styleOverrides: { root: { minHeight: c.control, fontSize: c.size, transition: 'none' } } },
      MuiCheckbox: {
        defaultProps: { icon: icon(c.marks.empty, c.marks.size), checkedIcon: icon(c.marks.checked, c.marks.size), indeterminateIcon: icon(c.marks.some, c.marks.size) },
        styleOverrides: { root: { '&&:hover': { background: 'none' } } }
      },
      MuiRadio: {
        defaultProps: { icon: icon(c.marks.radio, c.marks.size), checkedIcon: icon(c.marks.dot, c.marks.size) },
        styleOverrides: { root: { '&&:hover': { background: 'none' } } }
      },
      MuiInputBase: { styleOverrides: { root: { fontSize: c.size }, input: { fontSize: c.size } } },
      MuiInputLabel: {
        defaultProps: { shrink: true },
        styleOverrides: { root: { '&.MuiInputLabel-outlined': { position: 'static', transform: 'none', maxWidth: '100%', marginBottom: 4, fontSize: c.size, color: c.ink } } }
      },
      MuiOutlinedInput: {
        defaultProps: { notched: false },
        styleOverrides: {
          root: { minHeight: c.control, '& .MuiSvgIcon-root': { color: c.soft } },
          input: { '&&': { padding: '2px 8px' } }, multiline: { padding: 0, '& textarea': { padding: '5px 8px' } },
          notchedOutline: { top: 0, '& legend': { display: 'none' } }
        }
      },
      MuiAutocomplete: {
        styleOverrides: {
          inputRoot: { '&.MuiOutlinedInput-root.MuiOutlinedInput-root.MuiOutlinedInput-root': { padding: '1px 6px', '& .MuiAutocomplete-input.MuiAutocomplete-input': { padding: '2px 4px' } } },
          listbox: { padding: 2 },
          option: { '&.MuiAutocomplete-option.MuiAutocomplete-option': { minHeight: c.row, padding: '2px 8px', fontSize: c.size, '&.Mui-focused, &[aria-selected="true"].Mui-focused': c.pointed } }
        }
      },
      MuiFormHelperText: { styleOverrides: { root: { margin: '3px 0 0' } } },
      MuiSelect: { styleOverrides: { select: { '&&': { minHeight: 0, padding: '2px 24px 2px 8px' } } } },
      MuiMenuItem: {
        styleOverrides: {
          root: {
            // Doubled, or on a wide screen MUI lets them be as low as their text.
            '&&': { minHeight: c.row }, padding: '2px 16px 2px 12px', fontSize: `${c.size}px !important`,
            '&&:hover, &&.Mui-focusVisible, &&.Mui-selected:hover, &&.Mui-selected.Mui-focusVisible': c.pointed,
            '& .MuiSvgIcon-root': { fontSize: 16 }
          }
        }
      },
      // What does it stands before what gives it up, both at the lower right.
      MuiDialogActions: {
        styleOverrides: {
          root: { gap: 8, '& > .MuiButton-root.MuiButton-root': { marginLeft: 0 }, '& > .MuiButton-text:not(:first-of-type:nth-last-of-type(n+3))': { order: 1 } }
        }
      },
      MuiDialogContent: { styleOverrides: { root: { '.MuiDialogTitle-root + &': { paddingTop: 14 } } } },
      MuiTabs: { styleOverrides: { root: { '&&': { minHeight: 0 } } } },
      MuiTab: {
        styleOverrides: {
          root: { '&&': { minHeight: c.control, fontSize: c.size } },
          // As wide as its name, from the left; only on a phone do they share the whole width.
          fullWidth: { '@media (min-width: 600px)': { flex: '0 0 auto' } }
        }
      },
      MuiChip: { styleOverrides: { root: { fontSize: Math.min(c.size, 12) } } },
      MuiToggleButton: { styleOverrides: { root: { minHeight: c.control, padding: '2px 10px', fontSize: c.size, textTransform: 'none' } } },
      MuiTooltip: { styleOverrides: { tooltip: { fontSize: Math.min(c.size, 12), fontWeight: 400 } } },
      MuiSwitch: c.boxes ? {
        // There were no switches yet: a setting is a check box.
        styleOverrides: {
          root: {
            '&&': { width: c.marks.size, height: c.marks.size, padding: 0, margin: '2px 7px 2px 12px', overflow: 'visible', flexShrink: 0 },
            '& .MuiSwitch-switchBase.MuiSwitch-switchBase': {
              padding: 0, '&:hover': { background: 'none' }, '&.Mui-disabled': { opacity: 0.5 },
              '&.Mui-checked': { transform: 'none', '& .MuiSwitch-thumb': { backgroundImage: svgUrl(c.marks.checked, c.marks.size) } }
            },
            '& .MuiSwitch-thumb.MuiSwitch-thumb': { width: c.marks.size, height: c.marks.size, borderRadius: 0, boxShadow: 'none', background: `${svgUrl(c.marks.empty, c.marks.size)} center / 100% no-repeat` },
            '& .MuiSwitch-track.MuiSwitch-track': { display: 'none' }
          }
        }
      } : {}
    }
  }
}
