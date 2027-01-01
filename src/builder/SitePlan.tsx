import { memo, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { fmt, nameOf } from '../core/catalog'
import { Picture } from '../components/Picture'
import { ZoomButtons } from '../components/UI'
import { BeltLine, curve, PartShape, tone } from './Floor'
import {
  flowIn,
  keyOf,
  overlaps,
  REACH,
  sameEnd,
  TILE,
  type Factory,
  type Gate,
  type Placed,
} from './join'
import type { Flow } from './simulate'
import { useView, type Frame } from './useView'
import { isEdge, span, steps } from './workshop'

const MARGIN = 12
export function frameOf(placed: Placed[]): Frame {
  if (!placed.length) return { x: 0, z: 0, w: 120, h: 90 }
  const x0 = Math.min(...placed.map((k) => k.cx - k.size / 2)),
    x1 = Math.max(...placed.map((k) => k.cx + k.size / 2)),
    z0 = Math.min(...placed.map((k) => k.cz - k.size / 2)),
    z1 = Math.max(...placed.map((k) => k.cz + k.size / 2))
  return {
    x: (x0 + x1) / 2,
    z: (z0 + z1) / 2,
    w: x1 - x0 + 2 * MARGIN,
    h: z1 - z0 + 2 * MARGIN,
  }
}
// The inside of a block. It only changes with its design or its flow.
const Inside = memo(function Inside({ k, flow, floor }: { k: Placed; flow: Flow; floor: number }) {
  const b = k.board
  return (
    <>
      {b.belts
        .filter((l) => l.path && b.parts.find((p) => p.id === l.from.part)?.floor === floor)
        .map((l) => {
          const d = curve(l.path!),
            rate = flow.rate[l.id] ?? 0
          return (
            <g key={l.id} className={'bp-belt' + (rate > 0 ? '' : ' idle')}>
              <path className="edge" d={d} />
              <path className="bed" d={d} />
              {rate > 0 && (
                <path
                  className="items"
                  d={d}
                  stroke={tone(Object.keys(flow.mix[l.id] ?? {})[0])}
                  style={{ animationDuration: Math.max(0.35, 60 / rate) + 's' }}
                />
              )}
            </g>
          )
        })}
      {b.parts
        .filter((p) => !isEdge(p.type) && span(p)[0] <= floor && span(p)[1] >= floor)
        .map((p) => (
          <PartShape key={p.id} part={p} flow={flow} board={b} state="" />
        ))}
    </>
  )
})
type Drag =
  | { kind: 'block'; id: string; dx: number; dz: number; x: number; z: number; moved: boolean }
  | { kind: 'wire'; from: Gate; x: number; z: number; moved: boolean }

export function SitePlan({
  factory: f,
  floor,
  selected,
  select,
  move,
  connect,
  say,
}: {
  factory: Factory
  floor: number
  selected: string
  select: (id: string) => void
  move: (id: string, x: number, z: number) => void
  connect: (from: Gate, to: Gate) => void
  say: (text: string) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const { view, setView, percent, zoom, reset, locate } = useView(
    host,
    frameOf(f.placed),
    f.placed.length,
  )
  const [drag, setDrag] = useState<Drag>(),
    [armed, arm] = useState<Gate>(),
    [hover, setHover] = useState<[number, number]>()
  const grabbed = useRef<Drag>(undefined),
    touches = useRef(new Map<number, [number, number]>()),
    panned = useRef(false)
  const flows = useMemo(() => new Map(f.placed.map((k) => [k.id, flowIn(f.flow, k.id)])), [f])
  const begin = (d?: Drag) => {
    grabbed.current = d
    setDrag(d)
  }
  const held = drag?.kind === 'block' && drag.moved ? drag : undefined
  const spot = (d: { x: number; z: number }) => {
    const fix = (v: number) => Math.max(-REACH, Math.min(REACH, Math.round(v / TILE)))
    return [fix(d.x), fix(d.z)] as const
  }
  const shown = held
    ? f.placed.map((k) => {
        if (k.id !== held.id) return k
        const [x, z] = spot(held)
        return { ...k, x, z, cx: x * TILE + k.size / 2, cz: z * TILE + k.size / 2 }
      })
    : f.placed
  const gateAt = (g: Gate): Gate => {
    if (held?.id !== g.end.block) return g
    const was = f.placed.find((k) => k.id === held.id)!,
      now = shown.find((k) => k.id === held.id)!
    return { ...g, x: g.x + now.cx - was.cx, z: g.z + now.cz - was.cz }
  }
  const gates = f.gates.map(gateAt)
  const clash = (k: Placed) => shown.some((o) => o.id !== k.id && overlaps(k, o))
  const wiring = drag?.kind === 'wire' ? drag.from : armed
  const accepts = (g: Gate) => !!wiring && g.out !== wiring.out && g.end.block !== wiring.end.block
  const big = Math.max(1, 9 / view.k)
  const nearest = (x: number, z: number) => {
    let best: Gate | undefined,
      near = Math.max(2.5, 26 / view.k)
    for (const g of gates) {
      if (g.floor !== floor || !accepts(g)) continue
      const d = Math.hypot(g.x - x, g.z - z)
      if (d < near) [best, near] = [g, d]
    }
    return best
  }
  const join = (a: Gate, b: Gate) => {
    if (a.out) connect(a, b)
    else connect(b, a)
    arm(undefined)
  }
  function down(e: PointerEvent) {
    if (e.button) return
    touches.current.set(e.pointerId, [e.clientX, e.clientY])
    panned.current = false
  }
  function moved(e: PointerEvent) {
    const [x, z] = locate(e)
    if (armed) setHover([x, z])
    const last = touches.current.get(e.pointerId)
    if (!last) return
    const dx = e.clientX - last[0],
      dy = e.clientY - last[1],
      d = grabbed.current
    if (!panned.current && !d?.moved && Math.hypot(dx, dy) < 4) return
    host.current!.setPointerCapture(e.pointerId)
    if (d && touches.current.size === 1) {
      begin(
        d.kind === 'block'
          ? { ...d, x: x - d.dx, z: z - d.dz, moved: true }
          : { ...d, x, z, moved: true },
      )
      return
    }
    begin(undefined)
    panned.current = true
    const gap = () => {
      const [a, b] = [...touches.current.values()]
      return Math.hypot(a[0] - b[0], a[1] - b[1])
    }
    const before = touches.current.size === 2 ? gap() : 0
    touches.current.set(e.pointerId, [e.clientX, e.clientY])
    if (before) {
      const [a, b] = [...touches.current.values()],
        r = host.current!.getBoundingClientRect()
      zoom(gap() / before, (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top)
    } else setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
  }
  function up(e: PointerEvent) {
    touches.current.delete(e.pointerId)
    const d = grabbed.current
    begin(undefined)
    if (e.type === 'pointercancel') return
    if (d?.kind === 'block') {
      if (!d.moved) return
      const k = shown.find((v) => v.id === d.id)!
      if (clash(k)) say('That spot is taken. It went back to where it was.')
      else move(d.id, k.x, k.z)
      return
    }
    if (d?.kind === 'wire') {
      if (!d.moved) {
        // Two clicks work as well as a drag, also across floors.
        if (armed && accepts(d.from)) join(armed, d.from)
        else arm(armed && sameEnd(armed.end, d.from.end) ? undefined : d.from)
        return
      }
      const to = nearest(d.x, d.z)
      if (to) join(d.from, to)
      else
        say(`Drop the belt on ${d.from.out ? 'a blue input' : 'an orange output'} of another blueprint.`)
      return
    }
    if (panned.current || (e.target as Element).closest('.bp-belt')) return
    select('')
    arm(undefined)
  }
  function keys(e: KeyboardEvent) {
    if (e.key === 'Escape') arm(undefined)
    else if (e.key === '+' || e.key === '=') zoom(1.2)
    else if (e.key === '-') zoom(1 / 1.2)
    else if (e.key === 'Home') reset()
  }
  const end = drag?.kind === 'wire' && drag.moved ? nearest(drag.x, drag.z) : undefined
  const tip = end
    ? [end.x, end.z]
    : drag?.kind === 'wire' && drag.moved
      ? [drag.x, drag.z]
      : armed && armed.floor === floor
        ? hover
        : undefined
  const loose = held
    ? f.links.filter((l) => l.from.block === held.id || l.to.block === held.id)
    : f.links.filter((l) => !f.lanes[l.id])
  const find = (e: Gate['end']) => gates.find((g) => sameEnd(g.end, e))!
  return (
    <>
      <div
        className={'bp-floor site' + (drag?.moved ? ' dragging' : '') + (view.k < 7 ? ' far' : '')}
        ref={host}
        role="group"
        tabIndex={0}
        aria-label="Factory plan"
        onPointerDown={down}
        onPointerMove={moved}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={keys}
      >
        <svg width="100%" height="100%">
          <defs>
            <pattern
              id="site-tile"
              width={TILE * view.k}
              height={TILE * view.k}
              patternUnits="userSpaceOnUse"
              x={view.x}
              y={view.y}
            >
              <path d={`M${TILE * view.k} 0H0V${TILE * view.k}`} className="site-line" />
            </pattern>
            <pattern id="site-slab" width={TILE} height={TILE} patternUnits="userSpaceOnUse">
              <path d={`M${TILE} 0H0V${TILE}`} className="bp-bold" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#site-tile)" />
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {shown.map((k) => {
              const r = k.size / 2
              return (
                <g
                  key={k.id}
                  role="button"
                  tabIndex={0}
                  aria-label={k.name}
                  aria-pressed={selected === k.id}
                  data-block={k.id}
                  className={
                    'site-block' +
                    (selected === k.id ? ' selected' : '') +
                    (clash(k) ? ' blocked' : '') +
                    (k.board.floors < floor ? ' low' : '')
                  }
                  onPointerDown={(e) => {
                    if (e.button) return
                    const [x, z] = locate(e)
                    const left = k.x * TILE,
                      top = k.z * TILE
                    begin({
                      kind: 'block',
                      id: k.id,
                      dx: x - left,
                      dz: z - top,
                      x: left,
                      z: top,
                      moved: false,
                    })
                    select(k.id)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      select(k.id)
                    }
                  }}
                >
                  <rect
                    className="base"
                    x={k.cx - r}
                    y={k.cz - r}
                    width={k.size}
                    height={k.size}
                    rx={0.5}
                  />
                  <rect
                    className="grid"
                    x={k.cx - r}
                    y={k.cz - r}
                    width={k.size}
                    height={k.size}
                    fill="url(#site-slab)"
                    rx={0.5}
                  />
                  <g transform={`translate(${k.cx} ${k.cz})`}>
                    <Inside
                      k={f.placed.find((v) => v.id === k.id)!}
                      flow={flows.get(k.id)!}
                      floor={floor}
                    />
                  </g>
                </g>
              )
            })}
            {f.links
              .filter((l) => f.lanes[l.id] && !loose.includes(l) && find(l.from).floor === floor)
              .map((l) => (
                <BeltLine
                  key={l.id}
                  belt={{
                    ...l,
                    from: { part: '', port: 0 },
                    to: { part: '', port: 0 },
                    path: f.lanes[l.id].path,
                  }}
                  flow={f.flow}
                  selected={selected === l.id}
                  onSelect={() => select(l.id)}
                />
              ))}
            {loose.map((l) => {
              const a = find(l.from),
                b = find(l.to)
              return (
                <path
                  key={l.id}
                  className={held ? 'bp-wire' : 'bp-broken'}
                  d={`M${a.x} ${a.z}L${b.x} ${b.z}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    select(l.id)
                  }}
                />
              )
            })}
            {gates
              .filter((g) => g.floor === floor)
              .map((g) => {
                const used = f.links.some((l) => sameEnd(g.out ? l.from : l.to, g.end))
                const [dx, dz] = steps[(g.turn + (g.out ? 0 : 2)) % 4]
                const far = 2.1 * big
                return (
                  <g
                    key={keyOf(g.end)}
                    className={
                      'bp-port ' +
                      (g.out ? 'out' : 'in') +
                      (used ? ' used' : '') +
                      (wiring
                        ? accepts(g)
                          ? ' ready'
                          : sameEnd(wiring.end, g.end)
                            ? ' held'
                            : ' dim'
                        : '')
                    }
                    data-gate={keyOf(g.end)}
                    transform={`translate(${g.x} ${g.z})`}
                    onPointerDown={(e) => {
                      if (e.button) return
                      begin({ kind: 'wire', from: g, x: g.x, z: g.z, moved: false })
                    }}
                  >
                    <title>
                      {(g.out ? 'Output: ' : 'Input: ') + (g.item ? nameOf(g.item) : 'nothing yet')}
                    </title>
                    <circle className="hit" r={1.6 * big} />
                    <circle className="dot" r={0.8 * big} />
                    {!used && g.item && (
                      <g
                        className="site-tag"
                        transform={`translate(${dx * far} ${dz * far}) scale(${big})`}
                      >
                        <foreignObject
                          className="bp-icon"
                          x={dx > 0 ? -0.6 : dx < 0 ? -1.6 : -1.1}
                          y={-1.1}
                          width={2.2}
                          height={2.2}
                        >
                          <Picture id={g.item} />
                        </foreignObject>
                        <text
                          x={dx > 0 ? 1.9 : dx < 0 ? -1.9 : 1.4}
                          y={0.4}
                          textAnchor={dx < 0 ? 'end' : 'start'}
                        >
                          {fmt(g.rate, 1)}
                        </text>
                      </g>
                    )}
                  </g>
                )
              })}
            {shown.map((k) => (
              <text
                key={k.id}
                className="site-name"
                x={k.cx - k.size / 2}
                y={k.cz - k.size / 2 - 0.7 * big}
                style={{ fontSize: 1.55 * big }}
              >
                {k.name}
              </text>
            ))}
            {wiring && tip && (
              <path
                className={'bp-wire' + (end ? ' lands' : '')}
                d={`M${wiring.x} ${wiring.z}L${tip[0]} ${tip[1]}`}
              />
            )}
          </g>
        </svg>
        {armed && (
          <div className="bp-hint surface" role="status">
            Now click {armed.out ? 'a blue input' : 'an orange output'} of another blueprint
          </div>
        )}
      </div>
      <div className="bp-zoom surface">
        <ZoomButtons value={percent} zoom={zoom} reset={reset} />
      </div>
    </>
  )
}
