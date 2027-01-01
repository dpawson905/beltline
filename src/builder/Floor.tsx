import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { fmt, items, nameOf } from '../core/catalog'
import { Picture } from '../components/Picture'
import { ZoomButtons } from '../components/UI'
import { wirePoles } from './power'
import { reroute } from './route'
import type { Flow } from './simulate'
import {
  beltAt,
  blockedBy,
  boxOf,
  findPart,
  findPort,
  INPUT,
  isEdge,
  isMachine,
  labelOf,
  LIFT,
  MERGER,
  OUTPUT,
  portsOf,
  primaryOf,
  same,
  settle,
  sizeOf,
  span,
  SPLITTER,
  steps,
  type Belt,
  type Board,
  type Part,
  type PathPoint,
  type Port,
  type PortRef,
} from './workshop'
import { useView } from './useView'

type Drag =
  | { kind: 'part'; id: string; dx: number; dz: number; x: number; z: number; moved: boolean }
  | { kind: 'wire'; from: PortRef; x: number; z: number; moved: boolean }
const BEND = 1.6
export function curve(path: PathPoint[]) {
  let d = ''
  path.forEach(([x, z], i) => {
    const a = path[i - 1],
      b = path[i + 1]
    if (!a) d += `M${x} ${z}`
    else if (!b) d += `L${x} ${z}`
    else {
      const [ux, uz] = [Math.sign(a[0] - x), Math.sign(a[1] - z)],
        [vx, vz] = [Math.sign(b[0] - x), Math.sign(b[1] - z)]
      if ((ux || uz) && (vx || vz) && ux * vx + uz * vz === 0)
        d += `L${x + ux * BEND} ${z + uz * BEND}Q${x} ${z} ${x + vx * BEND} ${z + vz * BEND}`
      else d += `L${x} ${z}`
    }
  })
  return d
}
const colors: Record<string, string> = {
  Desc_OreIron_C: '#c9837b',
  Desc_OreCopper_C: '#ef8d43',
  Desc_Stone_C: '#d8cba0',
  Desc_Coal_C: '#7c8798',
  Desc_IronIngot_C: '#cfd8e3',
  Desc_IronPlate_C: '#9fc4e8',
  Desc_IronRod_C: '#8fd3c1',
  Desc_IronScrew_C: '#e5c46b',
  Desc_CopperIngot_C: '#f0a46a',
}
// A steady color for each item, so one part can be followed by eye.
export function tone(item?: string) {
  if (!item) return '#8b97a8'
  if (colors[item]) return colors[item]
  let n = 0
  for (const c of item) n = (n * 31 + c.charCodeAt(0)) >>> 0
  return `hsl(${n % 360} 62% 62%)`
}
export function BeltLine({
  belt,
  flow,
  selected,
  onSelect,
}: {
  belt: Belt
  flow: Flow
  selected: boolean
  onSelect: () => void
}) {
  const rate = flow.rate[belt.id] ?? 0,
    mix = Object.keys(flow.mix[belt.id] ?? {})
  const path = belt.path!
  const spots = path.flatMap((p, i) => {
    const a = path[i - 1]
    return a && a[2] === p[2]
      ? [
          {
            x: (a[0] + p[0]) / 2,
            z: (a[1] + p[1]) / 2,
            n: Math.abs(p[0] - a[0]) + Math.abs(p[1] - a[1]),
          },
        ]
      : []
  })
  const mid = spots.sort((a, b) => b.n - a.n)[0]
  const high = path.flatMap((p, i) => (i && p[2] && path[i - 1][2] ? [[path[i - 1], p] as const] : []))
  const text = rate > 0 ? fmt(rate, 1) : '0'
  const d = curve(path)
  return (
    <g
      className={'bp-belt' + (selected ? ' selected' : '') + (rate > 0 ? '' : ' idle')}
      role="button"
      tabIndex={0}
      aria-label={`Belt carrying ${text} ${mix.map(nameOf).join(' and ') || 'nothing'} per minute`}
      onClick={(e) => {
        e.stopPropagation()
        onSelect()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect()
        }
      }}
    >
      <path className="hit" d={d} />
      <path className="edge" d={d} />
      <path className="bed" d={d} />
      {rate > 0 && (
        <path
          className="items"
          d={d}
          stroke={tone(mix[0])}
          style={{ animationDuration: Math.max(0.35, 60 / rate) + 's' }}
        />
      )}
      {high.map(([a, p], i) => (
        <path className="bridge" key={i} d={`M${a[0]} ${a[1]}L${p[0]} ${p[1]}`} />
      ))}
      {mid && mid.n >= 5.5 && (
        <g transform={`translate(${mid.x} ${mid.z})`} className="tag">
          <rect x={-1.55} y={-0.62} width={3.1} height={1.24} rx={0.62} />
          <text textAnchor="middle" y={0.32}>
            {text}
          </text>
        </g>
      )}
    </g>
  )
}
export function PartShape({
  part: p,
  flow,
  state,
  board,
}: {
  part: Part
  flow?: Flow
  state: string
  board: Board
}) {
  const [x0, z0, x1, z1] = boxOf(p)
  const w = x1 - x0,
    h = z1 - z0
  if (isEdge(p.type)) {
    const [dx, dz] = steps[p.turn]
    const inward = p.type === INPUT ? 1 : -1
    const label =
      p.type === INPUT
        ? p.item
          ? `${fmt(p.rate ?? 0, 1)} ${nameOf(p.item)}`
          : 'Choose input'
        : (Object.entries(flow?.made ?? {}).length &&
            Object.keys(flow?.mix[beltAt(board, { part: p.id, port: 0 })?.id ?? ''] ?? {}).map(
              nameOf,
            )[0]) ||
          'Output'
    const lane = beltAt(board, { part: p.id, port: 0 })
    const out = p.type === OUTPUT && lane ? fmt(flow?.rate[lane.id] ?? 0, 1) + ' ' : ''
    const item = p.item ?? Object.keys(flow?.mix[lane?.id ?? ''] ?? {})[0]
    const vertical = dz !== 0
    // Labels sit outside the floor.
    return (
      <g className={'bp-edge ' + p.type + ' ' + state}>
        <rect x={x0} y={z0} width={w} height={h} rx={0.4} />
        <path
          d={`M${p.x - dx * 0.5 - dz * 0.5} ${p.z - dz * 0.5 - dx * 0.5}L${p.x + dx * 0.5} ${p.z + dz * 0.5}L${p.x - dx * 0.5 + dz * 0.5} ${p.z - dz * 0.5 + dx * 0.5}`}
        />
        {item && (
          <foreignObject
            x={p.x - dx * inward * 2.9 - 1.2}
            y={p.z - dz * inward * 2.9 - 1.2}
            width={2.4}
            height={2.4}
            className="bp-icon"
          >
            <Picture id={item} />
          </foreignObject>
        )}
        <text
          textAnchor="middle"
          x={p.x - dx * inward * 3.4}
          y={p.z - dz * inward * (vertical ? 5 : 0) + (vertical ? 0.35 : 2.5)}
        >
          {p.item && p.rate ? fmt(p.rate) + '/min' : item && out ? out.trim() + '/min' : label}
        </text>
      </g>
    )
  }
  const small = p.type === SPLITTER || p.type === MERGER || p.type === LIFT
  const item = primaryOf(p)
  const use = flow?.use[p.id]
  const health = use === undefined ? '' : use > 0.995 ? ' good' : use > 0 ? ' slow' : ' off'
  const [ax, az] = steps[p.turn]
  // Shallow machines only have room for the picture. The bar shows how busy they are.
  const low = h < 6.2,
    icon = low ? Math.min(3, h - 1.6) : Math.min(4, h - 2.7)
  return (
    <g className={(small ? 'bp-small ' : 'bp-machine ') + state + health}>
      <rect
        className="body"
        x={x0 + 0.12}
        y={z0 + 0.12}
        width={w - 0.24}
        height={h - 0.24}
        rx={small ? 0.7 : 0.9}
      />
      {!small && (
        <path
          className="arrow"
          transform={`translate(${p.x + ax * (Math.abs(ax ? w : h) / 2 - 1.3)} ${p.z + az * (Math.abs(az ? h : w) / 2 - 1.3)}) rotate(${p.turn * 90})`}
          d="M-.5 -.7L.4 0L-.5 .7"
        />
      )}
      {small ? (
        <text className="glyph" textAnchor="middle" x={p.x} y={p.z + 0.5}>
          {p.type === LIFT
            ? p.to! > p.floor
              ? '↑' + p.to
              : '↓' + p.to
            : p.type === SPLITTER
              ? 'S'
              : 'M'}
        </text>
      ) : (
        <>
          <foreignObject
            x={x0 + w / 2 - icon / 2}
            y={low ? z0 + (h - icon - 0.8) / 2 : z0 + (h - icon - 2) / 2}
            width={icon}
            height={icon}
            className="bp-icon"
          >
            {(!low || p.recipe) && <Picture id={item ?? p.type} />}
          </foreignObject>
          {(!low || !p.recipe) && (
            <text
              textAnchor="middle"
              x={x0 + w / 2}
              y={z0 + (low ? h / 2 + 0.4 : (h + icon) / 2 + 0.05)}
            >
              {use === undefined ? '' : p.recipe ? fmt(use * 100, 0) + '%' : 'Pick recipe'}
            </text>
          )}
          {(p.clock ?? 100) !== 100 && (
            <text className="clock" textAnchor="middle" x={x0 + w / 2} y={z0 + 1.1}>
              {fmt(p.clock!, 1)}% clock
            </text>
          )}
          {use !== undefined && (
            <g className="meter">
              <rect x={x0 + 1} y={z1 - 1} width={w - 2} height={0.36} rx={0.18} />
              <rect
                className="fill"
                x={x0 + 1}
                y={z1 - 1}
                width={(w - 2) * use}
                height={0.36}
                rx={0.18}
              />
            </g>
          )}
        </>
      )}
    </g>
  )
}
export type Tool = Omit<Part, 'id' | 'x' | 'z'>

export function FloorPlan({
  board: saved,
  flow,
  floor,
  selected,
  select,
  tool,
  dropped,
  place,
  move,
  connect,
  say,
  poles,
}: {
  board: Board
  flow: Flow
  floor: number
  selected: string
  select: (id: string) => void
  tool?: Tool
  // The tool leaves the hand once it was placed.
  dropped: () => void
  place: (p: Omit<Part, 'id'>) => void
  move: (p: Part) => void
  connect: (from: PortRef, to: PortRef) => void
  say: (text: string) => void
  poles: boolean
}) {
  const host = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag>()
  const [hover, setHover] = useState<[number, number]>()
  const [armed, arm] = useState<PortRef>()
  const touches = useRef(new Map<number, [number, number]>()),
    panned = useRef(false),
    grabbed = useRef<Drag>(undefined)
  const size = sizeOf(saved),
    half = size / 2
  const { view, setView, percent, zoom, reset, locate } = useView(
    host,
    { x: 0, z: 0, w: size + 13, h: size + 13 },
    size,
  )

  // Preview a move with its belts, so the fit is visible before letting go.
  const held = drag?.kind === 'part' && drag.moved ? drag : undefined
  const { board, bad } = useMemo(() => {
    if (!held) return { board: saved, bad: '' }
    const old = findPart(saved, held.id)!
    const p = settle(saved, { ...old, x: held.x, z: held.z })
    const next = { ...saved, parts: saved.parts.map((v) => (v.id === p.id ? p : v)) }
    const why = blockedBy(next, p)
    return { board: why ? next : reroute(next, [p.id]), bad: why }
  }, [saved, held])
  const ghost = useMemo(() => {
    if (!tool || !hover) return
    const p = settle(saved, { ...tool, id: '', x: hover[0], z: hover[1], floor })
    return { p, why: blockedBy(saved, p) }
  }, [tool, hover, saved, floor])

  const wiring = drag?.kind === 'wire' ? drag.from : armed
  const source = wiring && findPort(board, wiring)
  const accepts = (p: Port) =>
    !!source && p.out !== source.out && p.ref.part !== source.ref.part && p.floor === source.floor
  const nearest = (x: number, z: number) => {
    let best: Port | undefined,
      near = Math.max(1.6, 20 / view.k)
    for (const p of board.parts)
      for (const port of portsOf(p)) {
        if (port.floor !== floor || !accepts(port)) continue
        const d = Math.hypot(port.x - x, port.z - z)
        if (d < near) [best, near] = [port, d]
      }
    return best
  }
  const join = (a: Port, b: Port) => {
    if (a.out) connect(a.ref, b.ref)
    else connect(b.ref, a.ref)
    arm(undefined)
  }
  const begin = (d: Drag) => {
    grabbed.current = d
    setDrag(d)
  }

  function down(e: PointerEvent) {
    if (e.button) return
    touches.current.set(e.pointerId, [e.clientX, e.clientY])
    panned.current = false
    setHover(locate(e))
  }
  function moved(e: PointerEvent) {
    const [x, z] = locate(e)
    setHover([x, z])
    const last = touches.current.get(e.pointerId)
    if (!last) return
    const dx = e.clientX - last[0],
      dy = e.clientY - last[1]
    const d = grabbed.current
    if (!panned.current && !(d && d.moved) && Math.hypot(dx, dy) < 4) return
    if (touches.current.size === 1) host.current!.setPointerCapture(e.pointerId)
    if (d && touches.current.size === 1) {
      begin(
        d.kind === 'part'
          ? { ...d, x: x - d.dx, z: z - d.dz, moved: true }
          : { ...d, x, z, moved: true },
      )
      return
    }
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
    const known = touches.current.delete(e.pointerId)
    const d = grabbed.current
    grabbed.current = undefined
    setDrag(undefined)
    if (e.type === 'pointercancel') return
    if (d?.kind === 'part') {
      if (!d.moved) return
      const p = findPart(board, d.id)!
      if (bad) say(bad + '. It went back to where it was.')
      else move(p)
      return
    }
    if (d?.kind === 'wire') {
      const from = findPort(board, d.from)!
      if (!d.moved) {
        // Two clicks work as well as a drag.
        if (armed && accepts(from)) join(findPort(board, armed)!, from)
        else arm(armed && same(armed, d.from) ? undefined : d.from)
        return
      }
      const to = nearest(d.x, d.z)
      if (to) join(from, to)
      else if (Math.hypot(d.x - from.x, d.z - from.z) > 2)
        say(`Drop the belt on ${from.out ? 'a blue input' : 'an orange output'} dot.`)
      return
    }
    if (panned.current) return
    if (tool && ghost) {
      if (ghost.why) {
        // A tray button pressed on a phone has not reached the floor yet.
        if (known || Math.abs(ghost.p.x) < half) say(ghost.why + '.')
        return
      }
      const { id: _, ...p } = ghost.p
      place(p)
      if (!e.shiftKey) dropped()
      return
    }
    if (known && !(e.target as Element).closest('.bp-belt')) {
      select('')
      arm(undefined)
    }
  }
  // A part dragged out of the tray never pressed down on the floor itself.
  useEffect(() => {
    if (!tool) return
    const over = (e: globalThis.PointerEvent) => {
      if (host.current?.contains(document.elementFromPoint(e.clientX, e.clientY))) setHover(locate(e))
      else setHover(undefined)
    }
    window.addEventListener('pointermove', over)
    return () => window.removeEventListener('pointermove', over)
  })
  const released = useRef(up),
    seen = useRef<Event>(undefined)
  useEffect(() => {
    released.current = up
  })
  useEffect(() => {
    if (!tool) return
    const drop = (e: globalThis.PointerEvent) => {
      if (seen.current === e) return
      if (host.current?.contains(document.elementFromPoint(e.clientX, e.clientY)))
        released.current(e as unknown as PointerEvent)
    }
    window.addEventListener('pointerup', drop)
    return () => window.removeEventListener('pointerup', drop)
  }, [tool])
  function keys(e: KeyboardEvent) {
    if (e.key === 'Escape') arm(undefined)
    if (e.key === '+' || e.key === '=') zoom(1.2)
    else if (e.key === '-') zoom(1 / 1.2)
    else if (e.key === 'Home') reset()
  }

  const shown = board.parts.filter((p) => {
    const [low, high] = span(p)
    return floor >= low && floor <= high
  })
  const posts = useMemo(() => (poles ? wirePoles(board).poles : []), [board, poles])
  const end = drag?.kind === 'wire' && drag.moved ? nearest(drag.x, drag.z) : undefined
  const wireTo =
    drag?.kind === 'wire' && drag.moved
      ? end
        ? [end.x, end.z]
        : [drag.x, drag.z]
      : armed && hover && !drag
        ? hover
        : undefined
  return (
    <>
      <div
        className={'bp-floor' + (tool ? ' placing' : '') + (drag?.moved ? ' dragging' : '')}
        ref={host}
        role="group"
        tabIndex={0}
        aria-label="Blueprint floor"
        onPointerDown={down}
        onPointerMove={moved}
        onPointerUp={(e) => {
          seen.current = e.nativeEvent
          up(e)
        }}
        onPointerCancel={up}
        onPointerLeave={() => !drag && setHover(undefined)}
        onKeyDown={keys}
      >
        <svg width="100%" height="100%">
          <defs>
            <pattern id="bp-meter" width={1} height={1} patternUnits="userSpaceOnUse">
              <path d="M1 0H0V1" className="bp-fine" />
            </pattern>
            <pattern id="bp-tile" width={8} height={8} patternUnits="userSpaceOnUse" x={-half} y={-half}>
              <path d="M8 0H0V8" className="bp-bold" />
            </pattern>
          </defs>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            <rect className="bp-base" x={-half} y={-half} width={size} height={size} rx={0.4} />
            {view.k > 7 && <rect x={-half} y={-half} width={size} height={size} fill="url(#bp-meter)" />}
            <rect
              className="bp-border"
              x={-half}
              y={-half}
              width={size}
              height={size}
              fill="url(#bp-tile)"
              rx={0.4}
            />
            {board.belts
              .filter((l) => l.path && findPort(board, l.from)?.floor === floor)
              .sort((a, b) => Number(a.path!.some((p) => p[2])) - Number(b.path!.some((p) => p[2])))
              .map((l) => (
                <BeltLine
                  key={l.id}
                  belt={l}
                  flow={flow}
                  selected={selected === l.id}
                  onSelect={() => select(l.id)}
                />
              ))}
            {board.belts
              .filter((l) => !l.path)
              .map((l) => {
                const a = findPort(board, l.from),
                  z = findPort(board, l.to)
                return (
                  a &&
                  z &&
                  a.floor === floor && (
                    <path
                      key={l.id}
                      className="bp-broken"
                      d={`M${a.x} ${a.z}L${z.x} ${z.z}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        select(l.id)
                      }}
                    />
                  )
                )
              })}
            {posts.map(
              (p, i) =>
                p.floor === floor && (
                  <g key={i} className="bp-pole">
                    {p.machines.map((id) => {
                      const m = findPart(board, id)!
                      return <path key={id} d={`M${p.x} ${p.z}L${m.x} ${m.z}`} />
                    })}
                    {posts[i - 1]?.floor === floor && (
                      <path d={`M${p.x} ${p.z}L${posts[i - 1].x} ${posts[i - 1].z}`} />
                    )}
                    <circle cx={p.x} cy={p.z} r={0.45} />
                  </g>
                ),
            )}
            {shown.map((p) => (
              <g
                key={p.id}
                role="button"
                tabIndex={0}
                aria-label={labelOf(p)}
                aria-pressed={selected === p.id}
                className="bp-part"
                data-part={p.id}
                onPointerDown={(e) => {
                  if (e.button || tool) return
                  const [x, z] = locate(e)
                  begin({
                    kind: 'part',
                    id: p.id,
                    dx: x - p.x,
                    dz: z - p.z,
                    x: p.x,
                    z: p.z,
                    moved: false,
                  })
                  select(p.id)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    select(p.id)
                  }
                }}
              >
                <PartShape
                  part={p}
                  flow={flow}
                  board={board}
                  state={
                    (selected === p.id ? 'selected' : '') +
                    ((held?.id === p.id && bad) || (!held && blockedBy(board, p)) ? ' blocked' : '')
                  }
                />
              </g>
            ))}
            {shown.flatMap((p) =>
              portsOf(p)
                .filter((port) => port.floor === floor)
                .map((port) => {
                  const used = !!beltAt(board, port.ref)
                  return (
                    <g
                      key={p.id + port.ref.port}
                      className={
                        'bp-port ' +
                        (port.out ? 'out' : 'in') +
                        (used ? ' used' : '') +
                        (wiring
                          ? accepts(port)
                            ? ' ready'
                            : same(wiring, port.ref)
                              ? ' held'
                              : ' dim'
                          : '')
                      }
                      data-port={p.id + ':' + port.ref.port}
                      transform={`translate(${port.x} ${port.z})`}
                      onPointerDown={(e) => {
                        if (e.button || tool) return
                        begin({ kind: 'wire', from: port.ref, x: port.x, z: port.z, moved: false })
                      }}
                    >
                      <circle className="hit" r={Math.max(0.95, Math.min(1.7, 13 / view.k))} />
                      <circle className="dot" r={0.62} />
                    </g>
                  )
                }),
            )}
            {source && wireTo && (
              <path
                className={'bp-wire' + (end ? ' lands' : '')}
                d={`M${source.x} ${source.z}L${wireTo[0]} ${wireTo[1]}`}
              />
            )}
            {ghost && (
              <g className="bp-ghost">
                <PartShape part={ghost.p} board={board} state={ghost.why ? 'blocked' : ''} />
              </g>
            )}
          </g>
        </svg>
        {(tool || armed || (held && bad)) && (
          <div className="bp-hint surface" role="status">
            {held && bad
              ? bad
              : tool
                ? ghost?.why || 'Click to place · R turns it · Esc puts it back'
                : `Now click ${source?.out ? 'a blue input' : 'an orange output'} dot`}
          </div>
        )}
      </div>
      <div className="bp-zoom surface">
        <ZoomButtons value={percent} zoom={zoom} reset={reset} />
      </div>
    </>
  )
}
export const toolName = (t: Tool) =>
  t.type === INPUT || t.type === OUTPUT || t.type === LIFT || !isMachine(t.type)
    ? labelOf({ ...t, id: '', x: 0, z: 0 })
    : (items[primaryOf({ ...t, id: '', x: 0, z: 0 }) ?? '']?.name ?? '') + ' ' + nameOf(t.type)
