import { HTMLAttributes, ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import {
  Autocomplete, AutocompleteProps, Box, Chip, ChipProps, Paper, PaperProps, Popper, PopperProps, TextField,
  ToggleButton, ToggleButtonGroup, Typography
} from '@mui/material'
import CheckBoxIcon from '@mui/icons-material/CheckBox'
import CheckBoxOutlineBlankIcon from '@mui/icons-material/CheckBoxOutlineBlank'
import { setTagSort, useOrderedTags, useTagSort, useTagUsage } from '../hooks/useTagOrder'
import { TagKind, TagSort } from '../utils/tagOrder'

/** The switch between the two orders, on top of the list it sorts. */
function SortSwitch() {
  const sort = useTagSort()
  return (
    <Box
      // The field keeps the focus: losing it would close the list.
      onMouseDown={e => e.preventDefault()}
      sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.5, borderBottom: '1px solid', borderColor: 'divider' }}
    >
      <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>Порядок</Typography>
      <ToggleButtonGroup exclusive size="small" value={sort} aria-label="Порядок у списку"
        onChange={(_, next: TagSort | null) => { if (next) setTagSort(next) }}>
        <ToggleButton value="recent" tabIndex={-1} sx={{ py: 0.25, textTransform: 'none' }}>Останні</ToggleButton>
        <ToggleButton value="alphabet" tabIndex={-1} sx={{ py: 0.25, textTransform: 'none' }}
          aria-label="За абеткою">А–Я</ToggleButton>
      </ToggleButtonGroup>
    </Box>
  )
}

function TagListPaper({ children, ...props }: PaperProps) {
  return (
    <Paper {...props}>
      <SortSwitch />
      {children}
    </Paper>
  )
}

/**
 * Keeps the list where it is from the first pick until the pointer leaves it. Each pick adds a
 * chip, and a new row of chips would push the list down, or flip it above the field, from under the next
 * click. Typing in the field lines it up again too.
 */
function SteadyPopper({ anchorEl, ...props }: PopperProps) {
  const field = anchorEl as HTMLElement | null
  const popper: PopperProps['popperRef'] = useRef(null)
  const held = useRef<DOMRect | null>(null)
  const anchor = useMemo(() => field && {
    getBoundingClientRect: () => held.current ?? field.getBoundingClientRect(),
    contextElement: field
  }, [field])

  const release = () => {
    if (!held.current) return
    held.current = null
    void popper.current?.update()
  }

  useEffect(() => {
    if (!field) return
    field.addEventListener('keydown', release)
    // A phone's keyboard may type without key events.
    field.addEventListener('input', release)
    window.addEventListener('resize', release)
    return () => {
      field.removeEventListener('keydown', release)
      field.removeEventListener('input', release)
      window.removeEventListener('resize', release)
    }
  }, [field])

  return (
    <Popper {...props} anchorEl={anchor} popperRef={popper}
      onMouseDownCapture={() => { held.current ??= field?.getBoundingClientRect() ?? null }}
      onMouseLeave={release} />
  )
}

/**
 * What every tag dropdown shares: the order and the switch for it. The history is held
 * still while the list is open, so picking one value does not move the rest from under the
 * cursor; the pick leads the list the next time it opens.
 */
function useTagList(kind: TagKind, options: string[]) {
  const used = useTagUsage()[kind]
  const [held, setHeld] = useState<string[] | null>(null)
  return {
    options: useOrderedTags(kind, options, held ?? used),
    onOpen: () => setHeld(used),
    onClose: () => setHeld(null),
    PaperComponent: TagListPaper
  }
}

interface FieldProps {
  kind: TagKind
  options: string[]
  label?: string
  placeholder?: string
  helperText?: ReactNode
}

interface TagsFieldProps extends FieldProps {
  value: string[]
  onChange: (value: string[]) => void
  chipColor?: ChipProps['color']
  /** Only what is on the list, with no new values typed in. */
  listedOnly?: boolean
  sx?: AutocompleteProps<string, true, false, boolean>['sx']
}

/** Several values of one kind. The list stays open while they are picked and marks the picked ones. */
export function TagsField({
  kind, options, label, placeholder, helperText, value, onChange, chipColor, listedOnly = false, sx
}: TagsFieldProps) {
  const list = useTagList(kind, options)
  return (
    <Autocomplete
      {...list}
      PopperComponent={SteadyPopper}
      multiple
      disableCloseOnSelect
      freeSolo={!listedOnly}
      sx={sx}
      value={value}
      onChange={(_, v) => onChange(v as string[])}
      renderOption={(props: HTMLAttributes<HTMLLIElement>, option, { selected }) => {
        const Mark = selected ? CheckBoxIcon : CheckBoxOutlineBlankIcon
        return (
          <li {...props} key={option}>
            <Mark fontSize="small" sx={{ mr: 1, flexShrink: 0, color: selected ? 'primary.main' : 'text.disabled' }} />
            {option}
          </li>
        )
      }}
      renderTags={(val, getProps) =>
        val.map((opt, i) => <Chip label={opt} size="small" color={chipColor} {...getProps({ index: i })} key={i} />)
      }
      renderInput={params => (
        <TextField {...params} label={label} size="small" placeholder={placeholder} helperText={helperText} />
      )}
    />
  )
}

type SingleProps = AutocompleteProps<string, false, false, true>

/** One value, picked or typed. How the text turns into the value is up to the caller. */
export function TagField({ kind, options, label, placeholder, helperText, autoFocus, ...rest }: FieldProps
  & { autoFocus?: boolean }
  & Pick<SingleProps, 'value' | 'defaultValue' | 'inputValue' | 'onChange' | 'onInputChange' | 'autoSelect' | 'openOnFocus' | 'sx'>) {
  const list = useTagList(kind, options)
  return (
    <Autocomplete
      {...rest}
      {...list}
      freeSolo
      selectOnFocus
      handleHomeEndKeys
      renderInput={params => (
        <TextField {...params} label={label} size="small" placeholder={placeholder} helperText={helperText}
          autoFocus={autoFocus} />
      )}
    />
  )
}

/** One value held as plain text: what is in the field is the value, picked or not. */
export function TagTextField({ text, onText, ...field }: FieldProps & { text: string; onText: (text: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null)
  return (
    <TagField
      {...field}
      // A pick counts only while it is still what the field says. Left standing after the
      // text was changed or emptied, it would make picking the same value again no change.
      value={picked === text ? picked : null}
      inputValue={text}
      onInputChange={(_, value, reason) => { if (reason !== 'reset') onText(value) }}
      onChange={(_, value) => { setPicked(value); onText(value ?? '') }}
    />
  )
}
