import { fmt, machines, nameOf, unit, type Amounts } from './catalog.ts'
import type { Guide } from './guide'
import type { Plan } from './plan'
import { roofRequired } from './roof.ts'
import { onFloor, type Route, type RoutePoint } from './routing.ts'
import { csv } from './csv.ts'

export type SheetPart = {
  id: string
  key: string
  kind: 'machine' | 'lift' | 'splitter' | 'merger' | 'pipe'
  item: string
  label: string
  instruction: string
  x: number
  z: number
  y: number
  degrees: number
  w: number
  d: number
  top?: boolean
  bridge?: boolean
  through?: boolean
  fromFloor?: number
  toFloor?: number
}
export type SheetPath = {
  id: string
  from: string
  to: string
  points: RoutePoint[]
  pipe?: boolean
  bridge?: boolean
  item: string
  rate: number
}
export function sheetClocks(r: Route, source: Plan | Guide) {
  const clocks: Amounts = {}
  for (const m of r.machines) {
    const steps =
      'steps' in source ? source.steps : source.active.blocks.find((b) => b.id === m.blockId)?.steps
    const step = steps?.find((s) => s.item === m.item && s.machine === m.type)
    if (step) clocks[m.id] = step.clock
  }
  return clocks
}

export function floorSheet(r: Route, floor: number, clocks: Amounts = {}) {
  const deck = r.decks.find((d) => d.floor === floor)
  if (!deck) throw new Error('Unknown drawing floor.')
  const parts: SheetPart[] = [],
    lines: SheetPath[] = []
  const title = 'F' + floor + ' · ' + deck.name
  r.machines.forEach((m, i) => {
    if (m.floor !== floor) return
    const [d, w] = machines[m.type].size
    const top = roofRequired(m.type, r.settings.smoke)
    const clock = clocks[m.id]
    parts.push({
      ...m,
      kind: 'machine',
      key: String(i + 1).padStart(2, '0'),
      degrees: m.yaw,
      d,
      w,
      top,
      label: nameOf(m.type) + ' · ' + nameOf(m.item),
      instruction: (clock ? fmt(clock, 3) + '% clock' : 'Set recipe') + (top ? ' · Open sky' : ''),
    })
  })
  let pipe = 0
  r.runs.forEach((l, i) => {
    if (l.pipe) pipe++
    if (!onFloor(floor, l.floor, l.toFloor)) return
    let points = l.points
    if (l.pipe && l.toFloor) {
      points = l.floor === floor ? points.slice(0, 2) : points.slice(-2)
      const [x, y, z] = l.floor === floor ? points[1] : points[0]
      const id = 'pipe-' + pipe
      const through = floor !== l.floor && floor !== l.toFloor
      parts.push({
        id,
        key: 'P' + pipe,
        kind: 'pipe',
        x,
        y: through ? deck.y : y,
        z,
        through,
        fromFloor: l.floor,
        toFloor: l.toFloor,
        w: 3.4,
        d: 3.4,
        degrees: 0,
        item: l.item,
        label: nameOf(l.item) + ' · F' + l.floor + ' → F' + l.toFloor,
        instruction: through
          ? 'Passes through · No connection here'
          : fmt(l.rate, 3) + ' m³/min · Check head lift',
      })
      if (!through)
        lines.push({
          ...l,
          id: 'run-' + i,
          from: l.floor === floor ? l.from : id,
          to: l.floor === floor ? id : l.to,
          points,
        })
    } else lines.push({ ...l, id: 'run-' + i, points })
  })
  r.lifts.forEach((l, i) => {
    if (!onFloor(floor, l.fromFloor, l.toFloor)) return
    const through = l.fromFloor !== floor && l.toFloor !== floor
    const height = Math.abs(l.end - l.start)
    const direction = l.end > l.start ? 'up' : 'down'
    parts.push({
      ...l,
      key: 'L' + (i + 1),
      kind: 'lift',
      w: 3.6,
      d: 3.6,
      through,
      y: through ? deck.y : l.fromFloor === floor ? l.start : l.end,
      degrees: 0,
      label: nameOf(l.item) + ' · ' + (l.bridge ? 'Crossing' : 'F' + l.fromFloor + ' → F' + l.toFloor),
      instruction: through
        ? 'Passes through · No connection here'
        : fmt(l.rate, 3) +
          ' ' +
          unit(l.item) +
          ' · ' +
          fmt(height) +
          ' m ' +
          direction +
          (height > 48 ? ' · Use stages or lift holes' : ''),
    })
  })
  let s = 0,
    m = 0
  for (const v of r.fittings) {
    const key = v.kind === 'splitter' ? 'S' + ++s : 'M' + ++m
    if (v.floor !== floor) continue
    const feeds = lines.filter((l) => l.to === v.id)
    const outgoing = lines.filter((l) => l.from === v.id)
    const item = (feeds[0] ?? outgoing[0])?.item
    const rates = (paths: SheetPath[]) => paths.map((l) => fmt(l.rate, 3)).join(' + ')
    parts.push({
      ...v,
      key,
      w: 3.4,
      d: 3.4,
      degrees: v.heading,
      item,
      label: (v.kind === 'splitter' ? 'Splitter' : 'Merger') + ' · ' + nameOf(item),
      instruction: rates(feeds) + ' → ' + rates(outgoing) + ' ' + unit(item),
    })
  }
  const xs = [deck.x, deck.x + deck.width],
    zs = [deck.z, deck.z + deck.depth]
  for (const p of parts) {
    const half = Math.max(p.w, p.d) / 2
    xs.push(p.x - half, p.x + half)
    zs.push(p.z - half, p.z + half)
  }
  for (const l of lines)
    for (const [x, , z] of l.points) {
      xs.push(x)
      zs.push(z)
    }
  const left = Math.min(...xs) - 4,
    top = Math.min(...zs) - 4
  const width = Math.max(...xs) - left + 4,
    depth = Math.max(...zs) - top + 4
  const x0 = r.decks[0].x + 4,
    z0 = r.decks[0].z + 4
  return { floor, deck, title, parts, lines, left, top, width, depth, x0, z0 }
}
export type Sheet = ReturnType<typeof floorSheet>
export function sheetPosition(s: Sheet, p: SheetPart) {
  const offsets = (n: number, negative: string, positive: string) =>
    fmt(Math.abs(n)) + ' m ' + (n < 0 ? negative : positive)
  return offsets(p.x - s.x0, 'W', 'E') + ' · ' + offsets(p.z - s.z0, 'N', 'S')
}
export function sheetCSV(r: Route, clocks: Amounts) {
  const views = r.decks.map((d) => floorSheet(r, d.floor, clocks))
  return csv([
    [
      'Units',
      'Meters relative to the center of the first northwest foundation on F1. Heights relative to the top of that foundation. Clockwise from east.',
    ],
    ['Floor', 'Key', 'Part', 'Info', 'East', 'South', 'Height', 'Yaw (equipment only)'],
    ...views.flatMap((s) =>
      s.parts.map((p) => [
        s.floor,
        p.key,
        p.label,
        p.instruction,
        p.x - s.x0,
        p.z - s.z0,
        p.y,
        p.kind === 'machine' ? p.degrees : undefined,
      ]),
    ),
    ...views.flatMap((s) => [
      ...(s.deck.holes?.map((b) => [
        s.floor,
        'Gap',
        'Open shaft or gap',
        'No foundation',
        b.x - s.x0,
        b.z - s.z0,
        s.deck.y,
      ]) ?? []),
      ...(s.deck.poles?.map((b) => [
        s.floor,
        'Power',
        'Power pole Mk.1',
        b.feed ? 'Connect external power here' : '',
        b.x - s.x0,
        b.z - s.z0,
        s.deck.y,
      ]) ?? []),
    ]),
    [],
    [
      'Routing',
      'Belt centerline waypoints, each given as east, south, height. Vertical transfers continue on their destination deck.',
    ],
    ['Floor', 'From', 'To', 'Item', 'Rate/min', 'Raised crossing', 'Waypoints'],
    ...views.flatMap((s) =>
      s.lines.map((l) => [
        s.floor,
        ...[l.from, l.to].map((id) => s.parts.find((p) => p.id === id)?.key ?? id),
        nameOf(l.item),
        Number(l.rate.toFixed(5)),
        l.bridge ? 'Yes' : 'No',
        l.points.map(([x, y, z]) => [x - s.x0, z - s.z0, y].join(', ')).join(' → '),
      ]),
    ),
  ])
}
