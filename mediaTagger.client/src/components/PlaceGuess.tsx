import { useEffect, useState } from 'react'
import { Box, Chip, Tooltip, Typography } from '@mui/material'
import NotListedLocationIcon from '@mui/icons-material/NotListedLocationOutlined'
import { placesApi, FEATURES, MediaFile, NearestPlace } from '../api/client'
import { usePlaceSource } from '../hooks/usePlaceSource'
import { useFeature } from '../useFeature'
import { describeGap, guessedPlaces, timeGap } from '../utils/placeSource'
import { formatDistance } from './PlaceHint'

interface Props {
  roots: string[]
  /** The files the place is for; none of them knows where it was taken. */
  files: MediaFile[]
  /** False hides the guess: the place is written, or the files have coordinates. */
  wanted: boolean
  onPick: (place: string) => void
}

/**
 * Places around the last viewed file with GPS, for files without any. Drawn apart from
 * PlaceHint's "Поруч": that one goes by the photo itself, this one by another photo.
 */
export function PlaceGuess({ roots, files, wanted, onPick }: Props) {
  const source = usePlaceSource()
  // An older API still answers for the places right around the spot.
  const farther = useFeature(FEATURES.placesNearest) === true
  const [found, setFound] = useState<{ around: object; places: NearestPlace[] } | null>(null)
  const ask = wanted && roots.length > 0 ? source : null

  useEffect(() => {
    if (!ask) return
    let cancelled = false
    const { lat, lng } = ask.at
    const request = farther ? placesApi.nearest(roots, lat, lng) : placesApi.nearby(roots, lat, lng)
    request
      .then(r => { if (!cancelled) setFound({ around: ask, places: r.data }) })
      .catch(() => { /* the place of the remembered file itself is still offered */ })
    return () => { cancelled = true }
  }, [ask, roots, farther])

  if (!ask) return null
  const places = guessedPlaces(ask, found?.around === ask ? found.places : [])
  if (places.length === 0) return null

  const what = ask.type === 'video' ? 'відео' : 'фото'
  const taken = ask.taken ? new Date(ask.taken).toLocaleString('uk-UA', { dateStyle: 'medium', timeStyle: 'short' }) : ''
  const gap = timeGap(ask, files)

  return (
    <Box sx={{ mt: -1 }}>
      <Tooltip title={
        <>
          Останнє переглянуте {what} з GPS: {ask.name}
          {taken && <><br />Знято: {taken}</>}
          {ask.place && <><br />Місце: {ask.place}</>}
          <br />{files.length > 1 ? 'Ці файли не мають' : 'Цей файл не має'} координат, тож це лише здогад
        </>
      }>
        <Typography variant="caption" color="text.secondary" component="div" noWrap>
          Здогад за {what} {ask.name}:
        </Typography>
      </Tooltip>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap', mt: 0.25 }}>
        {places.map(({ place, distance }) => (
          <Tooltip key={place} title={distance == null
            ? `Місце, записане на ${ask.name}`
            : `${formatDistance(distance)} від ${ask.name} до найближчого фото з цим місцем`}>
            <Chip
              size="small"
              icon={<NotListedLocationIcon />}
              label={distance == null ? place : `${place} · ${formatDistance(distance)}`}
              variant="outlined"
              sx={{ borderStyle: 'dashed' }}
              onClick={() => onPick(place)}
            />
          </Tooltip>
        ))}
      </Box>
      {gap != null && (
        <Typography variant="caption" color="warning.main" component="div" sx={{ mt: 0.25 }}>
          Те {what} зняте {describeGap(gap)}
        </Typography>
      )}
    </Box>
  )
}
