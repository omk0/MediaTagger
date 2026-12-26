import { useState } from 'react'
import { GalleryOrder, GalleryOrders, parseOrders } from '../utils/mediaOrder'

const KEY = 'mediatagger.galleryOrder'

function read(): GalleryOrders {
  try { return parseOrders(localStorage.getItem(KEY)) } catch { return parseOrders(null) }
}

/**
 * How the gallery and an open folder are sorted and grouped. Kept in this browser, so the
 * next start arranges the photos the same way; each device keeps its own.
 */
export function useGalleryOrders(): [GalleryOrders, (of: keyof GalleryOrders, patch: Partial<GalleryOrder>) => void] {
  const [orders, setOrders] = useState(read)
  const change = (of: keyof GalleryOrders, patch: Partial<GalleryOrder>) => {
    const next = { ...orders, [of]: { ...orders[of], ...patch } }
    setOrders(next)
    try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* private mode: it lasts for this page */ }
  }
  return [orders, change]
}
