import { useEffect, useRef, useState } from 'react'
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Typography, Box, Paper,
  Switch, Autocomplete, TextField, Chip, MenuItem, Checkbox, FormControlLabel,
  IconButton, Tooltip, CircularProgress
} from '@mui/material'
import AddIcon from '@mui/icons-material/Add'
import DeleteIcon from '@mui/icons-material/DeleteOutline'
import {
  AllTagsResponse, GroupRule, GroupRuleCount, GroupRuleMatch, groupRulesApi, FEATURES, FEATURE_UNSUPPORTED
} from '../api/client'
import { isFeatureUnsupported } from '../features'
import { usePhoneLayout } from '../hooks/usePhoneLayout'
import { useFeature } from '../useFeature'

// Edits save themselves once they pause; the counts follow a little sooner.
const SAVE_DELAY_MS = 600
const PREVIEW_DELAY_MS = 400

const MATCHES: { value: GroupRuleMatch; label: string }[] = [
  { value: 'Any', label: 'будь-хто з цих людей' },
  { value: 'All', label: 'усі ці люди разом' },
  { value: 'AtLeast', label: 'кілька з цих людей' },
]

function newRule(): GroupRule {
  return {
    // Only has to differ from the other rules; the server replaces a clash.
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    group: '', enabled: true, people: [], match: 'Any', minCount: 2, onlyThese: false, places: []
  }
}

const isBlank = (rule: GroupRule) => !rule.group.trim() && !rule.people.length && !rule.places.length
const isComplete = (rule: GroupRule) => !!rule.group.trim() && rule.people.length > 0
const n = (value: number) => value.toLocaleString('uk-UA')

function summary(rule: GroupRule, count: GroupRuleCount | undefined): string {
  if (!rule.group.trim()) return 'Вкажіть групу'
  if (!rule.people.length) return 'Додайте хоча б одну людину'
  if (!count) return 'Підрахунок…'
  const off = rule.enabled ? '' : 'Вимкнене. '
  if (!count.matches) return `${off}Поки жодне фото не підходить`
  return `${off}Підходить ${n(count.matches)} фото, ` +
    (count.missing ? `без групи — ${n(count.missing)}` : 'у всіх група вже є')
}

function RuleCard({ rule, count, allTags, busy, onChange, onDelete, onApply }: {
  rule: GroupRule
  count?: GroupRuleCount
  allTags: AllTagsResponse
  busy: boolean
  onChange: (patch: Partial<GroupRule>) => void
  onDelete: () => void
  onApply: () => void
}) {
  // A choice of 2 up to everyone listed; a count saved earlier stays selectable.
  const most = Math.max(2, rule.people.length, rule.minCount)
  const counts = Array.from({ length: most - 1 }, (_, i) => i + 2)

  return (
    <Paper variant="outlined" sx={{ p: 1.5, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Tooltip title={rule.enabled ? 'Вимкнути правило' : 'Увімкнути правило'}>
          <Switch size="small" checked={rule.enabled} onChange={e => onChange({ enabled: e.target.checked })} />
        </Tooltip>
        {/* autoSelect keeps what was typed when the field loses focus. */}
        <Autocomplete
          freeSolo autoSelect selectOnFocus handleHomeEndKeys
          sx={{ flex: 1, opacity: rule.enabled ? 1 : 0.6 }}
          options={allTags.groups}
          value={rule.group || null}
          onChange={(_, value) => onChange({ group: typeof value === 'string' ? value.trim() : '' })}
          renderInput={params => (
            <TextField {...params} size="small" label="Група" placeholder="Сім'я, Друзі..." />
          )}
        />
        <Tooltip title="Видалити правило">
          <IconButton size="small" onClick={onDelete}>
            <DeleteIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, opacity: rule.enabled ? 1 : 0.6 }}>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <TextField select size="small" label="Коли на фото" value={rule.match} sx={{ flex: 1 }}
            onChange={e => onChange({ match: e.target.value as GroupRuleMatch })}>
            {MATCHES.map(m => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
          </TextField>
          {rule.match === 'AtLeast' && (
            <TextField select size="small" label="Щонайменше" value={Math.max(2, rule.minCount)} sx={{ width: 120 }}
              onChange={e => onChange({ minCount: Number(e.target.value) })}>
              {counts.map(c => <MenuItem key={c} value={c}>{c}</MenuItem>)}
            </TextField>
          )}
        </Box>

        <Autocomplete
          multiple freeSolo
          options={allTags.people}
          value={rule.people}
          onChange={(_, v) => onChange({ people: v as string[] })}
          renderTags={(val, getProps) =>
            val.map((opt, i) => <Chip label={opt} size="small" {...getProps({ index: i })} key={i} />)
          }
          renderInput={params => (
            <TextField {...params} size="small" label="Люди" placeholder="Додати людину..." />
          )}
        />

        <FormControlLabel sx={{ mt: -1, alignSelf: 'flex-start' }}
          control={<Checkbox size="small" checked={rule.onlyThese}
            onChange={e => onChange({ onlyThese: e.target.checked })} />}
          label={<Typography variant="body2">і нікого, крім них</Typography>} />

        <Autocomplete
          multiple freeSolo
          sx={{ mt: -1 }}
          options={allTags.places}
          value={rule.places}
          onChange={(_, v) => onChange({ places: v as string[] })}
          renderTags={(val, getProps) =>
            val.map((opt, i) => <Chip label={opt} size="small" color="success" {...getProps({ index: i })} key={i} />)
          }
          renderInput={params => (
            <TextField {...params} size="small" label="Місце"
              placeholder={rule.places.length ? '' : 'Будь-яке'}
              helperText="Якщо вказати, місце фото має містити одне з цих слів" />
          )}
        />
      </Box>

      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography variant="caption" sx={{ flex: 1 }}
          color={isComplete(rule) ? 'text.secondary' : 'warning.main'}>
          {summary(rule, count)}
        </Typography>
        <Button size="small" onClick={onApply}
          disabled={busy || !rule.enabled || !isComplete(rule) || !count?.missing}>
          {count?.missing ? `Додати на ${n(count.missing)} фото` : 'Застосувати'}
        </Button>
      </Box>
    </Paper>
  )
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

interface Props {
  open: boolean
  roots: string[]
  /** Offered in the fields. */
  allTags: AllTagsResponse
  /** Rules were run over the library; by file, the groups they added. */
  onApplied: (ruleGroups: Record<string, string[]>) => void
  onClose: () => void
}

/**
 * Rules that put photos into a group by who is on them. Every tag write from then on
 * follows them; photos tagged earlier get the group when a rule is applied here.
 */
export function GroupRulesDialog({ open, roots, allTags, onApplied, onClose }: Props) {
  const [rules, setRules] = useState<GroupRule[] | null>(null)
  // Rule cards are a form each; on a phone they get the whole screen.
  const phone = usePhoneLayout()
  const [loadError, setLoadError] = useState(false)
  // An API from before group rules has none to show, and says so instead of failing.
  const offered = useFeature(FEATURES.groupRules)
  const [unsupported, setUnsupported] = useState(false)
  const [counts, setCounts] = useState<Map<string, GroupRuleCount>>(new Map())
  const [countsVersion, setCountsVersion] = useState(0)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [applying, setApplying] = useState<string | null>(null)
  // What the last apply did, or that it failed.
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null)
  // What the next save sends: the newest edit, not the one a timer was set for.
  const latest = useRef<GroupRule[] | null>(null)
  const dirty = useRef(false)
  const saveTimer = useRef<ReturnType<typeof setTimeout>>()
  // Saves go one after another, so an older list never lands after a newer one.
  const saving = useRef<Promise<boolean>>(Promise.resolve(true))
  const previewSeq = useRef(0)

  useEffect(() => {
    if (!open) return
    setRules(null); setLoadError(false); setUnsupported(false); setNote(null); setSaveState('idle'); setCounts(new Map())
    latest.current = null
    dirty.current = false
    if (offered !== true) return
    groupRulesApi.get()
      .then(res => { latest.current = res.data; setRules(res.data) })
      .catch(error => {
        if (isFeatureUnsupported(error)) setUnsupported(true)
        else setLoadError(true)
      })
  }, [open, offered])

  useEffect(() => {
    if (!open || !rules || !roots.length) return
    const seq = ++previewSeq.current
    const timer = setTimeout(() => {
      groupRulesApi.preview(roots, rules)
        .then(res => { if (seq === previewSeq.current) setCounts(new Map(res.data.map(c => [c.id, c]))) })
        .catch(() => {})
    }, PREVIEW_DELAY_MS)
    return () => clearTimeout(timer)
  }, [open, rules, roots, countsVersion])

  const save = (): Promise<boolean> => {
    clearTimeout(saveTimer.current)
    saving.current = saving.current.then(async () => {
      if (!dirty.current || !latest.current) return true
      dirty.current = false
      setSaveState('saving')
      try {
        await groupRulesApi.save(latest.current)
        setSaveState('saved')
        return true
      } catch {
        dirty.current = true
        setSaveState('error')
        return false
      }
    })
    return saving.current
  }

  const change = (next: GroupRule[]) => {
    latest.current = next
    setRules(next)
    dirty.current = true
    setSaveState('saving')
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(save, SAVE_DELAY_MS)
  }

  const update = (id: string, patch: Partial<GroupRule>) =>
    change((latest.current ?? []).map(r => (r.id === id ? { ...r, ...patch } : r)))

  const apply = async (rule?: GroupRule) => {
    setApplying(rule?.id ?? 'all')
    setNote(null)
    try {
      // Applying goes by the saved rules, so what is on screen has to be saved first.
      if (!(await save())) return
      const res = await groupRulesApi.apply(roots, rule ? [rule.id] : undefined)
      const files = Object.keys(res.data.ruleGroups).length
      if (files) onApplied(res.data.ruleGroups)
      setNote({
        text: !files ? 'Нових фото для груп не знайшлося'
          : rule ? `Групу «${rule.group}» додано на ${n(files)} фото`
          : `Групи додано на ${n(files)} фото`
      })
      setCountsVersion(v => v + 1)
    } catch {
      setNote({ text: 'Не вдалося застосувати правила', error: true })
    } finally {
      setApplying(null)
    }
  }

  const close = async () => {
    // An added rule nobody filled in is not worth keeping.
    const current = latest.current
    if (current?.some(isBlank)) change(current.filter(r => !isBlank(r)))
    if (await save()) onClose()
  }

  const runnable = (rules ?? []).filter(r => r.enabled && isComplete(r) && (counts.get(r.id)?.missing ?? 0) > 0)

  return (
    <Dialog open={open} onClose={close} maxWidth="sm" fullWidth fullScreen={phone} scroll="paper">
      <DialogTitle>Правила груп</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Група додається до фото сама, щойно на ньому позначають людей чи місце: у панелі тегів,
          для кількох фото одразу або підтвердженням облич. Правила лише додають групи і не знімають їх.
          Фото, позначені раніше, отримають групу кнопкою «Додати».
        </Typography>

        {offered === false || unsupported ? (
          <Typography color="text.secondary" variant="body2">{FEATURE_UNSUPPORTED}</Typography>
        ) : loadError ? (
          <Typography color="error.main" variant="body2">Не вдалося завантажити правила</Typography>
        ) : !rules ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}><CircularProgress size={24} /></Box>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            {rules.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 2 }}>
                Правил ще немає
              </Typography>
            )}
            {rules.map(rule => (
              <RuleCard key={rule.id} rule={rule} count={counts.get(rule.id)} allTags={allTags}
                busy={applying !== null}
                onChange={patch => update(rule.id, patch)}
                onDelete={() => change((latest.current ?? []).filter(r => r.id !== rule.id))}
                onApply={() => apply(rule)} />
            ))}
            <Button startIcon={<AddIcon />} sx={{ alignSelf: 'flex-start' }}
              onClick={() => change([...(latest.current ?? []), newRule()])}>
              Додати правило
            </Button>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Typography variant="caption" sx={{ flex: 1, pl: 1 }}
          color={note?.error || (!note && saveState === 'error') ? 'error.main' : 'text.secondary'}>
          {note?.text
            || (saveState === 'saving' && 'Збереження…')
            || (saveState === 'saved' && '✓ Збережено')
            || (saveState === 'error' && 'Не вдалося зберегти правила')
            || ''}
        </Typography>
        {applying !== null && <CircularProgress size={16} sx={{ mr: 1 }} />}
        <Button onClick={() => apply()} disabled={applying !== null || runnable.length === 0}>
          Застосувати всі
        </Button>
        <Button onClick={close}>Закрити</Button>
      </DialogActions>
    </Dialog>
  )
}
