import { Components, SvgIcon, Theme } from '@mui/material'

/*
 * What the iOS looks share: where things are. Colours and surfaces are in ios6.ts, ios7.ts and
 * ios26.ts; the last one also lifts the bars off the edges.
 *
 * Most of it is MUI's own parts restyled. The rest hangs on `mt-` class names the components
 * carry in every look; the standard one has no rules for them, so it is not affected. What a
 * desktop does its own way is in mac.tsx.
 */

type Css = Record<string, unknown>

/** The bar of tabs along the bottom lies over the page, which leaves this much room for it. */
export const TAB_BAR_HEIGHT = 50

export const down = (...stops: string[]) => `linear-gradient(to bottom, ${stops.join(', ')})`

/** The round mark Photos puts on what is picked. */
function mark(glossy: boolean) {
  return {
    empty: (
      <SvgIcon>
        <circle cx="12" cy="12" r="9.5" fill={glossy ? '#fff' : 'none'} stroke="currentColor" strokeWidth="1.5" />
      </SvgIcon>
    ),
    checked: (
      <SvgIcon>
        <circle cx="12" cy="12" r="10.5" />
        {glossy && <path d="M12 1.5A10.5 10.5 0 0 0 1.6 11C8 13.5 16 13.5 22.4 11A10.5 10.5 0 0 0 12 1.5Z" fill="#fff" opacity=".35" />}
        <path d="M7.2 12.4l3.3 3.4 6.5-7.2" fill="none" stroke="#fff" strokeWidth={glossy ? 2.6 : 1.8} />
      </SvgIcon>
    ),
    some: (
      <SvgIcon>
        <circle cx="12" cy="12" r="10.5" />
        <path d="M7.5 12h9" fill="none" stroke="#fff" strokeWidth={glossy ? 2.6 : 1.8} />
      </SvgIcon>
    ),
    // One of several is a tick at the row that is chosen and nothing at the others.
    none: <SvgIcon />,
    tick: (
      <SvgIcon><path d="M5 12.8l4.7 4.7L19.5 6.5" fill="none" stroke="currentColor" strokeWidth={glossy ? 3.2 : 2.2} /></SvgIcon>
    )
  }
}

const PETALS = Array.from({ length: 12 }, (_, i) =>
  `%3Cpath d='M10 1v4' opacity='${(1 - i * 0.075).toFixed(2)}' transform='rotate(${-30 * i} 10 10)'/%3E`).join('')
const SPINNER = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20' stroke='%23888' stroke-width='1.7' stroke-linecap='round'%3E${PETALS}%3C/svg%3E")`

/** A Mac has a square to tick, and a dot for one of several. */
const SQUARE = {
  empty: <SvgIcon><rect x="3.5" y="3.5" width="17" height="17" rx="4" fill="none" stroke="currentColor" strokeWidth="1.3" /></SvgIcon>,
  checked: (
    <SvgIcon>
      <rect x="3" y="3" width="18" height="18" rx="4.5" />
      <path d="M7.4 12.6l3.2 3.3 6-7.6" fill="none" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
    </SvgIcon>
  ),
  some: (
    <SvgIcon>
      <rect x="3" y="3" width="18" height="18" rx="4.5" />
      <path d="M7.5 12h9" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
    </SvgIcon>
  ),
  none: <SvgIcon><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="1.3" /></SvgIcon>,
  tick: <SvgIcon><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3.4" fill="#fff" /></SvgIcon>
}

export function sharedComponents(glossy: boolean, mac = false): Components<Theme> {
  const icons = mac ? SQUARE : mark(glossy)
  return {
    MuiCssBaseline: { styleOverrides: globals as never },
    MuiButtonBase: {
      defaultProps: { disableRipple: true },
      // The ripple was what showed where the keyboard is.
      styleOverrides: { root: { '&.Mui-focusVisible': { outline: '2px solid #4b9bff', outlineOffset: 1 } } }
    },
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiCheckbox: { defaultProps: { icon: icons.empty, checkedIcon: icons.checked, indeterminateIcon: icons.some } },
    MuiRadio: { defaultProps: { icon: icons.none, checkedIcon: icons.tick } },
    // A field's name stands over it rather than in a gap of its border.
    MuiInputLabel: {
      defaultProps: { shrink: true },
      styleOverrides: {
        root: { '&.MuiInputLabel-outlined': { position: 'static', transform: 'none', maxWidth: '100%', marginBottom: 4 } }
      }
    },
    MuiOutlinedInput: {
      defaultProps: { notched: false },
      styleOverrides: { notchedOutline: { top: 0, '& legend': { display: 'none' } } }
    },
    MuiDialogTitle: {
      styleOverrides: { root: { padding: '10px 16px', textAlign: 'center' } }
    },
    MuiDialogContent: { styleOverrides: { root: { '.MuiDialogTitle-root + &': { paddingTop: 16 } } } },
    // Tabs inside a page are a segmented control; the ones along the bottom are styled by their bar.
    MuiTabs: {
      styleOverrides: {
        root: { '&&': { minHeight: 0, padding: '7px 10px' } },
        flexContainer: { overflow: 'hidden' },
        indicator: { display: 'none' }
      }
    },
    MuiTab: {
      styleOverrides: {
        root: {
          textTransform: 'none',
          '&&': { minHeight: 30, padding: '2px 8px' },
          '& + &': { borderLeft: '1px solid' }
        }
      }
    },
    MuiSwitch: {
      styleOverrides: {
        root: {
          padding: 0, marginLeft: 11, marginRight: 12, flexShrink: 0, overflow: 'visible',
          '& .MuiSwitch-switchBase.MuiSwitch-switchBase:hover': { backgroundColor: 'transparent' }
        }
      }
    },
    // Twelve petals that take turns, not a ring.
    MuiCircularProgress: {
      styleOverrides: {
        indeterminate: {
          animation: 'mt-petals 1s steps(12) infinite', background: `${SPINNER} center / contain no-repeat`,
          '& svg': { display: 'none' }
        }
      }
    }
  }
}

const globals: Css = {
  '@keyframes mt-petals': { to: { transform: 'rotate(360deg)' } },

  '.mt-nav': {
    display: 'flex', alignItems: 'center', height: 44, flexShrink: 0, padding: '0 6px', position: 'relative', zIndex: 2,
    '&&': { paddingTop: 0, paddingBottom: 0 },
    '& > .MuiSvgIcon-root': { display: 'none' }
  },
  '.mt-nav .mt-nav-title': {
    flex: 1, minWidth: 0, textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    // The buttons beside it, so that it stays in the middle.
    padding: '0 8px 0 42px'
  },
  '.mt-nav .mt-nav-title:only-child': { padding: '0 8px' },
  '.mt-nav .mt-nav-title:last-child:not(:only-child)': { padding: '0 50px 0 8px' },

  '.mt-tabbar': {
    position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 3, height: TAB_BAR_HEIGHT,
    '& .MuiTabs-root.MuiTabs-root': { padding: 0, height: '100%', minHeight: 0, background: 'none' },
    '& .MuiTabs-flexContainer': { height: '100%', justifyContent: 'center', border: 0, borderRadius: 0, background: 'none' },
    '& .MuiTab-root.MuiTab-root.MuiTab-root': {
      minHeight: 0, minWidth: 0, width: 92, maxWidth: 'none', margin: '0 6px', padding: '2px 0', border: 0, borderRadius: 0,
      background: 'none', boxShadow: 'none', fontSize: 10, lineHeight: '12px', letterSpacing: 0
    },
    '& .MuiTab-root .MuiTab-iconWrapper': { margin: '0 0 1px', fontSize: 28 },
    '@media (max-width: 599.95px)': { '& .MuiTab-root.MuiTab-root.MuiTab-root': { width: 'auto', margin: 0 } }
  },

  '.mt-day.mt-day': { alignItems: 'center', paddingBottom: 0, '& .MuiTypography-root': { paddingBottom: 0 } },

  'div.mt-tile': {
    borderRadius: 0, outline: 'none', '&:hover': { transform: 'none' },
    // A white veil and the mark over it, as in Photos. The drag hint would lie under the mark.
    '&[data-selected="true"]::before': {
      content: '""', position: 'absolute', inset: 0, zIndex: 1, background: 'rgba(255,255,255,.35)', pointerEvents: 'none'
    },
    '&[data-selected="true"]::after': {
      content: '""', position: 'absolute', top: 5, left: 5, zIndex: 1, width: 24, height: 24, pointerEvents: 'none',
      background: 'center / contain no-repeat'
    },
    '&[data-selected="true"] .drag-hint': { display: 'none' },
    '&[data-revealed="true"]': { outlineStyle: 'solid', outlineWidth: 4, outlineOffset: -4 }
  },
  // Names on a picture stay plain white on dark in any theme.
  '.mt-tile .MuiChip-root.MuiChip-root': { background: 'rgba(0,0,0,.45)', border: 0, boxShadow: 'none', color: '#fff', textShadow: 'none' },

  // The names over the fields push them down, so what stands beside a field goes down too.
  '.mt-panel .MuiFormControl-root ~ .MuiIconButton-root, .mt-panel .MuiAutocomplete-root ~ span > .MuiIconButton-root': {
    marginTop: 25
  },
  '.MuiFormControl-root ~ .MuiButton-root': { alignSelf: 'flex-end' },
  '.MuiCard-root .MuiCheckbox-root.MuiCheckbox-root': { borderRadius: '50%' }
}

/** The mark on a picked tile, as a picture: a tile has no element for it. */
export function pickedMark(fill: string, glossy: boolean): string {
  const shine = glossy ? `%3Cpath d='M12 1.5A10.5 10.5 0 0 0 1.6 11C8 13.5 16 13.5 22.4 11A10.5 10.5 0 0 0 12 1.5Z' fill='%23fff' opacity='.35'/%3E` : ''
  return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Ccircle cx='12' cy='12' r='10.5' fill='${encodeURIComponent(fill)}' stroke='%23fff' stroke-width='${glossy ? 2 : 1.2}'/%3E${shine}%3Cpath d='M7.2 12.4l3.3 3.4 6.5-7.2' fill='none' stroke='%23fff' stroke-width='${glossy ? 2.6 : 1.8}'/%3E%3C/svg%3E")`
}
