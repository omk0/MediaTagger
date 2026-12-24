import { Fragment, useEffect, useState } from 'react'
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Typography,
  RadioGroup, FormControlLabel, Radio, Box, Slider, Switch, Divider, CircularProgress,
  TextField, FormControl, InputLabel, Select, MenuItem, ToggleButton, ToggleButtonGroup
} from '@mui/material'
import {
  AppSettings, VideoFaceMode, FaceDeviceInfo, facesApi, settingsApi, FEATURES, FEATURE_UNSUPPORTED
} from '../api/client'
import { useFeature } from '../useFeature'
import { ServerConnect } from './ServerConnect'
import { TagField } from './TagFields'
import { usePhoneLayout } from '../hooks/usePhoneLayout'
import { setLook, useLook } from '../hooks/useLook'
import { LAYOUTS, LOOKS, Layout, Look } from '../utils/look'

const VIDEO_MODES: { value: VideoFaceMode; label: string; hint: string }[] = [
  { value: 'Frames', label: 'Усе відео', hint: 'Кадр кожні ~2 с, до 16 на відео. Знаходить і тих, хто з\'являється посередині.' },
  { value: 'Detailed', label: 'Усе відео, детально', hint: 'Кадр щосекунди, до 48 на відео. Більше ракурсів кожної людини, але сканування в кілька разів довше.' },
  { value: 'Cover', label: 'Лише обкладинка', hint: 'Один кадр, той, що видно в галереї. Найшвидше, але багатьох людей пропускає.' },
  { value: 'Off', label: 'Не шукати у відео', hint: 'Відео пропускаються. Те, що в них уже знайдено, лишається.' },
]

interface Props {
  open: boolean
  settings: AppSettings
  /** Known people, offered for the default photographer. */
  people: string[]
  onChange: (settings: AppSettings) => Promise<unknown> | void
  onClose: () => void
  onOpenGroupRules: () => void
}

/** App-wide preferences. Each change is saved as soon as it is made. */
export function SettingsDialog({ open, settings, people, onChange, onClose, onOpenGroupRules }: Props) {
  const videoFaces = settings.videoFaces ?? 'Frames'
  // A long page of options; on a phone it gets the whole screen rather than a narrow card.
  const phone = usePhoneLayout()
  const look = useLook()
  const [device, setDevice] = useState<FaceDeviceInfo | null>(null)
  const [checkingDevice, setCheckingDevice] = useState(false)
  // The slider moves freely; only where it is let go is saved, since each save restarts the scan.
  const [threadsDraft, setThreadsDraft] = useState(settings.faceThreads ?? 0)
  const [backup, setBackup] = useState<{ state: 'idle' | 'working' | 'done' | 'failed'; note?: string }>({ state: 'idle' })

  const [cache, setCache] = useState<{ bytes: number; files: number; limitBytes: number } | null>(null)
  const [cacheGb, setCacheGb] = useState(String(settings.thumbnailCacheGb ?? 10))
  // false only when the server answered /health without these; an older API has neither.
  const backupOffered = useFeature(FEATURES.backup) !== false
  const cacheOffered = useFeature(FEATURES.thumbnailCache) !== false

  const loadCache = () => {
    if (!cacheOffered) return
    settingsApi.thumbnailCache().then(res => setCache(res.data)).catch(() => setCache(null))
  }

  const saveCacheLimit = () => {
    const gb = Math.round(Number(cacheGb))
    if (!Number.isFinite(gb) || gb < 1 || gb > 1000) { setCacheGb(String(settings.thumbnailCacheGb ?? 10)); return }
    if (gb !== (settings.thumbnailCacheGb ?? 10)) void save({ thumbnailCacheGb: gb }).then(loadCache)
  }

  const clearCache = () => {
    settingsApi.clearThumbnailCache().then(loadCache).catch(() => {})
  }

  const makeBackup = () => {
    setBackup({ state: 'working' })
    settingsApi.backup()
      .then(res => setBackup({
        state: 'done',
        note: `Збережено: ${res.data.path} (файлів тегів: ${res.data.tagFiles}${res.data.faces ? ', обличчя' : ''})`
      }))
      .catch(() => setBackup({ state: 'failed' }))
  }

  const loadDevice = () => {
    setCheckingDevice(true)
    facesApi.device()
      .then(res => setDevice(res.data))
      .catch(() => setDevice(null))
      .finally(() => setCheckingDevice(false))
  }

  useEffect(() => {
    if (!open) return
    setThreadsDraft(settings.faceThreads ?? 0)
    setCacheGb(String(settings.thumbnailCacheGb ?? 10))
    loadDevice()
    loadCache()
  }, [open])

  const save = async (patch: Partial<AppSettings>, recheckDevice = false) => {
    await onChange({ ...settings, ...patch })
    // Whether the card took the models is only known once the server tries.
    if (recheckDevice) loadDevice()
  }

  const maxThreads = device?.processorCount ?? 16
  const threadsLabel = threadsDraft === 0
    ? `Авто${device ? ` (${device.autoThreads})` : ''}`
    : `${threadsDraft}`

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth fullScreen={phone}>
      <DialogTitle>Налаштування</DialogTitle>
      <DialogContent>
        <Typography variant="subtitle2" gutterBottom>Вигляд</Typography>
        <RadioGroup value={look.look} onChange={e => setLook({ look: e.target.value as Look })}>
          {LOOKS.map((option, i) => (
            <Fragment key={option.value}>
            {option.family && option.family !== LOOKS[i - 1]?.family && (
              <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, mb: 0.75 }}>{option.family}</Typography>
            )}
            <FormControlLabel value={option.value} control={<Radio size="small" />}
              sx={{ alignItems: 'flex-start', mb: 1, '& .MuiRadio-root': { pt: 0.25 } }}
              label={
                <Box>
                  <Typography variant="body2">{option.label}</Typography>
                  <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4}>
                    {option.hint}
                  </Typography>
                </Box>
              } />
            </Fragment>
          ))}
        </RadioGroup>
        {/* The standard look has no light theme to switch from. */}
        {look.look !== 'standard' && (
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 0.75 }}>
            <FormControlLabel
              control={<Switch size="small" checked={look.system}
                // Taken over by hand, the theme starts from what is on screen.
                onChange={e => setLook({ system: e.target.checked, dark: look.dark })} />}
              label={<Typography variant="body2">Тема як у системі</Typography>} />
            <FormControlLabel disabled={look.system}
              control={<Switch size="small" checked={look.dark} onChange={e => setLook({ dark: e.target.checked })} />}
              label={<Typography variant="body2">Темна тема</Typography>} />
          </Box>
        )}
        <Typography variant="body2" sx={{ mt: 1, mb: 0.5 }}>Розташування</Typography>
        <ToggleButtonGroup size="small" exclusive fullWidth value={look.layout} aria-label="Розташування"
          onChange={(_, layout: Layout | null) => { if (layout) setLook({ layout }) }}>
          {LAYOUTS.map(option => (
            <ToggleButton key={option.value} value={option.value} sx={{ textTransform: 'none' }}>{option.label}</ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4} sx={{ mt: 0.5 }}>
          {LAYOUTS.find(option => option.value === look.layout)?.hint}
        </Typography>
        <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4} sx={{ mt: 1.5 }}>
          Запам'ятовується на цьому пристрої: телефон і комп'ютер можуть виглядати по-різному.
        </Typography>

        <Divider sx={{ my: 2 }} />

        <Typography variant="subtitle2" gutterBottom>Сервер</Typography>
        <Box sx={{ mt: 1 }}>
          <ServerConnect />
        </Box>
        <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4} sx={{ mt: 0.5 }}>
          Адреса API на NAS. Шлях до фото має бути таким, яким його бачить сервер.
        </Typography>

        <Divider sx={{ my: 2 }} />

        <Typography variant="subtitle2" gutterBottom>Фотограф за замовчуванням</Typography>
        <TagField kind="photographers" placeholder="Нікого" sx={{ mt: 1 }}
          autoSelect
          options={people}
          value={settings.defaultPhotographer || null}
          onChange={(_, value) => save({ defaultPhotographer: typeof value === 'string' ? value.trim() : '' })}
        />
        <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4} sx={{ mt: 0.5 }}>
          Підставляється на фото, де фотографа ще не вказували, і зберігається разом
          з іншими тегами цього фото. Якщо очистити поле на фото, воно лишиться порожнім.
        </Typography>

        <Divider sx={{ my: 2 }} />

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box sx={{ flex: 1 }}>
            <Typography variant="subtitle2">Компанії</Typography>
            <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4}>
              Додавати фото до компанії за тим, хто на ньому є.
            </Typography>
          </Box>
          <Button size="small" onClick={onOpenGroupRules}>Правила</Button>
        </Box>

        <Divider sx={{ my: 2 }} />

        <Typography variant="subtitle2">Перегляд</Typography>
        <FormControlLabel sx={{ mt: 1, alignItems: 'flex-start', '& .MuiSwitch-root': { mt: -0.5 } }}
          control={
            <Switch size="small" checked={!!settings.closeViewerOnOutsideClick}
              onChange={e => save({ closeViewerOnOutsideClick: e.target.checked })} />
          }
          label={
            <Box>
              <Typography variant="body2">Закривати клацанням поза фото</Typography>
              <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4}>
                Клацання на темне тло навколо фото чи відео закриває перегляд. Клацання по самому фото,
                кнопках і стрічці мініатюр, як і перетягування збільшеного фото, його не закривають.
              </Typography>
            </Box>
          } />
        <FormControlLabel sx={{ mt: 1, alignItems: 'flex-start', '& .MuiSwitch-root': { mt: -0.5 } }}
          control={
            <Switch size="small" checked={settings.doubleClickFullscreen !== false}
              onChange={e => save({ doubleClickFullscreen: e.target.checked })} />
          }
          label={
            <Box>
              <Typography variant="body2">Подвійне клацання на весь екран</Typography>
              <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4}>
                Подвійне клацання по фото в галереї або по картці обличчя відкриває його на весь екран.
                Якщо вимкнути, фото відкривається у вікні перегляду.
              </Typography>
            </Box>
          } />
        <FormControlLabel sx={{ mt: 1, alignItems: 'flex-start', '& .MuiSwitch-root': { mt: -0.5 } }}
          control={
            <Switch size="small" checked={settings.copyPhotoOnCtrlC !== false}
              onChange={e => save({ copyPhotoOnCtrlC: e.target.checked })} />
          }
          label={
            <Box>
              <Typography variant="body2">Ctrl+C копіює відкрите фото</Typography>
              <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4}>
                Поки фото відкрите, Ctrl+C кладе його в буфер, і його можна вставити в іншу програму,
                наприклад у Telegram. Відео не копіюється.
              </Typography>
            </Box>
          } />

        <Divider sx={{ my: 2 }} />

        <Typography variant="subtitle2" gutterBottom>Обличчя у відео</Typography>
        <RadioGroup value={videoFaces}
          onChange={e => save({ videoFaces: e.target.value as VideoFaceMode })}>
          {VIDEO_MODES.map(mode => (
            <FormControlLabel key={mode.value} value={mode.value} control={<Radio size="small" />}
              sx={{ alignItems: 'flex-start', mb: 1, '& .MuiRadio-root': { pt: 0.25 } }}
              label={
                <Box>
                  <Typography variant="body2">{mode.label}</Typography>
                  <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4}>
                    {mode.hint}
                  </Typography>
                </Box>
              } />
          ))}
        </RadioGroup>

        <Divider sx={{ my: 2 }} />

        <Typography variant="subtitle2">Швидкість пошуку облич</Typography>
        <Box sx={{ display: 'flex', alignItems: 'baseline', mt: 1 }}>
          <Typography variant="body2" sx={{ flex: 1 }}>Потоки процесора</Typography>
          <Typography variant="body2" fontWeight={600}>
            {threadsLabel}{device ? ` з ${device.processorCount}` : ''}
          </Typography>
        </Box>
        <Slider size="small" min={0} max={maxThreads} step={1} value={Math.min(threadsDraft, maxThreads)}
          onChange={(_, v) => setThreadsDraft(v as number)}
          onChangeCommitted={(_, v) => save({ faceThreads: v as number })}
          marks={[{ value: 0, label: 'Авто' }, { value: maxThreads, label: `${maxThreads}` }]}
          sx={{ mx: 1, width: 'calc(100% - 16px)' }} />
        <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4}>
          Скільки файлів обробляється одночасно. Більше — швидше, але комп'ютер під час сканування
          працюватиме повільніше. «Авто» лишає більшу частину процесора вільною.
        </Typography>

        <FormControlLabel sx={{ mt: 1.5, alignItems: 'flex-start', '& .MuiSwitch-root': { mt: -0.5 } }}
          control={
            <Switch size="small" checked={!!settings.faceGpu}
              disabled={device ? !device.gpuSupported : false}
              onChange={e => save({ faceGpu: e.target.checked }, true)} />
          }
          label={
            <Box>
              <Typography variant="body2">Використовувати відеокарту</Typography>
              <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4}>
                Пошук облич на кадрі робить відеокарта (DirectML), це пришвидшує сканування на 20–30%.
                Розпізнавання, хто це, лишається на процесорі, щоб результати збігалися з уже збереженими.
              </Typography>
            </Box>
          } />
        <Box sx={{ mt: 0.5, ml: 5.5, display: 'flex', alignItems: 'center', gap: 1, minHeight: 20 }}>
          {checkingDevice ? (
            <>
              <CircularProgress size={12} />
              <Typography variant="caption" color="text.secondary">Перевірка…</Typography>
            </>
          ) : device && !device.gpuSupported ? (
            <Typography variant="caption" color="text.secondary">Доступно лише для Windows.</Typography>
          ) : device && settings.faceGpu ? (
            device.usingGpu
              ? <Typography variant="caption" color="success.main">Працює на відеокарті.</Typography>
              : <Typography variant="caption" color="warning.main" title={device.gpuError ?? undefined}>
                  Відеокарта не запрацювала, використовується процесор.
                </Typography>
          ) : null}
        </Box>

        <Divider sx={{ my: 2 }} />

        <Typography variant="subtitle2">Кеш мініатюр</Typography>
        {cacheOffered ? (
          <>
            <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4} sx={{ mt: 0.5 }}>
              {cache
                ? `Зараз ${(cache.bytes / 1024 ** 3).toFixed(2)} ГБ, файлів: ${cache.files.toLocaleString('uk-UA')}. `
                : ''}
              Коли місце закінчується, першими зникають мініатюри, які давно не показували; вони створюються наново.
            </Typography>
            <Box sx={{ mt: 1, display: 'flex', alignItems: 'center', gap: 1 }}>
              <TextField size="small" type="number" label="Ліміт, ГБ" value={cacheGb}
                onChange={e => setCacheGb(e.target.value)} onBlur={saveCacheLimit}
                inputProps={{ min: 1, max: 1000 }} sx={{ width: 110 }} />
              <Button size="small" variant="outlined" onClick={clearCache}>Очистити</Button>
            </Box>
          </>
        ) : (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
            {FEATURE_UNSUPPORTED}
          </Typography>
        )}

        <Divider sx={{ my: 2 }} />

        <Typography variant="subtitle2">Копія тегів</Typography>
        {backupOffered ? (
          <>
            <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4} sx={{ mt: 0.5 }}>
              Усі файли тегів і база облич пакуються в архів у каталозі кешу API, останніх 14 копій лишається.
              Автоматично це відбувається з обраною частотою, а кнопкою копію можна зробити зараз.
            </Typography>
            <FormControl size="small" sx={{ mt: 1, minWidth: 200 }}>
              <InputLabel id="backup-every">Автоматична копія</InputLabel>
              <Select labelId="backup-every" label="Автоматична копія" value={settings.backupEveryDays ?? 7}
                onChange={e => save({ backupEveryDays: Number(e.target.value) })}>
                <MenuItem value={0}>Ніколи</MenuItem>
                <MenuItem value={1}>Щодня</MenuItem>
                <MenuItem value={7}>Раз на тиждень</MenuItem>
                <MenuItem value={30}>Раз на місяць</MenuItem>
              </Select>
            </FormControl>
            <Box sx={{ mt: 1, display: 'flex', alignItems: 'center', gap: 1 }}>
              <Button size="small" variant="outlined" disabled={backup.state === 'working'} onClick={makeBackup}>
                Зробити копію зараз
              </Button>
              {backup.state === 'working' && <CircularProgress size={14} />}
            </Box>
          </>
        ) : (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
            {FEATURE_UNSUPPORTED}
          </Typography>
        )}
        {backup.state === 'done' && (
          <Typography variant="caption" color="success.main" display="block" sx={{ mt: 0.5, wordBreak: 'break-all' }}>
            {backup.note}
          </Typography>
        )}
        {backup.state === 'failed' && (
          <Typography variant="caption" color="error" display="block" sx={{ mt: 0.5 }}>
            Не вдалося зробити копію. Деталі — у журналі API.
          </Typography>
        )}

        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 2 }}>
          Після зміни пошук облич перезапускається: доробляє відео, оброблені простіше, ніж обрано,
          і продовжує вже з новою швидкістю. Підтверджені обличчя зберігаються.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Закрити</Button>
      </DialogActions>
    </Dialog>
  )
}
