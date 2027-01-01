import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ZoomButtons } from './UI'

export type Pan = { scale: number; x: number; y: number }
export function PanZoom({
  width,
  height,
  children,
  label,
  fitKey = '',
  insetSelector,
  onPan,
  overlay,
  bottomMargin = 0,
  maxScale = 5,
  minInitial = 0.1,
  minRatio = 0.12,
  limits,
}: {
  // Edges of the picture. The view never shows what lies beyond them.
  limits?: { left: number; top: number; right: number; bottom: number }
  width: number
  height: number
  children?: ReactNode
  overlay?: (view: Pan) => ReactNode
  label: string
  fitKey?: string | number
  insetSelector?: string
  onPan?: (view: Pan) => void
  maxScale?: number
  minInitial?: number
  minRatio?: number
  bottomMargin?: number
}) {
  const host = useRef<HTMLDivElement>(null)
  const edges = limits && [limits.left, limits.top, limits.right, limits.bottom].join()
  const [pan, setPan] = useState<Pan>({ x: 0, y: 0, scale: 1 })
  const fit = useRef(1),
    zoomAt = useRef<(factor: number, x?: number, y?: number) => void>(() => {})
  const reset = useRef(() => {})
  useEffect(() => {
    onPan?.(pan)
  }, [pan, onPan])
  useEffect(() => {
    const el = host.current!
    const touches = new Map<number, [number, number]>()
    let changed = false
    const edge = edges ? edges.split(',').map(Number) : undefined
    const least = () =>
      edge ? Math.max(el.clientWidth / (edge[2] - edge[0]), el.clientHeight / (edge[3] - edge[1])) : 0
    const inside = (p: Pan): Pan =>
      edge
        ? {
            scale: p.scale,
            x: Math.min(-edge[0] * p.scale, Math.max(el.clientWidth - edge[2] * p.scale, p.x)),
            y: Math.min(-edge[1] * p.scale, Math.max(el.clientHeight - edge[3] * p.scale, p.y)),
          }
        : p
    const put = (change: (p: Pan) => Pan) => setPan((p) => inside(change(p)))
    reset.current = () => {
      const w = el.clientWidth,
        h = el.clientHeight - Math.min(bottomMargin, el.clientHeight * 0.08)
      const panel = insetSelector ? el.parentElement?.querySelector(insetSelector) : undefined
      const room = panel ? panel.getBoundingClientRect().right - el.getBoundingClientRect().left + 12 : 0
      const margin = room > 0 && room < w * 0.45 ? room : 0
      const scale = Math.max(
        least(),
        minInitial,
        Math.min(1.35, (w - margin - 24) / width, (h - 40) / height),
      )
      fit.current = scale
      put(() => ({ x: (w + margin - width * scale) / 2, y: (h - height * scale) / 2, scale }))
    }
    reset.current()
    const within = (scale: number) =>
      Math.max(least(), fit.current * minRatio, Math.min(maxScale, scale))
    const zoom = (to: (now: number) => number, x: number, y: number) =>
      put((p) => {
        const scale = within(to(p.scale))
        return { x: x - ((x - p.x) * scale) / p.scale, y: y - ((y - p.y) * scale) / p.scale, scale }
      })
    zoomAt.current = (factor, x = el.clientWidth / 2, y = el.clientHeight / 2) =>
      zoom((now) => now * factor, x, y)
    // The wheel sets a target. Each frame glides part of the way, however many notches arrive.
    const still = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0,
      before = 0,
      rest = 0,
      spot: [number, number] = [0, 0]
    const glide = (time: number) => {
      const share = still.matches ? 1 : 1 - Math.exp(-Math.min(50, time - before || 16) / 55)
      before = time
      const step = Math.abs(rest) < 0.004 ? rest : rest * share
      rest -= step
      zoom((now) => now * Math.exp(step), ...spot)
      frame = rest ? requestAnimationFrame(glide) : 0
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      // Some browsers count in lines instead of pixels.
      const turn = e.deltaY * (e.deltaMode === 1 ? 33 : 1)
      const more = Math.max(-0.36, Math.min(0.36, -turn * 0.002))
      // Turning back takes effect at once.
      rest = Math.max(-1.2, Math.min(1.2, (rest * more < 0 ? 0 : rest) + more))
      spot = [e.clientX - rect.left, e.clientY - rect.top]
      if (!frame) {
        before = performance.now()
        frame = requestAnimationFrame(glide)
      }
    }
    function down(e: PointerEvent) {
      if (e.button !== 0) return
      touches.set(e.pointerId, [e.clientX, e.clientY])
      if (touches.size === 1) changed = false
    }
    const distance = () => {
      const [a, b] = [...touches.values()]
      return Math.hypot(b[0] - a[0], b[1] - a[1])
    }
    function move(e: PointerEvent) {
      const last = touches.get(e.pointerId)
      if (!last) return
      const x = e.clientX - last[0],
        y = e.clientY - last[1]
      if (!changed && Math.hypot(x, y) < 4) return
      el.setPointerCapture(e.pointerId)
      changed = true
      const dist = touches.size === 2 ? distance() : 0
      touches.set(e.pointerId, [e.clientX, e.clientY])
      if (dist > 0) {
        const [a, b] = [...touches.values()],
          rect = el.getBoundingClientRect()
        zoomAt.current(distance() / dist, (a[0] + b[0]) / 2 - rect.left, (a[1] + b[1]) / 2 - rect.top)
      } else put((p) => ({ ...p, x: p.x + x, y: p.y + y }))
    }
    function up(e: PointerEvent) {
      touches.delete(e.pointerId)
    }
    function click(e: MouseEvent) {
      if (changed && e.detail > 0) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Home') reset.current()
      else if (e.key === '+' || e.key === '=') zoomAt.current(1.2)
      else if (e.key === '-') zoomAt.current(1 / 1.2)
      else if (e.key.startsWith('Arrow'))
        put((p) => ({
          ...p,
          x: p.x + (e.key === 'ArrowLeft' ? 50 : e.key === 'ArrowRight' ? -50 : 0),
          y: p.y + (e.key === 'ArrowUp' ? 50 : e.key === 'ArrowDown' ? -50 : 0),
        }))
      else return
      e.preventDefault()
    }
    const obs = new ResizeObserver(() => reset.current())
    obs.observe(el)
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    el.addEventListener('click', click, true)
    el.addEventListener('keydown', key)
    return () => {
      cancelAnimationFrame(frame)
      obs.disconnect()
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      el.removeEventListener('click', click, true)
      el.removeEventListener('keydown', key)
    }
  }, [height, width, fitKey, insetSelector, maxScale, minInitial, minRatio, bottomMargin, edges])
  return (
    <>
      <div className="pan-zoom" aria-label={label} tabIndex={0} ref={host}>
        <div
          className="pan-content"
          style={{ width, height, transform: `translate(${pan.x}px,${pan.y}px) scale(${pan.scale})` }}
        >
          {children}
        </div>
        {overlay?.(pan)}
      </div>
      <div className="viewer-toolbar surface compact">
        <ZoomButtons
          value={(pan.scale * 100) / fit.current}
          zoom={(n) => zoomAt.current(n)}
          reset={() => reset.current()}
        />
      </div>
    </>
  )
}
