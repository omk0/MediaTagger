import { useMediaQuery, Theme } from '@mui/material'

/**
 * Phone width. The app is laid out for a desktop window; below this the side panel
 * and dialogs take the whole screen and the toolbars fold away.
 */
export function usePhoneLayout(): boolean {
  // noSsr: measured on the first render, so a phone never flashes the desktop layout.
  return useMediaQuery((theme: Theme) => theme.breakpoints.down('sm'), { noSsr: true })
}
