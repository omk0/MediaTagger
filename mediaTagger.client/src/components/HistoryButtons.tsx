import { Box, IconButton, Tooltip } from '@mui/material'
import ArrowBackIcon from '@mui/icons-material/ArrowBack'
import ArrowForwardIcon from '@mui/icons-material/ArrowForward'
import { goBack, goForward, useCanGo } from '../hooks/useAppHistory'

/** Back and forward, for a window that has no such buttons of its own and for whoever looks for them. */
export function HistoryButtons() {
  const can = useCanGo()
  return (
    <Box className="mt-history" sx={{ display: 'flex', flexShrink: 0, mx: 0.5 }}>
      {/* A disabled button gives no events, so the tooltip needs the span. */}
      <Tooltip title="Назад"><span>
        <IconButton size="small" aria-label="Назад" disabled={!can.back} onClick={goBack}><ArrowBackIcon fontSize="small" /></IconButton>
      </span></Tooltip>
      <Tooltip title="Вперед"><span>
        <IconButton size="small" aria-label="Вперед" disabled={!can.forward} onClick={goForward}><ArrowForwardIcon fontSize="small" /></IconButton>
      </span></Tooltip>
    </Box>
  )
}
