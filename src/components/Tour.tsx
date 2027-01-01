import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Button, IconButton } from './UI'

export type TourPage =
  'home' | 'planner' | 'builder' | 'guide' | 'explorer' | 'goals' | 'inventory' | 'live'
type Stop = { page: TourPage; target: string; title: string; text: string }
const stops: Stop[] = [
  {
    page: 'home',
    target: '.home-head, .home-start',
    title: 'Start with your own world',
    text: 'Home opens your newest save. It shows how things run, what is worth improving, and where you have parts to spare.',
  },
  {
    page: 'planner',
    target: '.planner-sidebar .plan-inputs',
    title: 'Plan something new',
    text: 'Pick an item and how many you need each minute. Beltline works out every machine and belt.',
  },
  {
    page: 'planner',
    target: '.view-tabs',
    title: 'Look at it your way',
    text: 'See the factory in 3D, follow the flow of parts, or tick off a build list as you go.',
  },
  {
    page: 'builder',
    target: '.bp-start, .bp-tray',
    title: 'Fit the pieces together yourself',
    text: 'This is the blueprint builder. Place machines, connect belts and watch it run. Short lessons teach you how.',
  },
  {
    page: 'guide',
    target: '.design-tools [aria-pressed="true"]',
    title: 'Follow a guided build',
    text: 'The factory guide walks you through a whole build, one small block at a time.',
  },
  {
    page: 'explorer',
    target: '[data-page="explorer"]',
    title: 'Open your own world',
    text: 'Load a save to see your map, find idle machines and choose a site. Your save is never changed here.',
  },
  {
    page: 'goals',
    target: '[data-page="goals"]',
    title: 'Know what comes next',
    text: 'See what your next milestone still needs, and turn it into a plan.',
  },
  {
    page: 'inventory',
    target: '[data-page="inventory"]',
    title: 'Adjust what you carry',
    text: 'Change items or unlock milestones. The result is always a new save file.',
  },
  {
    page: 'live',
    target: '[data-page="live"]',
    title: 'Watch your game live',
    text: 'With the Ficsit Remote Monitoring mod you can see machines and power while you play.',
  },
]
type Box = { x: number; y: number; w: number; h: number }

export function Tour({
  go,
  onClose,
  onLesson,
}: {
  go: (page: TourPage) => void
  onClose: () => void
  onLesson: () => void
}) {
  const [at, move] = useState(0)
  const [box, frame] = useState<Box>()
  const stop = stops[at],
    last = at === stops.length - 1
  const card = useRef<HTMLDivElement>(null)
  const leave = useRef(onClose),
    show = useRef(go)
  useEffect(() => {
    leave.current = onClose
    show.current = go
  })
  useEffect(() => {
    show.current(stop.page)
    card.current?.focus()
    // Pages load on demand, so keep looking for the thing to point at.
    const find = () => {
      const r = document.querySelector(stop.target)?.getBoundingClientRect()
      frame((old) => {
        if (!r?.width) return undefined
        const next = { x: r.left - 6, y: r.top - 6, w: r.width + 12, h: r.height + 12 }
        return old && old.x === next.x && old.y === next.y && old.w === next.w && old.h === next.h
          ? old
          : next
      })
    }
    find()
    const timer = setInterval(find, 150)
    return () => clearInterval(timer)
  }, [stop])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') leave.current()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  const wide = window.innerWidth,
    tall = window.innerHeight
  const cw = Math.min(360, wide - 24),
    ch = 230
  let style = { left: (wide - cw) / 2, top: tall / 2 - ch / 2, width: cw }
  if (box) {
    const clampY = (y: number) => Math.max(12, Math.min(tall - ch - 12, y))
    const clampX = (x: number) => Math.max(12, Math.min(wide - cw - 12, x))
    if (box.x + box.w + cw + 24 < wide)
      style = { left: box.x + box.w + 14, top: clampY(box.y), width: cw }
    else if (box.y + box.h + ch + 20 < tall)
      style = { left: clampX(box.x + box.w / 2 - cw / 2), top: box.y + box.h + 12, width: cw }
    else if (box.y > ch + 20)
      style = { left: clampX(box.x + box.w / 2 - cw / 2), top: box.y - ch - 12, width: cw }
    else style = { left: clampX(wide - cw - 24), top: clampY(tall - ch - 90), width: cw }
  }
  return (
    <div className="tour">
      {box ? (
        <div
          className="tour-light"
          style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
          aria-hidden
        />
      ) : (
        <div className="tour-dim" aria-hidden />
      )}
      <div
        className="tour-card surface"
        role="dialog"
        aria-label="Guided tour"
        style={style}
        ref={card}
        tabIndex={-1}
      >
        <div className="between">
          <small>
            {at + 1} of {stops.length}
          </small>
          <IconButton label="End the tour" onClick={onClose}>
            <X />
          </IconButton>
        </div>
        <h2>{stop.title}</h2>
        <p aria-live="polite">{stop.text}</p>
        <div className="row">
          {at > 0 && <Button onClick={() => move(at - 1)}>Back</Button>}
          {last ? (
            <>
              <Button className="primary" onClick={onLesson}>
                Build something
              </Button>
              <Button onClick={onClose}>Done</Button>
            </>
          ) : (
            <Button className="primary" onClick={() => move(at + 1)}>
              Next
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
