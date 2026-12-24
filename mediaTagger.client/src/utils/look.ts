/** How the whole app is drawn: its own dark look, or the way iOS did it in three of its ages. */
export type Look = 'standard' | 'ios6' | 'ios7' | 'ios26'

export interface LookChoice {
  look: Look
  /** Only the iOS looks have both; the standard one is always dark. */
  dark: boolean
}

export const LOOKS: { value: Look; label: string; hint: string }[] = [
  { value: 'standard', label: 'Стандартний', hint: 'Темний, вкладки вгорі.' },
  { value: 'ios6', label: 'iOS 6', hint: 'Об\'ємні кнопки, градієнти. На комп\'ютері — як OS X 10.8.' },
  { value: 'ios7', label: 'iOS 7–18', hint: 'Пласкі прозорі панелі, тонкі лінії. На комп\'ютері — як macOS 11–15.' },
  { value: 'ios26', label: 'iOS 26+', hint: 'Рідке скло: панелі плавають над фото. На комп\'ютері — як macOS 26.' }
]

export const DEFAULT_LOOK: LookChoice = { look: 'standard', dark: false }

/** Reads the stored choice; anything unknown, as from a newer version, is the standard look. */
export function parseLook(raw: string | null): LookChoice {
  if (!raw) return DEFAULT_LOOK
  try {
    const stored = JSON.parse(raw) as Partial<LookChoice> | null
    if (!stored || !LOOKS.some(l => l.value === stored.look)) return DEFAULT_LOOK
    return { look: stored.look as Look, dark: stored.dark === true }
  } catch {
    return DEFAULT_LOOK
  }
}

/** What a phone's browser paints its own bar with, so it continues the one on the page. */
export function browserBarColor({ look, dark }: LookChoice): string {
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
export const MAC_GALLERY_SPACING: Record<Look, GallerySpacing> = {
  standard: { gap: 8, padding: 16, header: 48, end: 0 },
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
  ios26: { gap: 2, padding: 0, header: 40, end: 150 }
}
