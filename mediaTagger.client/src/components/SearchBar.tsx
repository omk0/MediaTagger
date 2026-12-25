import React, { useState } from 'react'
import {
  Box, TextField, Button,
  Popover, Stack, Typography, IconButton, Tooltip
} from '@mui/material'
import SearchIcon from '@mui/icons-material/Search'
import TuneIcon from '@mui/icons-material/Tune'
import ClearIcon from '@mui/icons-material/Clear'
import FavoriteIcon from '@mui/icons-material/Favorite'
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder'
import { SearchRequest } from '../api/client'
import { FAVORITE_COLOR } from './FavoriteButton'
import { Search } from '../utils/trail'
import { TagsField } from './TagFields'
import { GlassLens } from './GlassLens'
import { useMacLayout } from '../hooks/useLook'

interface Props {
  /** The search on screen when the bar appears; it starts filled in with it. */
  initial?: Search | null
  allTags: { people: string[]; groups: string[]; albums: string[] }
  roots: string[]
  onSearch: (req: SearchRequest | null) => void
  /** The API keeps favorites, so it can be asked for them alone. */
  favorites?: boolean
}

export function SearchBar({ initial, allTags, roots, onSearch, favorites = false }: Props) {
  // In the toolbar of a Mac the field is glass itself; elsewhere it stands on some.
  const mac = useMacLayout()
  const [query, setQuery] = useState(initial?.query ?? '')
  const [filterAnchor, setFilterAnchor] = useState<null | HTMLElement>(null)
  const [filterPeople, setFilterPeople] = useState<string[]>(initial?.people ?? [])
  const [filterAlbums, setFilterAlbums] = useState<string[]>(initial?.albums ?? [])
  const [filterGroups, setFilterGroups] = useState<string[]>(initial?.groups ?? [])
  const [onlyFavorites, setOnlyFavorites] = useState(!!initial?.favorite)
  // Asked for only where the API would honour it; an older one would return everything.
  const favoritesOnly = favorites && onlyFavorites

  const hasFilters = filterPeople.length > 0 || filterAlbums.length > 0 || filterGroups.length > 0

  const handleSearch = (withFavorites = favoritesOnly) => {
    if (!query && !hasFilters && !withFavorites) {
      onSearch(null)
      return
    }
    onSearch({
      query: query || undefined,
      people: filterPeople.length ? filterPeople : undefined,
      albums: filterAlbums.length ? filterAlbums : undefined,
      groups: filterGroups.length ? filterGroups : undefined,
      favorite: withFavorites || undefined,
      rootPath: roots[0] ?? '',
      rootPaths: roots
    })
  }

  // A switch, so it takes effect when flipped, with whatever else is typed or picked.
  const toggleFavorites = () => {
    const next = !favoritesOnly
    setOnlyFavorites(next)
    handleSearch(next)
  }

  const handleClear = () => {
    setQuery('')
    setFilterPeople([])
    setFilterAlbums([])
    setFilterGroups([])
    setOnlyFavorites(false)
    onSearch(null)
  }

  return (
    <Box className="mt-search" sx={{ display: 'flex', gap: 1, alignItems: 'center', p: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
      {mac && <GlassLens />}
      <TextField
        size="small"
        placeholder="Пошук по тегах, іменах, місцях..."
        value={query}
        onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') handleSearch() }}
        sx={{ flex: 1 }}
        InputProps={{
          startAdornment: <SearchIcon fontSize="small" sx={{ mr: 0.5, color: 'text.secondary' }} />
        }}
      />

      {favorites && (
        <Tooltip title={favoritesOnly ? 'Показати всі, не лише улюблені' : 'Лише улюблені'}>
          <IconButton size="small" onClick={toggleFavorites} aria-pressed={favoritesOnly}
            aria-label="Лише улюблені" sx={{ color: favoritesOnly ? FAVORITE_COLOR : undefined }}>
            {favoritesOnly ? <FavoriteIcon fontSize="small" /> : <FavoriteBorderIcon fontSize="small" />}
          </IconButton>
        </Tooltip>
      )}

      <IconButton
        size="small"
        onClick={e => setFilterAnchor(e.currentTarget)}
        color={hasFilters ? 'primary' : 'default'}
      >
        <TuneIcon fontSize="small" />
        {hasFilters && (
          <Box sx={{
            position: 'absolute', top: 2, right: 2,
            width: 8, height: 8, borderRadius: '50%', bgcolor: 'primary.main'
          }} />
        )}
      </IconButton>

      <Button variant="contained" size="small" onClick={() => handleSearch()}>Знайти</Button>

      {(query || hasFilters || favoritesOnly) && (
        <IconButton size="small" onClick={handleClear}>
          <ClearIcon fontSize="small" />
        </IconButton>
      )}

      {/* Filter popover */}
      <Popover
        open={!!filterAnchor}
        anchorEl={filterAnchor}
        onClose={() => setFilterAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <Stack spacing={2} sx={{ p: 2, width: 300 }}>
          <Typography variant="subtitle2" fontWeight={600}>Фільтри</Typography>

          <TagsField listedOnly kind="people" label="Люди"
            options={allTags.people} value={filterPeople} onChange={setFilterPeople} />

          <TagsField listedOnly kind="albums" label="Альбоми" chipColor="info"
            options={allTags.albums} value={filterAlbums} onChange={setFilterAlbums} />

          <TagsField listedOnly kind="groups" label="Компанії" chipColor="secondary"
            options={allTags.groups} value={filterGroups} onChange={setFilterGroups} />

          <Button variant="contained" onClick={() => { handleSearch(); setFilterAnchor(null) }}>
            Застосувати
          </Button>
        </Stack>
      </Popover>
    </Box>
  )
}
