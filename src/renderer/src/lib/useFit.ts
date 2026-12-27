import { useLayoutEffect, useRef } from 'react'

/**
 * Shrinks text that is too tall for its container (a long line, a big text size or a small window) by
 * setting --fit on the container, so lyrics are never cut off. Text that already fits is left alone.
 * With `width`, children that are too wide for one row are shrunk as well.
 */
export function useFit<T extends HTMLElement>(deps: unknown[], { width = false } = {}) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const inFlow = [...el.children].filter((c): c is HTMLElement => c instanceof HTMLElement && getComputedStyle(c).position !== 'absolute')

    const measure = () => {
      const cs = getComputedStyle(el)
      const room = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
      if (room <= 0) return
      const fits = () => {
        const heights = inFlow.map((c) => {
          const s = getComputedStyle(c)
          return c.offsetHeight + parseFloat(s.marginTop) + parseFloat(s.marginBottom)
        })
        // Grid containers stack their children on top of each other; the others are columns.
        const gaps = (parseFloat(cs.rowGap) || 0) * Math.max(0, heights.length - 1)
        const need = cs.display === 'grid' ? Math.max(0, ...heights) : heights.reduce((a, b) => a + b, gaps)
        return need <= room + 1 && !(width && inFlow.some((c) => c.scrollWidth > c.clientWidth + 1))
      }
      let fit = 1
      el.style.setProperty('--fit', '1')
      while (fit > 0.3 && !fits()) {
        fit *= 0.93
        el.style.setProperty('--fit', fit.toFixed(3))
      }
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    inFlow.forEach((c) => ro.observe(c))
    return () => ro.disconnect()
  }, deps)
  return ref
}
