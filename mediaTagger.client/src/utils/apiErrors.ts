import axios from 'axios'

interface ApiErrorBody { code?: string; message?: string; path?: string }

/** The error code the API sent along with a refusal, if there was one. */
export function apiErrorCode(error: unknown): string | undefined {
  if (!axios.isAxiosError(error)) return undefined
  const data = error.response?.data as ApiErrorBody | undefined
  return typeof data === 'object' && data ? data.code : undefined
}

/**
 * Says why a request failed in words the user can act on, for the failures that have
 * a known cause. Anything else gets <paramref name="fallback"/>.
 */
export function describeApiError(error: unknown, fallback: string): string {
  if (!axios.isAxiosError(error)) return fallback
  const data = error.response?.data as ApiErrorBody | undefined
  switch (apiErrorCode(error)) {
    case 'tags_unreadable':
      return 'Файл тегів у цій папці пошкоджений, тож правки не збережено. Поруч лежить копія _tags.json.bak.'
    case 'cross_volume':
      return 'Папку не можна перемістити на інший диск за один крок. Скопіюйте її туди вручну.'
    case 'duplicates_changed':
      return `Після пошуку файли змінилися${data?.path ? ` (${data.path.split(/[\\/]/).pop()})` : ''}, тож нічого не видалено. Запустіть пошук дублікатів ще раз.`
    case 'outside_library':
      return 'Ця папка не входить до бібліотеки. Спершу додайте її.'
    case 'secret':
      return 'Папка вже секретна, тож додати сюди файл не можна: він лежав би в ній відкрито.'
    case 'nested':
      return 'Цю папку не сховати: вона лежить у секретній, містить секретну або в ній налаштування застосунку.'
    case 'not_sealed':
      return 'Переміщено, але зашифрувати не вдалося: файл зайнятий. Поки що він лежить у секретній папці відкрито. Закрийте програму, яка його тримає, і відкрийте цю папку.'
    case 'io':
      return data?.message ? `${fallback}: ${data.message}` : fallback
    default:
      return fallback
  }
}
