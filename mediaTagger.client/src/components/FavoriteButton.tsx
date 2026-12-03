import React from 'react'
import { IconButton, SxProps, Theme, Tooltip } from '@mui/material'
import FavoriteIcon from '@mui/icons-material/Favorite'
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder'

/** The colour a favorite's heart is drawn in, everywhere it shows. */
export const FAVORITE_COLOR = '#ff4d6d'

export function favoriteLabel(on: boolean): string {
  return on ? 'Прибрати з улюблених' : 'Додати до улюблених'
}

/** A heart that marks the file as a favorite, or takes the mark off. */
export function FavoriteButton({ on, onToggle, color, sx }: {
  on: boolean
  onToggle: () => void
  /** The outline's colour while it is off; the filled heart is always FAVORITE_COLOR. */
  color?: string
  sx?: SxProps<Theme>
}) {
  return (
    <Tooltip title={favoriteLabel(on)}>
      <IconButton size="small" aria-label={favoriteLabel(on)} aria-pressed={on}
        onClick={e => { e.stopPropagation(); onToggle() }}
        sx={[{ color: on ? FAVORITE_COLOR : color }, ...(Array.isArray(sx) ? sx : [sx])]}>
        {on ? <FavoriteIcon fontSize="small" /> : <FavoriteBorderIcon fontSize="small" />}
      </IconButton>
    </Tooltip>
  )
}
