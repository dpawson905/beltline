import { envelope, items, type Amounts } from '../core/catalog'
import type { Fitting, Lift } from '../core/routing'
import type { Plan } from '../core/plan'
import { footprint } from './dimensions'
import type { Point } from './geometry'
import type { Floor, Layout, Line, MachinePlacement } from './layout'

// One floor at true scale. Machines stand in rows on both sides of a belt
// corridor. Each row has a trunk per material, each link has a lane in the
// corridor, and belts that meet another belt pass over it on lifts.
type Slot = [x: number, z: number]
type Ports = { in: Slot[]; out: Slot[]; pipeIn?: Slot[]; pipeOut?: Slot[]; turned?: boolean }
const CRATE = 'Build_StorageContainerMk1_C'
// Offsets from the center of the clearance box, with the inputs to the west.
// Belt sockets are measured from the game. Pipe sockets are approximate.
const sockets: Record<string, Ports> = {
  Build_ConstructorMk1_C: { in: [[-3, 0]], out: [[3, 0]] },
  Build_SmelterMk1_C: { in: [[-3, 0]], out: [[2, 0]] },
  Build_FoundryMk1_C: {
    in: [
      [-2.5, -2],
      [-2.5, 2],
    ],
    out: [[2.5, 2]],
  },
  Build_AssemblerMk1_C: {
    in: [
      [-5.5, -2],
      [-5.5, 2],
    ],
    out: [[5.5, 0]],
  },
  Build_ManufacturerMk1_C: {
    in: [
      [-7.8, -6],
      [-7.8, -2],
      [-7.8, 2],
      [-7.8, 6],
    ],
    out: [[9, 0]],
  },
  Build_OilRefinery_C: {
    turned: true,
    in: [[-9, 2]],
    out: [[9, 2]],
    pipeIn: [[-9, -2]],
    pipeOut: [[9, -2]],
  },
  Build_Packager_C: { in: [[-3, 0]], out: [[3, 0]], pipeIn: [[-3, 2]], pipeOut: [[3, 2]] },
  Build_Blender_C: {
    in: [
      [-7, -6],
      [-7, -2],
    ],
    out: [[7, 2]],
    pipeIn: [
      [-7, 2],
      [-7, 6],
    ],
    pipeOut: [[7, 6]],
  },
  Build_HadronCollider_C: {
    in: [
      [-10.5, -15.5],
      [-10.5, -11.5],
    ],
    out: [[11.6, -13.5]],
    pipeIn: [[-10.5, -7.5]],
  },
  Build_Converter_C: {
    in: [
      [-6.8, 2],
      [-6.8, -2],
    ],
    out: [[6.6, -2]],
    pipeOut: [[6.6, 2]],
  },
  Build_QuantumEncoder_C: {
    in: [
      [-22.6, -2],
      [-22.6, 2],
      [-19, 6],
    ],
    out: [[23, 2]],
    pipeIn: [[-22.6, -6]],
    pipeOut: [[23, -2]],
  },
  [CRATE]: { in: [], out: [[5, 0]] },
}
function portsOf(type: string, count: [number, number, number, number]): Ports {
  const known = sockets[type]
  const [, length] = envelope(type)?.size ?? [8, 8]
  // Extractors have one outlet. Anything new to the game gets evenly spaced ports.
  const spread = (n: number, x: number, from: number): Slot[] =>
    Array.from({ length: n }, (_, i) => [x, from + i * 4])
  const pad = (list: Slot[] = [], n: number, x: number, from: number) =>
    list.length >= n ? list : spread(n, x, from)
  const half = type.includes('Miner') ? 6 : length / 2
  return {
    turned: known?.turned,
    in: pad(known?.in, count[0], -half, -2),
    pipeIn: pad(known?.pipeIn, count[1], -half, 2),
    out: pad(known?.out, count[2], half, 0),
    pipeOut: pad(known?.pipeOut, count[3], half, count[2] ? 4 : 0),
  }
}

type Spot = { x: number; z: number; over?: [number, number] }
type Tap = { id: string; at: Spot; port: Spot; rate: number }
type Trunk = {
  id: string
  item: string
  step: string
  x: number
  side: number
  supplies: boolean
  taps: Tap[]
  left: number
  links: Link[]
  far: number
}
type Link = {
  id: string
  from: Trunk
  to: Trunk
  rate: number
  z: number
  start?: Stub
  end?: Stub
}
type Stub = { id: string; path: Spot[] }
type Job = {
  step: string
  type: string
  count: number
  quantity: number
  inputs: Amounts
  outputs: Amounts
}

const eps = 1e-7
const SPACE = 6, // Between trunks: half a splitter, a lift, and half a splitter.
  RISE = 3, // From a trunk to the lift beside it.
  LANE = 5,
  LOW = 1,
  HIGH = 5

function jobsOf(plan: Plan, grouped: boolean) {
  const longest = Math.max(3, Math.ceil(Math.sqrt(Math.min(100, plan.count))))
  return plan.steps
    .toSorted((a, b) => a.rank - b.rank || b.count - a.count)
    .flatMap((s): Job[] => {
      const total = grouped ? 1 : s.count || 1
      const banks = Math.ceil(total / longest)
      return Array.from({ length: banks }, (_, i) => {
        const count = Math.floor((total + i) / banks),
          share = count / total
        const part = (all: Amounts) =>
          Object.fromEntries(Object.entries(all).map(([id, n]) => [id, n * share]))
        return {
          step: s.item,
          type: s.machine ?? CRATE,
          count,
          quantity: grouped ? s.count || 1 : 1,
          inputs: part(s.inputs),
          outputs: part(s.outputs),
        }
      })
    })
}

export function flatLayout(plan: Plan, belt = 3): Layout {
  const grouped = plan.count > 100
  const placed: MachinePlacement[] = [],
    trunks: Trunk[] = [],
    lines: Line[] = [],
    fittings: Fitting[] = [],
    lifts: Lift[] = []
  const boxes: [number, number, number, number][] = []
  const edge: Record<number, number> = { [-1]: 0, 1: 0 }
  const fluid = (id: string) => !!items[id]?.fluid
  let height = 0,
    serial = 0

  // Place each bank on the side with more room. Rows run away from the corridor.
  for (const job of jobsOf(plan, grouped)) {
    const side = edge[-1] <= edge[1] ? -1 : 1
    const [across, length, tall] = envelope(job.type)?.size ?? [8, 8, 8]
    const split = (all: Amounts) => {
      const ids = Object.keys(all)
      return { solid: ids.filter((id) => !fluid(id)), wet: ids.filter(fluid) }
    }
    const input = split(job.inputs),
      output = split(job.outputs)
    const ports = portsOf(job.type, [
      input.solid.length,
      input.wet.length,
      output.solid.length,
      output.wet.length,
    ])
    // The outermost trunk takes the port farthest from the corridor. The last
    // machine in a row then needs no crossing.
    const order = (list: { item: string; slot: Slot }[]) =>
      list.sort((a, b) => (b.slot[1] - a.slot[1]) * side)
    const ins = order([
      ...input.solid.map((item, i) => ({ item, slot: ports.in[i] })),
      ...input.wet.map((item, i) => ({ item, slot: ports.pipeIn![i] })),
    ])
    const outs = order([
      ...output.solid.map((item, i) => ({ item, slot: ports.out[i] })),
      ...output.wet.map((item, i) => ({ item, slot: ports.pipeOut![i] })),
    ]).reverse()
    const pitch = Math.ceil(across + 2)
    // Sockets sit inside the clearance box. Crossing lifts must land outside it.
    const reach = (list: typeof ins) =>
      Math.max(
        ...list.map((p) => Math.abs(p.slot[0]) + RISE + 2.5),
        length / 2 + (list.length > 1 ? RISE + 1.5 : 2.5),
      )
    const west = ins.length ? reach(ins) : length / 2,
      east = outs.length ? reach(outs) : length / 2
    // Trunks from both sides share the corridor, so keep all of them apart.
    let x = edge[side] + (ins.length ? (ins.length - 1) * SPACE : 0) + west
    const columns = (at: number) => [
      ...ins.map((_, i) => at - west - (ins.length - 1 - i) * SPACE),
      ...outs.map((_, i) => at + east + i * SPACE),
    ]
    while (columns(x).some((c) => trunks.some((t) => Math.abs(t.x - c) < SPACE - eps))) x++
    const xs = columns(x)
    const zs = Array.from({ length: job.count }, (_, i) => side * (i + 0.5) * pitch)
    const index = placed.filter((m) => m.key === job.step).length
    const code = (i: number) => job.step + (index + i)
    zs.forEach((z, i) => {
      const [w, d, h] = footprint(job.type)
      placed.push({
        id: code(i),
        key: job.step,
        machine: job.type,
        x,
        y: 0,
        z,
        yaw: ports.turned ? Math.PI : 0,
        quantity: job.quantity,
        scale: [length / w, tall / h, across / d],
      })
    })
    height = Math.max(height, tall)
    for (const [i, { item, slot }] of [...ins, ...outs].entries()) {
      const supplies = i >= ins.length
      const rate = (supplies ? job.outputs : job.inputs)[item]
      const taps = zs.map((z, n) => ({
        id: code(n),
        port: { x: x + slot[0], z: z + slot[1] },
        at: { x: xs[i], z: z + slot[1] },
        rate: rate / job.count,
      }))
      trunks.push({
        id: 'trunk-' + trunks.length,
        item,
        step: job.step,
        x: xs[i],
        side,
        supplies,
        taps,
        left: rate,
        links: [],
        far: Math.max(...taps.map((t) => t.at.z * side)),
      })
    }
    // Lift a branch over the trunks between it and its machine.
    const own = trunks.slice(-xs.length)
    for (const t of xs.length ? own : [])
      for (const tap of t.taps) {
        const between = own.filter(
          (u) => (u.x - t.x) * (u.x - tap.port.x) < 0 && u.far > tap.at.z * side - 1.5,
        )
        if (!between.length) continue
        const dir = Math.sign(tap.port.x - t.x)
        const last = between.reduce((n, u) => (dir > 0 ? Math.max(n, u.x) : Math.min(n, u.x)), t.x)
        tap.at.over = [last + dir * RISE, t.x + dir * RISE]
      }
    const low = Math.min(x - length / 2, ...xs.map((v) => v - 2)),
      high = Math.max(x + length / 2, ...xs.map((v) => v + 2))
    edge[side] = high + 4
    boxes.push([low, high, side, job.count * pitch])
  }

  // Match the plan's flows to the rows that make and use each material.
  const links: Link[] = []
  const connect = (from: Trunk, to: Trunk, rate: number) => {
    const link: Link = { id: 'link-' + links.length, from, to, rate, z: 0 }
    from.left -= rate
    to.left -= rate
    from.links.push(link)
    to.links.push(link)
    links.push(link)
  }
  for (const flow of plan.flows) {
    let need = flow.rate
    for (const a of trunks)
      for (const b of trunks) {
        if (!a.supplies || b.supplies || a.item !== flow.item || b.item !== flow.item) continue
        if (a.step !== flow.from || b.step !== flow.to) continue
        const rate = Math.min(need, a.left, b.left)
        if (rate <= 1e-6) continue
        connect(a, b, rate)
        need -= rate
      }
  }
  const end = Math.max(edge[-1], edge[1]) + 4
  for (const t of [...trunks])
    if (t.supplies && t.left > 1e-5)
      connect(
        t,
        { ...t, id: 'output-' + t.id, x: end, supplies: false, taps: [], links: [], left: t.left },
        t.left,
      )

  // Give each link a lane. Links that do not overlap can share one.
  const lanes: number[] = []
  const span = (l: Link) => [Math.min(l.from.x, l.to.x), Math.max(l.from.x, l.to.x)]
  for (const l of links.toSorted((a, b) => span(a)[0] - span(b)[0] || span(a)[1] - span(b)[1])) {
    const [low, high] = span(l)
    let lane = lanes.findIndex((busy) => busy < low - eps)
    if (lane < 0) lane = lanes.length
    lanes[lane] = high
    l.z = lane
  }
  const middle = (lanes.length - 1) / 2,
    shift = (Math.max(1, lanes.length) * LANE) / 2 + 3
  for (const l of links) l.z = (l.z - middle) * LANE
  for (const m of placed) m.z += Math.sign(m.z) * shift
  for (const t of trunks)
    for (const tap of t.taps) {
      tap.at.z += t.side * shift
      tap.port.z += t.side * shift
    }

  // Emit a path. Belts climb by lift, pipes bend straight up and down.
  function emit(item: string, rate: number, from: string, to: string, path: Spot[]) {
    if (fluid(item)) {
      const points: Point[] = []
      for (const p of path) {
        if (p.over)
          for (const [i, x] of p.over.entries())
            points.push([x, i ? HIGH : LOW, p.z], [x, i ? LOW : HIGH, p.z])
        points.push([p.x, LOW, p.z])
      }
      add(item, rate, from, to, points, true)
      return
    }
    let points: Point[] = [],
      last = from
    for (const p of path) {
      if (p.over) {
        const [a, b] = p.over,
          heading = b > a ? 0 : 180
        const up = 'lift-' + serial++,
          down = 'lift-' + serial++
        const lift = (id: string, x: number, start: number, stop: number) =>
          lifts.push({
            id,
            item,
            rate,
            x,
            z: p.z,
            start,
            end: stop,
            input: heading,
            output: heading,
            fromFloor: 1,
            toFloor: 1,
            bridge: true,
          })
        add(item, rate, last, up, [...points, [a, LOW, p.z]])
        lift(up, a, LOW, HIGH)
        add(item, rate, up, down, [
          [a, HIGH, p.z],
          [b, HIGH, p.z],
        ])
        lift(down, b, HIGH, LOW)
        points = [[b, LOW, p.z]]
        last = down
      }
      points.push([p.x, LOW, p.z])
    }
    add(item, rate, last, to, points)
  }
  function add(item: string, rate: number, from: string, to: string, all: Point[], pipe = false) {
    const points = all.filter((p, i) => !i || p.some((v, j) => Math.abs(v - all[i - 1][j]) > 0.001))
    if (points.length > 1) lines.push({ item, rate, from, to, points, ...(pipe ? { pipe } : {}) })
  }
  const reversed = (path: Spot[]): Spot[] =>
    path.toReversed().map(({ x, z }, i, all) => {
      const over = i ? path[all.length - i].over : undefined
      return { x, z, ...(over ? { over: [over[1], over[0]] } : {}) }
    })

  // Collect a row from its far end toward the corridor, then branch into the
  // lanes. A row that is fed uses the same path in reverse.
  function build(t: Trunk) {
    const send = (rate: number, from: string, to: string, path: Spot[]) =>
      t.supplies ? emit(t.item, rate, from, to, path) : emit(t.item, rate, to, from, reversed(path))
    const node = (kind: Fitting['kind'], z: number) => {
      const id = kind + '-' + fittings.length + '-' + serial++
      if (!fluid(t.item))
        fittings.push({
          id,
          kind,
          x: t.x,
          y: LOW,
          z,
          heading: (t.supplies ? -t.side : t.side) > 0 ? 90 : 270,
          floor: 1,
        })
      return id
    }
    const [collect, divide] = t.supplies
      ? (['merger', 'splitter'] as const)
      : (['splitter', 'merger'] as const)
    let stub: Stub = { id: t.id, path: [] },
      rate = 0
    for (const tap of t.taps.toSorted((a, b) => (b.at.z - a.at.z) * t.side)) {
      const branch: Spot[] = [tap.port, { ...tap.at, x: t.x }]
      if (!stub.path.length) stub = { id: tap.id, path: branch }
      else {
        const id = node(collect, tap.at.z)
        send(rate, stub.id, id, [...stub.path, { x: t.x, z: tap.at.z }])
        send(tap.rate, tap.id, id, branch)
        stub = { id, path: [{ x: t.x, z: tap.at.z }] }
      }
      rate += tap.rate
    }
    const exits = t.links.toSorted((a, b) => (b.z - a.z) * t.side)
    for (const [i, link] of exits.entries()) {
      const at = { x: t.x, z: link.z }
      if (i < exits.length - 1) {
        const id = node(divide, link.z)
        send(rate, stub.id, id, [...stub.path, at])
        stub = { id, path: [at] }
      }
      const own = { id: stub.id, path: i < exits.length - 1 ? stub.path : [...stub.path, at] }
      if (t.supplies) link.start = own
      else link.end = own
      rate -= link.rate
    }
  }
  for (const t of trunks) build(t)
  for (const l of links) {
    const { from, to, z } = l
    const start = l.start!,
      stop = l.end ?? { id: to.id, path: [{ x: to.x, z }] }
    const [low, high] = span(l),
      dir = Math.sign(to.x - from.x)
    const crossed = trunks.some(
      (t) =>
        t.x > low + eps && t.x < high - eps && t.links.some((other) => (z - other.z) * t.side > -eps),
    )
    const [, ...rest] = reversed(stop.path)
    emit(l.from.item, l.rate, start.id, stop.id, [
      ...start.path,
      { x: to.x, z, ...(crossed ? { over: [from.x + dir * RISE, to.x - dir * RISE] } : {}) },
      ...rest,
    ])
  }

  // Cover everything with whole 8 m foundations, centered on the origin.
  const reach = (side: number) =>
    shift + Math.max(2, ...boxes.filter((b) => b[2] === side).map((b) => b[3]))
  const bounds = {
    x0: Math.min(0, ...boxes.map((b) => b[0])) - 1,
    x1: Math.max(...boxes.map((b) => b[1]), ...links.map((l) => span(l)[1])) + 1,
    z0: -reach(-1),
    z1: reach(1),
  }
  const width = Math.ceil((bounds.x1 - bounds.x0) / 8) * 8,
    depth = Math.ceil((bounds.z1 - bounds.z0) / 8) * 8
  const cx = (bounds.x0 + bounds.x1) / 2,
    cz = (bounds.z0 + bounds.z1) / 2
  const slabs: Floor[] = []
  for (let x = 4 - width / 2; x < width / 2; x += 8)
    for (let z = 4 - depth / 2; z < depth / 2; z += 8) slabs.push({ x, z, y: 0, w: 8, d: 8 })
  const move = <T extends { x: number; z: number }>(p: T): T => ({ ...p, x: p.x - cx, z: p.z - cz })
  return {
    physical: true,
    meters: 1,
    deckCount: 1,
    belt,
    width,
    depth,
    height: Math.max(height, HIGH + 2),
    grouped,
    slabs,
    machines: placed.map(move),
    fittings: fittings.map(move),
    junctions: fittings.map((f): Point => [f.x - cx, f.y, f.z - cz]),
    lifts: lifts.map(move),
    lines: lines.map((l) => ({
      ...l,
      points: l.points.map(([x, y, z]): Point => [x - cx, y, z - cz]),
    })),
  }
}
