import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

export type View = { k: number; x: number; y: number }
// Middle and size of what should fit on screen, in meters.
export type Frame = { x: number; z: number; w: number; h: number }

// Pan and zoom over a floor measured in meters. It fits again when the host
// changes size or `refit` changes.
export function useView(host: RefObject<HTMLDivElement | null>, frame: Frame, refit: unknown) {
  const [view, setView] = useState<View>({ k: 12, x: 300, y: 300 })
  const fit = useRef(12),
    target = useRef(frame)
  useEffect(() => {
    target.current = frame
  })
  const reset = useCallback(() => {
    const el = host.current
    // A hidden page has no size. It fits once it is shown.
    if (!el?.clientWidth || !el.clientHeight) return
    const { x, z, w, h } = target.current
    const k = Math.min(el.clientWidth / w, el.clientHeight / h)
    fit.current = k
    setView({ k, x: el.clientWidth / 2 - x * k, y: el.clientHeight / 2 - z * k })
  }, [host])
  useEffect(() => {
    reset()
    const watch = new ResizeObserver(reset)
    watch.observe(host.current!)
    return () => watch.disconnect()
  }, [host, reset, refit])
  const zoom = useCallback(
    (factor: number, x?: number, y?: number) =>
      setView((v) => {
        const el = host.current!
        const cx = x ?? el.clientWidth / 2,
          cy = y ?? el.clientHeight / 2
        const k = Math.max(fit.current * 0.6, Math.min(fit.current * 6, v.k * factor))
        return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k }
      }),
    [host],
  )
  useEffect(() => {
    const el = host.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoom(
        Math.exp(Math.max(-0.4, Math.min(0.4, -e.deltaY * 0.002))),
        e.clientX - r.left,
        e.clientY - r.top,
      )
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [host, zoom])
  const locate = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = host.current!.getBoundingClientRect()
    return [(e.clientX - r.left - view.x) / view.k, (e.clientY - r.top - view.y) / view.k]
  }
  return { view, setView, percent: (view.k / fit.current) * 100, zoom, reset, locate }
}
