import type { Fitting, Lift } from '../core/routing.ts'
import type { Point } from '../scene/geometry.ts'
import type { Layout, Line } from '../scene/layout.ts'
import { envelope } from '../core/catalog.ts'
import { flowIn, keyOf, type Factory } from './join.ts'
import { wirePoles } from './power.ts'
import type { Flow } from './simulate.ts'
import {
  findPort,
  FLOOR,
  INPUT,
  isMachine,
  LIFT,
  MERGER,
  OUTPUT,
  primaryOf,
  sizeOf,
  slabTiles,
  spin,
  SPLITTER,
  steps,
  type Board,
} from './workshop.ts'

const CLIMB = 4
// The same design as a 3D scene, one unit per meter.
export function boardLayout(b: Board, flow: Flow): Layout {
  const ground = (floor: number) => (floor - 1) * FLOOR
  const itemOn = (id: string) => Object.keys(flow.mix[id] ?? {})[0] ?? ''
  const lines: Line[] = [],
    lifts: Lift[] = []
  for (const l of b.belts) {
    if (!l.path) continue
    const y = ground(findPort(b, l.from)!.floor) + 1
    const rate = flow.rate[l.id],
      item = itemOn(l.id)
    let points: Point[] = []
    const flush = () => {
      if (points.length > 1) lines.push({ item, rate, tier: l.tier, still: !rate, points })
      points = []
    }
    l.path.forEach(([x, z, up], i, all) => {
      const before = all[i - 1]
      if (before && before[2] !== up) {
        flush()
        const way = (a: number[], c: number[]) =>
          steps.findIndex(([dx, dz]) => dx === Math.sign(c[0] - a[0]) && dz === Math.sign(c[1] - a[1])) *
          90
        lifts.push({
          id: l.id + '-' + i,
          tier: l.tier,
          x,
          z,
          start: y + (before[2] ? CLIMB : 0),
          end: y + (up ? CLIMB : 0),
          fromFloor: 1,
          toFloor: 1,
          input: way(all[i - 2], before),
          output: way(all[i], all[i + 1]),
          item,
          rate,
          bridge: true,
        })
      }
      points.push([x, y + (up ? CLIMB : 0), z])
    })
    flush()
  }
  const poles = wirePoles(b).poles
  const top = (p: (typeof poles)[number]): Point => [p.x, ground(p.floor) + 7, p.z]
  const wire = (a: Point, c: Point) =>
    lines.push({ wire: true, still: true, item: '', rate: 0, points: [a, c] })
  poles.forEach((p, i) => {
    if (i) wire(top(poles[i - 1]), top(p))
    for (const id of p.machines) {
      const m = b.parts.find((v) => v.id === id)!
      wire(top(p), [m.x, ground(m.floor) + (envelope(m.type).size[2] ?? 8) * 0.7, m.z])
    }
  })
  for (const p of b.parts) {
    if (p.type !== LIFT) continue
    const feed = b.belts.find((l) => l.from.part === p.id || l.to.part === p.id)
    lifts.push({
      id: p.id,
      tier: b.belt,
      x: p.x,
      z: p.z,
      start: ground(p.floor) + 1,
      end: ground(p.to ?? p.floor) + 1,
      fromFloor: p.floor,
      toFloor: p.to ?? p.floor,
      input: p.turn * 90,
      output: ((p.turn + (p.exit ?? 0)) % 4) * 90,
      item: feed ? itemOn(feed.id) : '',
      rate: feed ? flow.rate[feed.id] : 0,
      bridge: false,
    })
  }
  const fittings = b.parts
    .filter((p) => p.type === SPLITTER || p.type === MERGER)
    .map((p): Fitting => ({
      id: p.id,
      kind: p.type === SPLITTER ? 'splitter' : 'merger',
      x: p.x,
      y: ground(p.floor) + 1,
      z: p.z,
      heading: p.turn * 90,
      floor: p.floor,
    }))
  const size = sizeOf(b)
  return {
    physical: true,
    meters: 1,
    deckCount: b.floors,
    belt: b.belt,
    width: size,
    depth: size,
    height: (b.floors - 1) * FLOOR + 10,
    grouped: false,
    slabs: slabTiles(b).map((t) => ({ x: t.x, z: t.z, y: ground(t.floor), w: 8, d: 8 })),
    machines: [
      ...b.parts
        .filter((p) => isMachine(p.type))
        .map((p) => {
          // Models sit at the middle of their clearance box.
          const { center } = envelope(p.type)
          const [dx, dz] = spin(center[1], -center[0], p.turn)
          return {
            id: p.id,
            key: p.id,
            machine: p.type,
            output: primaryOf(p),
            x: p.x + dx,
            z: p.z + dz,
            y: ground(p.floor),
            yaw: (-p.turn * Math.PI) / 2,
          }
        }),
      ...poles.map((p, i) => ({
        id: 'pole-' + i,
        key: 'pole-' + i,
        machine: 'Build_PowerPoleMk1_C',
        x: p.x,
        z: p.z,
        y: ground(p.floor),
      })),
    ],
    lines,
    lifts,
    fittings,
    junctions: fittings.map((f): Point => [f.x, f.y, f.z]),
  }
}

// A whole factory as one scene, centered on the middle of its blueprints.
export function factoryLayout(f: Factory): Layout {
  const side = (k: (typeof f.placed)[number]) => k.size / 2
  const x0 = Math.min(...f.placed.map((k) => k.cx - side(k))),
    x1 = Math.max(...f.placed.map((k) => k.cx + side(k))),
    z0 = Math.min(...f.placed.map((k) => k.cz - side(k))),
    z1 = Math.max(...f.placed.map((k) => k.cz + side(k)))
  const mx = (x0 + x1) / 2,
    mz = (z0 + z1) / 2
  const shift = (v: Layout, dx: number, dz: number, name: string): Layout => ({
    ...v,
    slabs: v.slabs?.map((s) => ({ ...s, x: s.x + dx, z: s.z + dz })),
    machines: v.machines.map((m) => ({
      ...m,
      id: name + m.id,
      key: name + m.key,
      x: m.x + dx,
      z: m.z + dz,
    })),
    lines: v.lines.map((l) => ({
      ...l,
      points: l.points.map(([x, y, z]): Point => [x + dx, y, z + dz]),
    })),
    lifts: v.lifts?.map((l) => ({ ...l, id: name + l.id, x: l.x + dx, z: l.z + dz })),
    fittings: v.fittings?.map((t) => ({ ...t, id: name + t.id, x: t.x + dx, z: t.z + dz })),
    junctions: v.junctions.map(([x, y, z]): Point => [x + dx, y, z + dz]),
  })
  const scenes = f.placed.map((k) =>
    shift(boardLayout(k.board, flowIn(f.flow, k.id)), k.cx - mx, k.cz - mz, k.id + '/'),
  )
  // The belts in between, drawn like the belts inside a blueprint.
  const between: Board = {
    ...f.placed[0].board,
    parts: f.gates.map((g) => ({
      id: keyOf(g.end),
      type: g.out ? OUTPUT : INPUT,
      x: g.x,
      z: g.z,
      turn: g.turn,
      floor: g.floor,
    })),
    belts: f.links.map((l) => ({
      id: l.id,
      tier: l.tier,
      from: { part: keyOf(l.from), port: 0 },
      to: { part: keyOf(l.to), port: 0 },
      path: f.lanes[l.id]?.path,
    })),
  }
  const joints = shift({ ...boardLayout(between, f.flow), slabs: [] }, -mx, -mz, '')
  const climbs = f.links.flatMap((l): Lift[] => {
    const [a, b] = [l.from, l.to].map((e) => f.gates.find((g) => keyOf(g.end) === keyOf(e))!)
    if (a.floor === b.floor || !f.lanes[l.id]) return []
    const [dx, dz] = steps[b.turn]
    return [
      {
        id: 'climb-' + l.id,
        tier: l.tier,
        x: b.x - dx * 2 - mx,
        z: b.z - dz * 2 - mz,
        start: (a.floor - 1) * FLOOR + 1,
        end: (b.floor - 1) * FLOOR + 1,
        fromFloor: a.floor,
        toFloor: b.floor,
        input: b.turn * 90,
        output: b.turn * 90,
        item: a.item ?? '',
        rate: f.flow.rate[l.id] ?? 0,
        bridge: false,
      },
    ]
  })
  const all = [...scenes, joints]
  return {
    ...scenes[0],
    deckCount: Math.max(...f.placed.map((k) => k.board.floors)),
    width: x1 - x0,
    depth: z1 - z0,
    height: Math.max(...scenes.map((s) => s.height)),
    slabs: all.flatMap((s) => s.slabs ?? []),
    machines: all.flatMap((s) => s.machines),
    lines: all.flatMap((s) => s.lines),
    lifts: [...all.flatMap((s) => s.lifts ?? []), ...climbs],
    fittings: all.flatMap((s) => s.fittings ?? []),
    junctions: all.flatMap((s) => s.junctions),
  }
}
