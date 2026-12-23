import { useEffect, useRef, useState } from 'react'
import { MediaFile, mediaApi } from '../api/client'

// Few enough that the files scrolled to next are not kept waiting behind them.
const BATCH = 200

// Kept for the page, not the component: a listing that is patched or filtered brings the
// same files back without the sizes found since. The modified time tells versions apart.
const found = new Map<string, number>()
// Asked once. What the server could not measure then, it will not measure a minute later.
const asked = new Set<string>()

const keyOf = (file: MediaFile) => `${file.filePath}|${file.modified}`

/** Width over height as the picture is shown, or null when nobody knows it (yet). */
export function pictureRatio(file: MediaFile): number | null {
  if (file.width && file.height) return file.width / file.height
  return found.get(keyOf(file)) ?? null
}

/**
 * Asks the server for the sizes of files listed without them: those near the window first,
 * the rest behind them. Returns a number that changes when the layout should be worked out
 * again. That is once for what is in view and once when all the rest is known, not after
 * every answer — each time, rows may break in other places.
 */
export function usePictureSizes(files: MediaFile[], enabled: boolean, nearby: () => MediaFile[]): number {
  const [version, setVersion] = useState(0)
  const near = useRef(nearby)
  near.current = nearby

  useEffect(() => {
    if (!enabled) return
    const wanted = (file: MediaFile) => pictureRatio(file) === null && !asked.has(keyOf(file))
    const queue = files.filter(wanted)
    if (queue.length === 0) return

    let stopped = false
    let next = 0
    const unshown = new Set<string>()
    const show = () => {
      if (unshown.size === 0) return
      unshown.clear()
      setVersion(v => v + 1)
    }

    const run = async () => {
      while (!stopped) {
        const inView = near.current()
        if (inView.some(file => unshown.has(keyOf(file)))) show()

        let batch = inView.filter(wanted).slice(0, BATCH)
        if (batch.length === 0) {
          while (next < queue.length && batch.length < BATCH) {
            const file = queue[next++]
            if (wanted(file)) batch.push(file)
          }
        }
        if (batch.length === 0) break

        const keys = new Map(batch.map(file => [file.filePath, keyOf(file)]))
        let sizes
        try { sizes = (await mediaApi.pictureSizes(batch.map(file => file.filePath))).data }
        // Unreachable, or too old for this: the tiles keep the usual shape.
        catch { break }
        keys.forEach(key => asked.add(key))
        for (const size of sizes) {
          const key = keys.get(size.filePath)
          if (!key || !(size.width > 0) || !(size.height > 0)) continue
          found.set(key, size.width / size.height)
          unshown.add(key)
        }
      }
      show()
    }
    void run()
    return () => { stopped = true }
  }, [files, enabled])

  return version
}
