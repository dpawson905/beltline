import { machines } from '../core/catalog'
import { onFloor, type Route } from '../core/routing'
import type { Point } from './geometry'
import type { Floor, Layout } from './layout'
import { footprint } from './dimensions'

// Floor 0 is the complete stack. For a solo floor, lift stubs mark each
// connection to the hidden level and the same-floor bridge stays intact.
export function routeLayout(route: Route, belt: number, floor = 0): Layout {
  const show = (n: number) => !floor || floor === n
  const decks = route.decks.filter((d) => show(d.floor))
  if (!decks.length) throw new Error('Unknown floor.')
  const base = decks[0].y,
    slabs: Floor[] = []
  const shafts = route.lifts.filter((l) => onFloor(floor, l.fromFloor, l.toFloor))
  const runs = route.runs.filter((l) => onFloor(floor, l.floor, l.toFloor))
  const points = runs.flatMap((l) => l.points)
  const left = Math.min(
    ...decks.map((d) => d.x - 5),
    ...route.machines.filter((m) => m.id === 'mine' && show(1)).map((m) => m.x - 8),
    ...shafts.map((l) => l.x - 2),
    ...points.map(([x]) => x - 1),
  )
  const right = Math.max(
    ...decks.map((d) => d.x + d.width + 5),
    ...shafts.map((l) => l.x + 2),
    ...points.map(([x]) => x + 1),
  )
  const back = Math.min(
    ...decks.map((d) => d.z),
    ...shafts.map((l) => l.z - 2),
    ...points.map(([, , z]) => z - 1),
  )
  const front = Math.max(
    ...decks.map((d) => d.z + d.depth),
    ...shafts.map((l) => l.z + 2),
    ...points.map(([, , z]) => z + 1),
  )
  const cx = (left + right) / 2,
    cz = (back + front) / 2
  for (const d of decks)
    for (let i = 4; i < d.width; i += 8)
      for (let j = 4; j < d.depth; j += 8) {
        if (d.holes?.some((h) => h.x === d.x + i && h.z === d.z + j)) continue
        slabs.push({ x: d.x + i - cx, z: d.z + j - cz, w: 8, d: 8, y: d.y - base })
      }
  const parts = route.machines
    .filter((m) => show(m.floor))
    .map((m) => {
      const size = machines[m.type].size
      const [w, d, h] = footprint(m.type)
      return {
        id: m.id,
        key: m.blockId ?? m.item,
        output: m.item,
        machine: m.type,
        x: m.x - cx,
        y: m.y - base,
        z: m.z - cz,
        yaw: (-m.yaw * Math.PI) / 180,
        scale: [size[1] / w, size[2] / h, size[0] / d] as Point,
      }
    })
  const fittings = route.fittings
    .filter((f) => show(f.floor))
    .map((f) => ({ ...f, x: f.x - cx, y: f.y - base, z: f.z - cz }))
  const lifts = shafts.map((l) => ({
    ...l,
    x: l.x - cx,
    z: l.z - cz,
    clipStart: !show(l.fromFloor),
    clipEnd: !show(l.toFloor),
    start: show(l.fromFloor) ? l.start - base : l.fromFloor < floor ? -3 : 9,
    end: show(l.toFloor) ? l.end - base : l.toFloor < floor ? -3 : 9,
  }))
  return {
    meters: 1,
    physical: true,
    deckCount: route.decks.length,
    grouped: false,
    belt,
    slabs,
    width: right - left,
    depth: front - back,
    height: Math.max(...parts.map((b) => b.y + machines[b.machine].size[2]), 7),
    machines: parts,
    fittings,
    junctions: fittings.map((f) => [f.x, f.y, f.z]),
    lifts,
    lines: runs.map((r) => {
      let points = r.points
      if (r.pipe && floor && r.toFloor) {
        const [x, , z] = r.points[1]
        points =
          r.floor === floor
            ? r.points.slice(0, 2)
            : r.toFloor === floor
              ? r.points.slice(-2)
              : [
                  [x, base - 3, z],
                  [x, base + 9, z],
                ]
      }
      return {
        from: r.from,
        to: r.to,
        item: r.item,
        pipe: r.pipe,
        rate: r.rate,
        points: points.map(([x, y, z]): Point => [x - cx, y - base, z - cz]),
      }
    }),
  }
}

// Increase display spacing only. Move each deck and its hardware as one
// unit, stretching only inter-deck connections. The original metric route
// is still used for drawings, takeoffs, siting, and walking.
export function spreadFloors(source: Layout): Layout {
  const heights = [...new Set(source.slabs?.map((t) => t.y))].sort((a, b) => a - b)
  if (heights.length <= 1 || source.world) return source
  const gap = Math.max(10, Math.min(36, 2 * Math.ceil(Math.hypot(source.width, source.depth) / 15)))
  function offset(y: number) {
    const index = heights.findLastIndex((h) => h <= y + 0.001)
    return Math.max(0, index) * gap
  }
  const move = (y: number) => y + offset(y)
  const point = ([x, y, z]: Point): Point => [x, move(y), z]
  return {
    ...source,
    spread: true,
    height: source.height + (heights.length - 1) * gap,
    slabs: source.slabs?.map((t) => ({ ...t, y: move(t.y) })),
    machines: source.machines.map((m) => ({ ...m, y: move(m.y ?? 0) })),
    fittings: source.fittings?.map((f) => ({ ...f, y: move(f.y) })),
    junctions: source.junctions.map(point),
    lines: source.lines.map((l) => ({ ...l, points: l.points.map(point) })),
    lifts: source.lifts?.map((l) => ({ ...l, start: move(l.start), end: move(l.end) })),
  }
}
