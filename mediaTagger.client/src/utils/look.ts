export type AppleLook = 'ios6' | 'ios7' | 'ios26'
export type WindowsLook = 'win98' | 'winxp' | 'winvista' | 'win8' | 'win10' | 'win11'

/** How the whole app is drawn: its own dark look, or the way iOS or Windows did it in one of its ages. */
export type Look = 'standard' | AppleLook | WindowsLook

export const isApple = (look: Look): look is AppleLook => look.startsWith('ios')
export const isWindows = (look: Look): look is WindowsLook => look.startsWith('win')

/**
 * Whether the views are listed in the sidebar in this look of Windows: the task pane of XP, the
 * navigation pane of Vista and the one of 10 and 11. Windows 98 has them on its toolbar and
 * Windows 8 as headings in a row, both along the top.
 */
export const hasViewList = (look: Look) => isWindows(look) && look !== 'win98' && look !== 'win8'

/** The system icons of Windows 10 and 11 are drawn in thin lines. */
export const hasOutlineIcons = (look: Look) => look === 'win10' || look === 'win11'

/** Until Windows 8 every window had its name in a bar of its own colour. */
export const hasCaption = (look: Look) => look === 'win98' || look === 'winxp' || look === 'winvista'

/** Laid out for a touch screen or for a computer; `auto` goes by the screen and the pointer. */
export type Layout = 'auto' | 'mobile' | 'desktop'

export interface LookChoice {
  look: Look
  /** Every look but the standard one has both; that one is always dark. */
  dark: boolean
  /** Dark whenever the system is, whatever `dark` says. */
  system: boolean
  layout: Layout
}

/** In the order they are offered; a family has a heading of its own. */
export const LOOKS: { value: Look; label: string; hint: string; family?: 'Apple' | 'Windows' }[] = [
  { value: 'standard', label: 'Стандартний', hint: 'Темний, вкладки вгорі.' },
  { value: 'ios6', family: 'Apple', label: 'iOS 6', hint: 'Об\'ємні кнопки, градієнти. На комп\'ютері — як OS X 10.8.' },
  { value: 'ios7', family: 'Apple', label: 'iOS 7–18', hint: 'Пласкі прозорі панелі, тонкі лінії. На комп\'ютері — як macOS 11–15.' },
  { value: 'ios26', family: 'Apple', label: 'iOS 26+', hint: 'Рідке скло: панелі плавають над фото. На комп\'ютері — як macOS 26.' },
  { value: 'win98', family: 'Windows', label: 'Windows 98', hint: 'Сірі опуклі кнопки, вкладки на панелі інструментів.' },
  { value: 'winxp', family: 'Windows', label: 'Windows XP', hint: 'Синя тема Luna, вкладки в області завдань.' },
  { value: 'winvista', family: 'Windows', label: 'Windows Vista', hint: 'Скло Aero, бірюзова панель команд.' },
  { value: 'win8', family: 'Windows', label: 'Windows 8', hint: 'Великі тонкі заголовки, пласкі прямокутники, багато простору.' },
  { value: 'win10', family: 'Windows', label: 'Windows 10', hint: 'Прямі кути, вкладки в області навігації, синій акцент.' },
  { value: 'win11', family: 'Windows', label: 'Windows 11', hint: 'Заокруглені картки на м\'якому тлі Mica.' }
]

export const LAYOUTS: { value: Layout; label: string; hint: string }[] = [
  { value: 'auto', label: 'Авто', hint: 'За розміром екрана й тим, чи є миша.' },
  { value: 'mobile', label: 'Мобільний', hint: 'Папки в меню, теги поверх фото — як на телефоні чи планшеті.' },
  { value: 'desktop', label: 'Десктопний', hint: 'Як на комп\'ютері. На телефоні все стане дрібнішим.' }
]

export const DEFAULT_LOOK: LookChoice = { look: 'standard', dark: false, system: true, layout: 'auto' }

/** Reads the stored choice; anything unknown, as from a newer version, is the standard look. */
export function parseLook(raw: string | null): LookChoice {
  if (!raw) return DEFAULT_LOOK
  try {
    const stored = JSON.parse(raw) as Partial<Record<keyof LookChoice, unknown>> | null
    // Vista took the place of Windows 7, so who had chosen that gets the one closest to it.
    const look = stored?.look === 'win7' ? 'winvista' : stored?.look
    if (!stored || !LOOKS.some(l => l.value === look)) return DEFAULT_LOOK
    return {
      look: look as Look,
      dark: stored.dark === true,
      system: stored.system !== false,
      layout: LAYOUTS.find(l => l.value === stored.layout)?.value ?? 'auto'
    }
  } catch {
    return DEFAULT_LOOK
  }
}

/** The choice as it is shown: `dark` is what the page is right now. */
export function shownLook(choice: LookChoice, systemDark: boolean): LookChoice {
  return choice.system ? { ...choice, dark: systemDark } : choice
}

/** Wide enough for the folders, the photos and the tags side by side. */
const DESKTOP_WIDTH = 1024

/**
 * How wide a phone or a tablet takes the page to be. The desktop layout has no room at their own
 * width, so they show a wider page made smaller, as their browsers do for a desktop site.
 * `screenWidth` is that of the screen held upright. A computer pays no attention to any of this.
 */
export function viewportFor(layout: Layout, screenWidth: number): string {
  // With no scale given, the browser picks the one at which the whole width fits, and again when the screen turns.
  return layout === 'desktop' && screenWidth < DESKTOP_WIDTH ? `width=${DESKTOP_WIDTH}` : 'width=device-width, initial-scale=1'
}

/** The top of the window, light and dark. */
const WINDOWS_BAR: Record<WindowsLook, [string, string]> = {
  win98: ['#000080', '#10204f'],
  winxp: ['#0058e6', '#2b2b2b'],
  winvista: ['#7db4e6', '#1b2128'],
  win8: ['#ffffff', '#1d1d1d'],
  win10: ['#ffffff', '#000000'],
  win11: ['#f3f3f3', '#202020']
}

/** What a phone's browser paints its own bar with, so it continues the one on the page. */
export function browserBarColor({ look, dark }: Pick<LookChoice, 'look' | 'dark'>): string {
  if (isWindows(look)) return WINDOWS_BAR[look][dark ? 1 : 0]
  if (look === 'standard') return '#1a1a1a'
  if (look === 'ios6') return dark ? '#111111' : '#6d84a2'
  if (look === 'ios26') return dark ? '#000000' : '#ffffff'
  return dark ? '#161618' : '#f8f8f8'
}

export interface GallerySpacing {
  /** Between tiles, both ways. */
  gap: number
  /** Around the whole grid. */
  padding: number
  /** Height of a group's heading. */
  header: number
  /** Left free under the last row, for what floats over it. */
  end: number
}

/** On a Mac the photos lie a little apart, and iPhoto had them well apart. Nothing floats over their end. */
export const MAC_GALLERY_SPACING: Record<AppleLook, GallerySpacing> = {
  ios6: { gap: 14, padding: 16, header: 34, end: 0 },
  ios7: { gap: 4, padding: 8, header: 40, end: 0 },
  ios26: { gap: 4, padding: 10, header: 40, end: 0 }
}

/** The photo apps of iOS keep the pictures close together, and from version 7 edge to edge. */
export const GALLERY_SPACING: Record<Look, GallerySpacing> = {
  standard: { gap: 8, padding: 16, header: 48, end: 0 },
  ios6: { gap: 4, padding: 4, header: 30, end: 0 },
  ios7: { gap: 2, padding: 0, header: 36, end: 0 },
  // Search above the tabs, as on a phone.
  ios26: { gap: 2, padding: 0, header: 40, end: 150 },
  win98: { gap: 10, padding: 10, header: 32, end: 0 },
  winxp: { gap: 12, padding: 14, header: 38, end: 0 },
  winvista: { gap: 12, padding: 14, header: 38, end: 0 },
  // The grid of Windows 8: units of 20 px, hard-edged items 10 apart, groups well apart.
  win8: { gap: 10, padding: 20, header: 60, end: 20 },
  win10: { gap: 4, padding: 24, header: 48, end: 0 },
  win11: { gap: 4, padding: 24, header: 48, end: 0 }
}

/** `mac` as useMacLayout() has it. */
export function gallerySpacing(look: Look, mac: boolean): GallerySpacing {
  return mac && isApple(look) ? MAC_GALLERY_SPACING[look] : GALLERY_SPACING[look]
}
