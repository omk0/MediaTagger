import { useCallback, useState } from 'react'

/**
 * A yes/no the user chose, kept in this browser so the next visit starts the same way.
 * Each device keeps its own: a phone and a desktop window rarely want the same layout.
 */
export function useStoredFlag(key: string, initial: boolean): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState(() => {
    try {
      const stored = localStorage.getItem(key)
      return stored === null ? initial : stored === '1'
    } catch {
      return initial
    }
  })
  const update = useCallback((next: boolean) => {
    setValue(next)
    try { localStorage.setItem(key, next ? '1' : '0') } catch { /* private mode: it lasts for this page */ }
  }, [key])
  return [value, update]
}
