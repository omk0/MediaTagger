import { useEffect, useRef, useState } from 'react'
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Typography, Box, Paper,
  Switch, TextField, MenuItem, Checkbox, FormControlLabel,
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
import { GroupChange } from '../utils/tagWrites'
import { tagWrites } from '../utils/tagWriteQueue'
import { TagField, TagsField } from './TagFields'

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
  if (!rule.group.trim()) return 'Вкажіть компанію'
  if (!rule.people.length) return 'Додайте хоча б одну людину'
  if (!count) return 'Підрахунок…'
  const off = rule.enabled ? '' : 'Вимкнене. '
  if (!count.matches) return `${off}Поки жодне фото не підходить`
  return `${off}Підходить ${n(count.matches)} фото, ` +
    (count.missing ? `без компанії — ${n(count.missing)}` : 'у всіх компанія вже є')
}

function RuleCard({ rule, count, allTags, busy, reapplies, onChange, onDelete, onApply, onReapply }: {
  rule: GroupRule
  count?: GroupRuleCount
  allTags: AllTagsResponse
  busy: boolean
  /** The API can take groups off again. */
  reapplies: boolean
  onChange: (patch: Partial<GroupRule>) => void
  onDelete: () => void
  onApply: () => void
  onReapply: () => void
}) {
  const ready = rule.enabled && isComplete(rule)
  const losing = reapplies && ready ? count?.losing ?? 0 : 0
  const unexplained = reapplies && ready ? count?.unexplained ?? 0 : 0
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
        <TagField
          kind="groups" label="Компанія" placeholder="Сім'я, Друзі..." autoSelect
          sx={{ flex: 1, opacity: rule.enabled ? 1 : 0.6 }}
          options={allTags.groups}
          value={rule.group || null}
          onChange={(_, value) => onChange({ group: typeof value === 'string' ? value.trim() : '' })}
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

        <TagsField kind="people" label="Люди" placeholder="Додати людину..."
          options={allTags.people} value={rule.people} onChange={people => onChange({ people })} />

        <FormControlLabel sx={{ mt: -1, alignSelf: 'flex-start' }}
          control={<Checkbox size="small" checked={rule.onlyThese}
            onChange={e => onChange({ onlyThese: e.target.checked })} />}
          label={<Typography variant="body2">і нікого, крім них</Typography>} />

        <TagsField kind="places" label="Місце" chipColor="success" sx={{ mt: -1 }}
          placeholder={rule.places.length ? '' : 'Будь-яке'}
          helperText="Якщо вказати, місце фото має містити одне з цих слів"
          options={allTags.places} value={rule.places} onChange={places => onChange({ places })} />
      </Box>

      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 1 }}>
        <Box sx={{ flex: '1 1 200px' }}>
          <Typography variant="caption" component="div"
            color={isComplete(rule) ? 'text.secondary' : 'warning.main'}>
            {summary(rule, count)}
          </Typography>
          {losing > 0 && (
            <Typography variant="caption" component="div" color="warning.main">
              Компанію додано раніше, а тепер правило її не дає — {n(losing)} фото
            </Typography>
          )}
          {unexplained > 0 && (
            <Tooltip title={'Компанію на них поставлено вручну, іншим правилом, якого вже немає, або ще до того, '
              + 'як застосунок почав запам\'ятовувати, що додали правила. Зняти її можна через «Перезастосувати…», '
              + 'окремою галочкою.'}>
              <Typography variant="caption" component="div" color="text.secondary">
                Ще {n(unexplained)} фото в компанії не за правилом — їх не змінюємо без дозволу
              </Typography>
            </Tooltip>
          )}
        </Box>
        {/* With nothing to add, re-applying is the one thing left to do. */}
        {(losing + unexplained === 0 || !!count?.missing) && (
          <Button size="small" onClick={onApply} disabled={busy || !ready || !count?.missing}>
            {count?.missing ? `Додати на ${n(count.missing)} фото` : 'Застосувати'}
          </Button>
        )}
        {losing + unexplained > 0 && (
          <Button size="small" color={losing ? 'warning' : 'inherit'} onClick={onReapply} disabled={busy}>Перезастосувати…</Button>
        )}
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
  /** Rules were run over the library; by file, the groups they added and took off. */
  onApplied: (change: GroupChange) => void
  onClose: () => void
}

/**
 * Rules that put photos into a group by who is on them. Every tag write from then on
 * follows them; photos tagged earlier get the group when a rule is applied here. Once a rule
 * has changed, re-applying it also takes off the groups it added and no longer gives.
 */
export function GroupRulesDialog({ open, roots, allTags, onApplied, onClose }: Props) {
  const [rules, setRules] = useState<GroupRule[] | null>(null)
  // Rule cards are a form each; on a phone they get the whole screen.
  const phone = usePhoneLayout()
  const [loadError, setLoadError] = useState(false)
  // An API from before group rules has none to show, and says so instead of failing.
  const offered = useFeature(FEATURES.groupRules)
  const [unsupported, setUnsupported] = useState(false)
  const reapplies = useFeature(FEATURES.groupRulesReapply) === true
  const [counts, setCounts] = useState<Map<string, GroupRuleCount>>(new Map())
  const [countsVersion, setCountsVersion] = useState(0)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [applying, setApplying] = useState<string | null>(null)
  // A re-apply that would take groups off, counted and waiting for a yes. No rule means all.
  const [asking, setAsking] = useState<
    { rule?: GroupRule; gaining: number; losing: number; unexplained: number } | null>(null)
  // The answer covers groups that may have been set by hand. Asked for one rule at a time.
  const [withUnexplained, setWithUnexplained] = useState(false)
  // Apart from the numbers, which stay on screen while the question fades out.
  const [confirming, setConfirming] = useState(false)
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
    setRules(null); setLoadError(false); setUnsupported(false); setNote(null); setConfirming(false); setSaveState('idle'); setCounts(new Map())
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

  /** Runs rules in line with the tag writes, so one under way or still owed neither misses nor undoes them. */
  const runRules = async (run: () => Promise<GroupChange>): Promise<GroupChange> => {
    const change = await tagWrites.inOrder(async () => {
      const done = await run()
      tagWrites.regrouped(done)
      return done
    })
    if (Object.keys(change.added).length || Object.keys(change.removed).length) onApplied(change)
    return change
  }

  const apply = async (rule?: GroupRule) => {
    setApplying(rule?.id ?? 'all')
    setNote(null)
    try {
      // Applying goes by the saved rules, so what is on screen has to be saved first.
      if (!(await save())) return
      const change = await runRules(async () => ({
        added: (await groupRulesApi.apply(roots, rule ? [rule.id] : undefined)).data.ruleGroups, removed: {}
      }))
      const files = Object.keys(change.added).length
      setNote({
        text: !files ? 'Нових фото для компаній не знайшлося'
          : rule ? `Компанію «${rule.group}» додано на ${n(files)} фото`
          : `Компанії додано на ${n(files)} фото`
      })
      setCountsVersion(v => v + 1)
    } catch {
      setNote({ text: 'Не вдалося застосувати правила', error: true })
    } finally {
      setApplying(null)
    }
  }

  /** Counts first and asks; with the answer given, does it. */
  const reapply = async (rule: GroupRule | undefined, confirmed: boolean) => {
    setConfirming(false)
    setApplying(rule?.id ?? 'all')
    setNote(null)
    const ids = rule ? [rule.id] : undefined
    try {
      if (!(await save())) return
      if (!confirmed) {
        // The counts on the card may be older than the rule as saved just now.
        const [{ gaining, losing }, unexplained] = await tagWrites.inOrder(async () => [
          (await groupRulesApi.reapply(roots, ids, { dryRun: true })).data,
          rule ? (await groupRulesApi.preview(roots, latest.current ?? [])).data
            .find(c => c.id === rule.id)?.unexplained ?? 0 : 0
        ] as const)
        if (gaining || losing || unexplained) {
          setAsking({ rule, gaining, losing, unexplained })
          setWithUnexplained(false)
          setConfirming(true)
        } else setNote({ text: 'Усі фото вже відповідають правилам' })
        return
      }
      const change = await runRules(async () => {
        const { ruleGroups, removedGroups } = (await groupRulesApi.reapply(roots, ids, { unexplained: withUnexplained })).data
        return { added: ruleGroups, removed: removedGroups }
      })
      setNote({
        text: `Компанію додано на ${n(Object.keys(change.added).length)} фото, `
          + `знято з ${n(Object.keys(change.removed).length)}`
      })
      setCountsVersion(v => v + 1)
    } catch {
      setNote({ text: 'Не вдалося перезастосувати правила', error: true })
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
  const stale = reapplies
    && (rules ?? []).some(r => r.enabled && isComplete(r) && (counts.get(r.id)?.losing ?? 0) > 0)

  return (
    <>
    <Dialog open={open} onClose={close} maxWidth="sm" fullWidth fullScreen={phone} scroll="paper">
      <DialogTitle>Правила компаній</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Компанія додається до фото сама, щойно на ньому позначають людей чи місце: у панелі тегів,
          для кількох фото одразу або підтвердженням облич. Самі правила лише додають компанії і не знімають їх.
          Фото, позначені раніше, отримають компанію кнопкою «Додати».
          {reapplies && ' Якщо ви змінили правило, «Перезастосувати» ще й зніме компанію, яку воно додало раніше, '
            + 'з фото, що більше не підходять. Поставлене вручну лишається, якщо не дозволити інше.'}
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
                busy={applying !== null} reapplies={reapplies}
                onChange={patch => update(rule.id, patch)}
                onDelete={() => change((latest.current ?? []).filter(r => r.id !== rule.id))}
                onApply={() => apply(rule)}
                onReapply={() => reapply(rule, false)} />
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
        {stale && (
          <Button color="warning" onClick={() => reapply(undefined, false)} disabled={applying !== null}>
            Перезастосувати всі…
          </Button>
        )}
        <Button onClick={close}>Закрити</Button>
      </DialogActions>
    </Dialog>

    <Dialog open={confirming} onClose={() => setConfirming(false)} maxWidth="xs" fullWidth>
      <DialogTitle>
        {asking?.rule ? `Перезастосувати правило «${asking.rule.group}»?` : 'Перезастосувати всі правила?'}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2">Отримають компанію: {n(asking?.gaining ?? 0)} фото</Typography>
        <Typography variant="body2" color="warning.main">Втратять додану раніше: {n(asking?.losing ?? 0)} фото</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          {withUnexplained
            ? 'Там, де компанію дає інше увімкнене правило, вона лишається.'
            : 'Знімається лише те, що додали самі правила. Компанії, поставлені вручну, і ті, що їх дає інше '
              + 'увімкнене правило, лишаються.'}
        </Typography>
        {!!asking?.unexplained && (
          <>
            <FormControlLabel sx={{ mt: 1.5, alignItems: 'flex-start' }}
              control={<Checkbox size="small" color="warning" sx={{ mt: -0.75 }} checked={withUnexplained}
                onChange={e => setWithUnexplained(e.target.checked)} />}
              label={
                <Typography variant="body2">
                  Зняти також з {n(asking.unexplained)} фото, які не підходять, але хто додав компанію — невідомо
                </Typography>
              } />
            {withUnexplained && (
              <Typography variant="body2" color="warning.main">
                Серед них можуть бути фото, де ви поставили компанію самі. Повернути її можна буде лише вручну.
              </Typography>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setConfirming(false)}>Скасувати</Button>
        <Button color="warning" variant="contained"
          disabled={!asking?.gaining && !asking?.losing && !withUnexplained} onClick={() => asking && reapply(asking.rule, true)}>
          Перезастосувати
        </Button>
      </DialogActions>
    </Dialog>
    </>
  )
}
