import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useLook } from '../hooks/useLook'
import { BEND, lensMap } from '../utils/glass'

// Only Chromium, Electron included, runs an SVG filter over what is behind an element. Safari
// takes the rule and then draws no glass at all, so it is asked by name. Chrome on an iPhone
// is Safari inside, and calls itself CriOS.
const BENDS_LIGHT = /\bChrome\//.test(navigator.userAgent) && CSS.supports('backdrop-filter', 'url(#a) blur(1px)')

/**
 * The glass of iOS 26, laid under the content of the element it is put in. The element has to
 * be positioned and have a stacking order of its own. In any other look there is nothing.
 */
export function GlassLens() {
  return useLook().look === 'ios26' ? <Lens /> : null
}

interface Shape { width: number; height: number; map: string }

function Lens() {
  const id = `mt-lens-${useId().replace(/\W/g, '')}`
  const ref = useRef<HTMLSpanElement | null>(null)
  const [shape, setShape] = useState<Shape | null>(null)

  useLayoutEffect(() => {
    const element = ref.current
    if (!BENDS_LIGHT || !element) return
    const measure = () => {
      const width = Math.round(element.offsetWidth)
      const height = Math.round(element.offsetHeight)
      // Hidden with its tab; it is measured again when that is back.
      if (!width || !height) return
      setShape(prev => (prev?.width === width && prev.height === height ? prev
        : { width, height, map: draw(width, height, parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0) }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <>
      {shape && (
        <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
          <filter id={id} x="0" y="0" width={shape.width} height={shape.height}
            filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feImage href={shape.map} x="0" y="0" width={shape.width} height={shape.height} preserveAspectRatio="none" result="map" />
            <feDisplacementMap in="SourceGraphic" in2="map" scale={2 * BEND} xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </svg>
      )}
      <span ref={ref} className="mt-lens" aria-hidden
        style={shape ? { backdropFilter: `blur(3px) url(#${id}) saturate(1.7)` } : undefined} />
    </>
  )
}

function draw(width: number, height: number, radius: number): string {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return ''
  const image = context.createImageData(width, height)
  image.data.set(lensMap(width, height, radius))
  context.putImageData(image, 0, 0)
  return canvas.toDataURL()
}
