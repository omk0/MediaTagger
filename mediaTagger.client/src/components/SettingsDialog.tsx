import { Fragment, ReactNode, useEffect, useRef, useState } from 'react'
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Typography,
  RadioGroup, FormControlLabel, Radio, Box, Slider, Switch, Divider, CircularProgress, IconButton,
  TextField, FormControl, InputLabel, Select, MenuItem, ToggleButton, ToggleButtonGroup
} from '@mui/material'
import ArrowBackIcon from '@mui/icons-material/ArrowBack'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import PaletteIcon from '@mui/icons-material/PaletteOutlined'
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibraryOutlined'
import SellIcon from '@mui/icons-material/SellOutlined'
import FaceIcon from '@mui/icons-material/FaceOutlined'
import StorageIcon from '@mui/icons-material/StorageOutlined'
import DnsIcon from '@mui/icons-material/DnsOutlined'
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

type Category = 'look' | 'gallery' | 'tags' | 'faces' | 'storage' | 'server'

const CATEGORIES: { value: Category; label: string; icon: ReactNode }[] = [
  { value: 'look', label: 'Вигляд', icon: <PaletteIcon /> },
  { value: 'gallery', label: 'Галерея й перегляд', icon: <PhotoLibraryIcon /> },
  { value: 'tags', label: 'Теги', icon: <SellIcon /> },
  { value: 'faces', label: 'Обличчя', icon: <FaceIcon /> },
  { value: 'storage', label: 'Кеш і копії', icon: <StorageIcon /> },
  { value: 'server', label: 'Сервер', icon: <DnsIcon /> }
]

/** What a setting does, in small print under it. */
function Hint({ children, mt = 0.5 }: { children: ReactNode; mt?: number }) {
  return (
    <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.4} sx={{ mt }}>{children}</Typography>
  )
}

/** The name of a switch or a choice with its small print. */
function Described({ label, hint }: { label: string; hint: ReactNode }) {
  return (
    <Box>
      <Typography variant="body2">{label}</Typography>
      <Hint mt={0}>{hint}</Hint>
    </Box>
  )
}

function Toggle({ label, hint, checked, disabled, onChange }: {
  label: string; hint: ReactNode; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void
}) {
  return (
    <FormControlLabel sx={{ mt: 1.5, display: 'flex', alignItems: 'flex-start', '& .MuiSwitch-root': { mt: -0.5 } }}
      control={<Switch size="small" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />}
      label={<Described label={label} hint={hint} />} />
  )
}

interface Props {
  open: boolean
  settings: AppSettings
  /** Known people, offered for the default photographer. */
  people: string[]
  onChange: (settings: AppSettings) => Promise<unknown> | void
  onClose: () => void
  onOpenGroupRules: () => void
}

/**
 * App-wide preferences, a category at a time. Each change is saved as soon as it is made.
 * The categories stand beside what is in them; a phone shows the list first and goes into one.
 */
export function SettingsDialog({ open, settings, people, onChange, onClose, onOpenGroupRules }: Props) {
  const videoFaces = settings.videoFaces ?? 'Frames'
  // On a phone it gets the whole screen rather than a narrow card.
  const phone = usePhoneLayout()
  // Null until one is picked: the list on a phone, and the first one beside it elsewhere.
  const [picked, setPicked] = useState<Category | null>(null)
  const category = picked ?? (phone ? null : CATEGORIES[0].value)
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
    // A window comes back to where it was left; a phone starts from the list, as its own settings do.
    if (phone) setPicked(null)
  }, [open])

  // Asked for only where it is shown: trying the graphics card takes the server a while.
  useEffect(() => {
    if (!open) return
    if (category === 'faces') loadDevice()
    if (category === 'storage') loadCache()
  }, [open, category])

  // Back on the list, the keyboard goes on from the category just left.
  const list = useRef<HTMLElement>(null)
  const left = useRef<Category | null>(null)
  const backToList = () => { left.current = picked; setPicked(null) }
  useEffect(() => {
    if (category || !left.current) return
    list.current?.querySelector<HTMLElement>(`[data-category="${left.current}"]`)?.focus()
    left.current = null
  }, [category])

  const save = async (patch: Partial<AppSettings>, recheckDevice = false) => {
    await onChange({ ...settings, ...patch })
    // Whether the card took the models is only known once the server tries.
    if (recheckDevice) loadDevice()
  }

  const maxThreads = device?.processorCount ?? 16
  const threadsLabel = threadsDraft === 0
    ? `Авто${device ? ` (${device.autoThreads})` : ''}`
    : `${threadsDraft}`

  const pages: Record<Category, () => ReactNode> = {
    look: () => (
      <>
        <Typography variant="subtitle2" gutterBottom>Стиль</Typography>
        <RadioGroup value={look.look} onChange={e => setLook({ look: e.target.value as Look })}
          sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', columnGap: 1 }}>
          {LOOKS.map((option, i) => (
            <Fragment key={option.value}>
            {option.family && option.family !== LOOKS[i - 1]?.family && (
              <Typography variant="caption" color="text.secondary" sx={{ gridColumn: '1 / -1', mt: 0.5, mb: 0.75 }}>{option.family}</Typography>
            )}
            <FormControlLabel value={option.value} control={<Radio size="small" />}
              sx={{ alignItems: 'flex-start', mb: 1, '& .MuiRadio-root': { pt: 0.25 } }}
              label={<Described label={option.label} hint={option.hint} />} />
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
        <Hint>
          {LAYOUTS.find(option => option.value === look.layout)?.hint}
        </Hint>
        <Hint mt={1.5}>
          Запам'ятовується на цьому пристрої: телефон і комп'ютер можуть виглядати по-різному.
        </Hint>
      </>
    ),
    gallery: () => (
      <>
        <Typography variant="subtitle2">Галерея</Typography>
        <Toggle label="Відкривати на найновіших фото" checked={!!settings.openAtNewest}
          onChange={checked => save({ openAtNewest: checked })}
          hint="Після запуску галерея одразу показує найновіші: за зростанням дати — кінець списку, за спаданням — початок. За назвою чи розміром список відкривається з початку." />
        <Toggle label="Окреме сортування в папках" checked={settings.separateSorting !== false}
          onChange={checked => save({ separateSorting: checked })}
          hint="Галерея з усіма папками й відкрита папка мають кожна своє сортування та групування. Якщо вимкнути, у папках діє те саме, що в галереї." />

        <Divider sx={{ my: 2 }} />

        <Typography variant="subtitle2">Перегляд фото</Typography>
        <Toggle label="Подвійне клацання на весь екран" checked={settings.doubleClickFullscreen !== false}
          onChange={checked => save({ doubleClickFullscreen: checked })}
          hint="Подвійне клацання по фото в галереї або по картці обличчя відкриває його на весь екран. Якщо вимкнути, фото відкривається у вікні перегляду." />
        <Toggle label="Закривати клацанням поза фото" checked={!!settings.closeViewerOnOutsideClick}
          onChange={checked => save({ closeViewerOnOutsideClick: checked })}
          hint="Клацання на темне тло навколо фото чи відео закриває перегляд. Клацання по самому фото, кнопках і стрічці мініатюр, як і перетягування збільшеного фото, його не закривають." />
        <Toggle label="Ctrl+C копіює відкрите фото" checked={settings.copyPhotoOnCtrlC !== false}
          onChange={checked => save({ copyPhotoOnCtrlC: checked })}
          hint="Поки фото відкрите, Ctrl+C кладе його в буфер, і його можна вставити в іншу програму, наприклад у Telegram. Відео не копіюється." />
      </>
    ),
    tags: () => (
      <>
        <Typography variant="subtitle2" gutterBottom>Фотограф за замовчуванням</Typography>
        <TagField kind="photographers" placeholder="Нікого" sx={{ mt: 1 }}
          autoSelect
          options={people}
          value={settings.defaultPhotographer || null}
          onChange={(_, value) => save({ defaultPhotographer: typeof value === 'string' ? value.trim() : '' })}
        />
        <Hint>
          Підставляється на фото, де фотографа ще не вказували, і зберігається разом
          з іншими тегами цього фото. Якщо очистити поле на фото, воно лишиться порожнім.
        </Hint>

        <Divider sx={{ my: 2 }} />

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box sx={{ flex: 1 }}>
            <Typography variant="subtitle2">Компанії</Typography>
            <Hint mt={0}>
              Додавати фото до компанії за тим, хто на ньому є.
            </Hint>
          </Box>
          <Button size="small" onClick={onOpenGroupRules}>Правила</Button>
        </Box>
      </>
    ),
    faces: () => (
      <>
        <Typography variant="subtitle2" gutterBottom>Обличчя у відео</Typography>
        <RadioGroup value={videoFaces}
          onChange={e => save({ videoFaces: e.target.value as VideoFaceMode })}>
          {VIDEO_MODES.map(mode => (
            <FormControlLabel key={mode.value} value={mode.value} control={<Radio size="small" />}
              sx={{ alignItems: 'flex-start', mb: 1, '& .MuiRadio-root': { pt: 0.25 } }}
              label={<Described label={mode.label} hint={mode.hint} />} />
          ))}
        </RadioGroup>

        <Divider sx={{ my: 2 }} />

        <Typography variant="subtitle2" gutterBottom>Швидкість пошуку</Typography>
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
        <Hint mt={0}>
          Скільки файлів обробляється одночасно. Більше — швидше, але комп'ютер під час сканування
          працюватиме повільніше. «Авто» лишає більшу частину процесора вільною.
        </Hint>
        <Toggle label="Використовувати відеокарту" checked={!!settings.faceGpu}
          disabled={device ? !device.gpuSupported : false}
          onChange={checked => save({ faceGpu: checked }, true)}
          hint="Пошук облич на кадрі робить відеокарта (DirectML), це пришвидшує сканування на 20–30%. Розпізнавання, хто це, лишається на процесорі, щоб результати збігалися з уже збереженими." />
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
        <Hint mt={2}>
          Після зміни пошук облич перезапускається: доробляє відео, оброблені простіше, ніж обрано,
          і продовжує вже з новою швидкістю. Підтверджені обличчя зберігаються.
        </Hint>
      </>
    ),
    storage: () => (
      <>
        <Typography variant="subtitle2" gutterBottom>Кеш мініатюр</Typography>
        {cacheOffered ? (
          <>
            <Hint>
              {cache
                ? `Зараз ${(cache.bytes / 1024 ** 3).toFixed(2)} ГБ, файлів: ${cache.files.toLocaleString('uk-UA')}. `
                : ''}
              Коли місце закінчується, першими зникають мініатюри, які давно не показували; вони створюються наново.
            </Hint>
            <Box sx={{ mt: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
              <TextField size="small" type="number" label="Ліміт, ГБ" value={cacheGb}
                onChange={e => setCacheGb(e.target.value)} onBlur={saveCacheLimit}
                inputProps={{ min: 1, max: 1000 }} sx={{ width: 110 }} />
              <Button size="small" variant="outlined" onClick={clearCache}>Очистити</Button>
            </Box>
          </>
        ) : (
          <Hint>
            {FEATURE_UNSUPPORTED}
          </Hint>
        )}

        <Divider sx={{ my: 2 }} />

        <Typography variant="subtitle2" gutterBottom>Копія тегів</Typography>
        {backupOffered ? (
          <>
            <Hint>
              Усі файли тегів і база облич пакуються в архів у каталозі кешу API, останніх 14 копій лишається.
              Автоматично це відбувається з обраною частотою, а кнопкою копію можна зробити зараз.
            </Hint>
            <FormControl size="small" sx={{ mt: 2, minWidth: 200 }}>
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
          <Hint>
            {FEATURE_UNSUPPORTED}
          </Hint>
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
      </>
    ),
    server: () => (
      <>
        <Typography variant="subtitle2" gutterBottom>Адреса API</Typography>
        <Box sx={{ mt: 1 }}>
          <ServerConnect />
        </Box>
        <Hint>Адреса API на NAS. Шлях до фото має бути таким, яким його бачить сервер.</Hint>
      </>
    )
  }

  const categories = (
    <Box ref={list} component="nav" aria-label="Категорії налаштувань"
      sx={phone ? undefined : { width: 220, flexShrink: 0, overflowY: 'auto', p: 1 }}>
      {CATEGORIES.map(({ value, label, icon }) => {
        const chosen = value === category
        return (
          <Button key={value} data-category={value} className={chosen ? 'mt-row mt-on' : 'mt-row'} fullWidth size="small" variant="text"
            color="inherit" startIcon={icon} aria-current={chosen ? 'page' : undefined} onClick={() => setPicked(value)}
            sx={{
              justifyContent: 'flex-start', textAlign: 'left', textTransform: 'none', px: phone ? 2.5 : 1.5, py: phone ? 1.5 : 0.75,
              bgcolor: chosen ? 'action.selected' : undefined
            }}>
            {label}
            {phone && <ChevronRightIcon fontSize="small" sx={{ ml: 'auto', opacity: 0.5 }} />}
          </Button>
        )
      })}
    </Box>
  )

  return (
    <Dialog open={open} maxWidth="sm" fullWidth fullScreen={phone}
      // Escape, which a phone's back button comes as too, leaves the category before the settings.
      onClose={(_, reason) => { if (phone && category && reason === 'escapeKeyDown') backToList(); else onClose() }}
      PaperProps={{ sx: phone ? undefined : { maxWidth: 740 } }}>
      <DialogTitle sx={phone && category ? { display: 'flex', alignItems: 'center', gap: 1 } : undefined}>
        {phone && category && (
          <IconButton edge="start" size="small" color="inherit" aria-label="До категорій" onClick={backToList}><ArrowBackIcon /></IconButton>
        )}
        {(phone && CATEGORIES.find(item => item.value === category)?.label) || 'Налаштування'}
      </DialogTitle>
      {/* The same height for every category, so that the window does not jump between them. */}
      <Box sx={phone ? { flex: 1, minHeight: 0, display: 'flex' } : {
        height: 520, minHeight: 0, display: 'flex',
        // Windows 8 runs its dialogs across the whole screen and keeps what is in them to the middle.
        px: 'calc(var(--mt-side, 20px) - 20px)'
      }}>
        {!phone && categories}
        {!category ? <DialogContent sx={{ px: 0, py: 1 }}>{categories}</DialogContent> : (
          // Each category starts from its top.
          <DialogContent key={category} sx={{ '--mt-side': '20px', flex: 1, minWidth: 0, pt: 1.5 }}>
            {pages[category]()}
          </DialogContent>
        )}
      </Box>
      <DialogActions>
        <Button onClick={onClose}>Закрити</Button>
      </DialogActions>
    </Dialog>
  )
}
