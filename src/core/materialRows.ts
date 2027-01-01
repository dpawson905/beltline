import { belts, fmt, items, machines, type Amounts } from './catalog'
import type { Guide, Block, LayoutGuide } from './guide'
import { guideRouteSettings, type GuideSettings } from './guideConfig'
import type { Project } from './project'
import type { Step } from './plan'
import type { Deck } from './routing'
import { beltNetwork, type Port, type Position, type Socket } from './beltNetwork'

// Offsets from the center of a building's clearance box, facing east.
// Inputs on the south side go on the outside of the manifold. This lets
// the last machine in each row turn directly into all of its ports.
type Sketch = Pick<Guide, 'config' | 'active'>
type Spec = { entry: number; offsets: number[]; exit: number; side: number }
const sockets: Record<string, Spec> = {
  Build_SmelterMk1_C: { entry: 3, offsets: [0], exit: 2, side: 0 },
  Build_ConstructorMk1_C: { entry: 3, offsets: [0], exit: 3, side: 0 },
  Build_FoundryMk1_C: { entry: 2.5, offsets: [2, -2], exit: 2.5, side: 2 },
  Build_AssemblerMk1_C: { entry: 5.5, offsets: [2, -2], exit: 5.5, side: 0 },
  Build_ManufacturerMk1_C: { entry: 7.75, offsets: [6, 2, -2, -6], exit: 9, side: 0 },
  Build_Converter_C: { entry: 6.8, offsets: [2, -2], exit: 6.6, side: -2 },
  Build_HadronCollider_C: { entry: 10.5, offsets: [-11.5, -15.5], exit: 11.6, side: -13.5 },
}
type End = { at: Port; turn?: Position }
type Terminal = {
  owner: string
  floor: number
  item: string
  x: number
  rate: number
  left: number
  supplies: boolean
  north: boolean
  end?: End
}
type Job = {
  dir: number
  id: string
  b: Block
  t: Step
  spec: Spec
  count: number
  x: number
  pitch: number
  inputs: Terminal[]
  out: Terminal
}
type Pair = { a: Terminal; b: Terminal; rate: number }
type Connection = Pair & { z: number; raised: boolean; from?: End; to?: End }
const eps = 0.00001
const tiles = (n: number) => Math.ceil(n / 8) * 8
const sum = (arr: number[]) => arr.reduce((n, m) => n + m, 0)
function terminal(
  owner: string,
  floor: number,
  item: string,
  x: number,
  rate: number,
  supplies: boolean,
  north = false,
): Terminal {
  return { owner, floor, item, x, rate, left: rate, supplies, north }
}

// Balance within each build block first. Respect the guide's transfers
// between blocks, so starter branches stay independent even with equal
// products. External inputs/outputs terminate at a deliberate boundary.
function match(g: Sketch, jobs: Job[]) {
  const rows = jobs.flatMap((j) => [j.out, ...j.inputs])
  const links: Pair[] = []
  const connect = (a: Terminal, b: Terminal, amount: number) => {
    const rate = Math.min(a.left, b.left, amount)
    if (rate <= eps) return 0
    links.push({ a, b, rate })
    a.left -= rate
    b.left -= rate
    return rate
  }
  for (const owner of g.active.blocks)
    if (owner.region === 'source') {
      for (const [id, v] of Object.entries(owner.outputs))
        rows.push(terminal(owner.id, owner.floor, id, -1, v * owner.repeat, true, true))
    }
  for (const j of jobs)
    for (const input of j.inputs) {
      for (const source of rows)
        if (source.supplies && source.owner === input.owner && source.item === input.item)
          connect(source, input, input.rate)
    }
  for (const l of g.active.flows) {
    let total = l.rate
    for (const a of rows)
      if (a.supplies && a.item === l.item && a.owner === l.from) {
        for (const b of rows)
          if (!b.supplies && b.item === l.item && b.owner === l.to) total -= connect(a, b, total)
      }
    if (total > eps) return
  }
  const exports: Amounts = {}
  for (const t of rows)
    if (t.left > eps) {
      if (!t.supplies) return
      exports[t.item] = (exports[t.item] ?? 0) + t.left
      connect(t, terminal('output', t.floor, t.item, -1, t.left, false, true), t.left)
    }
  for (const [id, amount] of Object.entries(g.active.outputs))
    if (Math.abs((exports[id] ?? 0) - amount) > eps) return
  return links
}

// Reserve 8 m columns along the north edge. Prefer a straight drop into
// a row. A column shared by unrelated machines is never a direct drop.
function arrange(links: Pair[], jobs: Job[]) {
  const all = jobs.flatMap((j) => [j.out, ...j.inputs])
  const degree = new Map<Terminal, number>()
  for (const { a, b } of links) for (const node of [a, b]) degree.set(node, (degree.get(node) ?? 0) + 1)
  const occupied = new Map<number, Set<number>>()
  const reserved = (floor: number) => {
    if (!occupied.has(floor)) occupied.set(floor, new Set())
    return occupied.get(floor)!
  }
  const channels: Connection[] = []
  const shafts: { from: Terminal; to: Terminal; rate: number; direct?: Terminal }[] = []
  function available(col: number, a: Terminal, b: Terminal) {
    for (let f = Math.min(a.floor, b.floor); f <= Math.max(a.floor, b.floor); f++)
      if (reserved(f).has(col)) return false
    return !all.some(
      (v) =>
        (v.floor === a.floor || v.floor === b.floor) &&
        v.x === col &&
        ((v !== a && v !== b) || degree.get(v) !== 1),
    )
  }
  const choose = (a: Terminal, b: Terminal) => {
    const choices = [a.x, b.x].filter((x) => x >= 0)
    const mid = choices.length ? sum(choices) / choices.length : 4
    for (let n = 0; n < all.length + links.length + 8; n++) choices.push(n * 8 + 4)
    const possible = choices.filter((x) => available(x, a, b))
    const score = (x: number) => Math.abs(x - mid) - (x === a.x || x === b.x ? 10000 : 0) + x * 0.04
    return possible.sort((x, y) => score(x) - score(y))[0]
  }
  function connect(a: Terminal, b: Terminal, rate: number) {
    channels.push({ a, b, rate, z: 0, raised: false })
  }
  // Place shafts before the docks to avoid reserving the best landing
  // slots for sources which can move to either end of a row.
  for (const { a, b, rate } of links) {
    if (a.floor === b.floor) {
      connect(a, b, rate)
      continue
    }
    const col = choose(a, b)
    if (col === undefined) return
    const from = terminal('lift', a.floor, a.item, col, rate, false, true)
    const to = terminal('lift', b.floor, b.item, col, rate, true, true)
    const direct = a.north && degree.get(a) === 1 ? a : undefined
    const low = Math.min(a.floor, b.floor),
      high = Math.max(a.floor, b.floor)
    for (let i = low; i <= high; i++) reserved(i).add(col)
    shafts.push({ from, to, rate, direct })
    if (!direct) connect(a, from, rate)
    connect(to, b, rate)
  }
  for (const { a, b } of channels)
    for (const [node, next] of [
      [a, b],
      [b, a],
    ]) {
      if (node.x >= 0) continue
      const col = choose(node, next)
      if (col === undefined) return
      node.x = col
      reserved(node.floor).add(col)
    }
  const width = tiles(
    Math.max(...all.map((j) => j.x + 4), ...channels.map((c) => Math.max(c.a.x, c.b.x) + 4)),
  )
  // Color non-overlapping horizontal spans into common lanes. Every
  // vertical trunk ends at its own farthest tap. Only bridge an actual
  // crossing, never a decorative overpass.
  let space = 0
  const floors = new Set(channels.map((c) => c.a.floor))
  for (const floor of floors) {
    const layer = channels.filter((c) => c.a.floor === floor)
    const spans = layer
      .filter((c) => c.a.x !== c.b.x)
      .map((c) => ({ c, lo: Math.min(c.a.x, c.b.x), hi: Math.max(c.a.x, c.b.x) }))
    const lanes: number[] = []
    for (const { c, lo, hi } of spans.sort((a, b) => a.lo - b.lo || a.hi - b.hi)) {
      let index = lanes.findIndex((end) => end < lo)
      if (index < 0) index = lanes.length
      lanes[index] = hi
      c.z = 4 + index * 8
    }
    for (const { c, lo, hi } of spans) {
      c.raised = layer.some((l) =>
        [l.a, l.b].some(
          (t) => t.x > lo && t.x < hi && (l.z === 0 || (t.north ? l.z >= c.z : l.z <= c.z)),
        ),
      )
    }
    space = Math.max(space, lanes.length * 8)
  }
  return { width, space, channels, shafts }
}

type Network = ReturnType<typeof beltNetwork>
function bridge(
  net: Network,
  id: string,
  item: string,
  rate: number,
  x: number,
  endX: number,
  z: number,
  floor: number,
) {
  const dir = endX > x ? 0 : 180
  const up = net.port(id + '-up', x, z, floor),
    down = net.port(id + '-down', endX, z, floor, 4)
  const high = net.lift(up, item, rate, floor, dir, dir, 4)
  net.belt(high, down, item, rate)
  const low = net.lift(down, item, rate, floor, dir, dir)
  return { up, low }
}
function buildRow(net: Network, job: Job, space: number) {
  const { id, b, t, spec, count, x, pitch, inputs, out, dir } = job
  const floor = b.floor
  const units = Array.from({ length: count }, (_, i) => {
    const z = space + (i + 0.5) * pitch
    const code = id + '-' + (i + 1)
    net.machines.push({
      id: code,
      blockId: b.id,
      item: t.item,
      type: t.machine!,
      x,
      z,
      floor,
      y: net.port(code, x, z, floor).y - 1,
      yaw: dir === 1 ? 0 : 180,
    })
    return (offset: number, side: number, rate: number): Socket => ({
      ...net.port(code, x + offset * dir, z + side, floor),
      rate: rate / count,
    })
  })
  function row(name: string, t: Terminal, ports: Socket[]) {
    const first = ports[0]
    if (ports.length === 1) {
      t.end = { at: first, turn: [t.x, first.z] }
      return
    }
    const tap = net.fitting(
      net.port(name + '-head', t.x, first.z, floor),
      t.supplies ? 'merger' : 'splitter',
      t.supplies ? 270 : 90,
    )
    net.row(name, t.item, tap, ports.slice(1), !t.supplies)
    if (t.supplies) net.belt(first, tap, t.item, first.rate)
    else net.belt(tap, first, t.item, first.rate)
    t.end = { at: tap }
  }
  for (const [i, input] of inputs.entries()) {
    const name = id + '-in-' + i
    const targets = units.map((socket, k) => {
      const p = socket(
        -spec.entry,
        dir > 0 ? spec.offsets[i] : -spec.offsets[spec.offsets.length - 1 - i],
        input.rate,
      )
      if (i === inputs.length - 1 || k === units.length - 1) return p
      const { up, low } = bridge(
        net,
        name + '-' + k,
        input.item,
        p.rate,
        input.x + 4 * dir,
        inputs.at(-1)!.x + 4 * dir,
        p.z,
        floor,
      )
      net.belt(low, p, input.item, p.rate)
      return { ...up, rate: p.rate }
    })
    row(name, input, targets)
  }
  row(
    id + '-out',
    out,
    units.map((socket) => socket(spec.exit, spec.side * dir, out.rate)),
  )
}

const turns = (e: End) => (e.turn ? [e.turn] : [])
function connectRows(net: Network, channels: Connection[]) {
  const terminals = new Set(channels.flatMap((c) => [c.a, c.b]))
  let tap = 0
  for (const t of terminals) {
    const edges = channels
      .filter((c) => c.a === t || c.b === t)
      .sort((a, b) => (!a.z ? 1 : !b.z ? -1 : t.north ? a.z - b.z : b.z - a.z))
    let prev: End = t.end ?? { at: net.port(t.owner, t.x, -1, t.floor) }
    let remaining = t.rate
    for (const [i, c] of edges.entries()) {
      let here = prev
      if (i < edges.length - 1) {
        const junction = net.fitting(
          net.port('branch-' + ++tap, t.x, c.z, t.floor),
          t.supplies ? 'splitter' : 'merger',
          t.north === t.supplies ? 90 : 270,
        )
        if (t.supplies) net.belt(prev.at, junction, t.item, remaining, ...turns(prev))
        else net.belt(junction, prev.at, t.item, remaining, ...turns(prev))
        here = { at: junction }
      }
      if (t.supplies) c.from = here
      else c.to = here
      remaining -= c.rate
      prev = here
    }
  }
  for (const [index, c] of channels.entries()) {
    const { a, b, z, rate } = c
    const from = c.from!,
      to = c.to!
    const x = a.x,
      v = b.x,
      sign = Math.sign(v - x)
    if (!z) {
      net.belt(from.at, to.at, a.item, rate, ...turns(from), ...turns(to))
    } else if (!c.raised) {
      net.belt(from.at, to.at, a.item, rate, ...turns(from), [x, z], [v, z], ...turns(to))
    } else {
      const { up, low } = bridge(
        net,
        'cross-' + index,
        a.item,
        rate,
        x + 4 * sign,
        v - 4 * sign,
        z,
        a.floor,
      )
      net.belt(from.at, up, a.item, rate, ...turns(from), [x, z])
      net.belt(low, to.at, a.item, rate, [v, z], ...turns(to))
    }
  }
}

// Compare a direct cascading line with mirrored banks of machines. The
// comparison uses the actual corridor and shaft space of each candidate.
function packRows(g: Sketch, jobs: Job[], longest: number) {
  let best: (NonNullable<ReturnType<typeof arrange>> & { rows: Job[]; cost: number }) | undefined
  let score = Infinity
  function trial(rows: Job[]) {
    const links = match(g, rows)
    if (!links) return
    const a = arrange(links, rows)
    if (!a || a.shafts.length > 80) return
    const area = a.width * tiles(longest + a.space),
      effort = sum(a.channels.map((c) => Math.abs(c.a.x - c.b.x) + (c.raised ? 80 : 0)))
    if (area * g.active.floors > 4200 * 64) return
    const cost = area + effort * 1.6
    if (cost < score) {
      score = cost
      best = { ...a, rows, cost }
    }
  }
  const copy = () =>
    jobs.map((j) => ({ ...j, inputs: j.inputs.map((input) => ({ ...input })), out: { ...j.out } }))
  const floors = g.active.floors
  if (
    jobs.length <= 4 &&
    jobs.every((j) => j.inputs.length === 1 && machines[j.t.machine!].size[1] <= 10) &&
    new Set(jobs.map((j) => j.b.floor)).size === jobs.length
  ) {
    const slots = jobs.length === 1 ? [4, 20] : [4, 28, 8, 24, 4]
    const rows = copy()
    for (const [i, job] of rows.entries()) {
      job.inputs[0].x = slots[i]
      job.out.x = slots[i + 1]
      job.x = (slots[i] + slots[i + 1]) / 2
      job.dir = Math.sign(slots[i + 1] - slots[i])
    }
    trial(rows)
    if (best && best.space === 0) return best
  }
  const widths = Array.from({ length: floors }, (_, i) =>
    Math.max(...jobs.filter((j) => j.b.floor === i + 1).map((j) => j.out.x + 4), 0),
  )
  const width = Math.max(...widths)
  for (const form of [0, 1, 2, 3, 4]) {
    if (form && jobs.length > 34 && form !== 1) continue
    const rows = copy()
    for (const job of rows) {
      const k = job.b.floor - 1
      const flip = form === 1 ? k % 2 === 1 : form === 2 ? k % 2 === 0 : form === 3 && k % 2 === 1
      const offset = form >= 3 ? Math.floor((width - widths[k]) / 16) * 8 : 0
      const shift = (v: number) => offset + (flip ? widths[k] - v : v)
      job.x = shift(job.x)
      job.out.x = shift(job.out.x)
      for (const t of job.inputs) t.x = shift(t.x)
      job.dir = flip ? -1 : 1
    }
    trial(rows)
  }
  return best
}

function sketch(g: Sketch, compact = true) {
  const a = g.active
  if (a.fit || a.fitProblem || a.count > 250 || !a.count) return
  const jobs: Job[] = []
  const gap = Math.max(2, Math.ceil(g.config.gap))
  const nextX = new Map<number, number>()
  let longest = 0
  for (const b of a.blocks)
    if (b.region !== 'source')
      for (const t of b.steps) {
        const spec = t.machine ? sockets[t.machine] : undefined
        if (
          !spec ||
          !t.machine ||
          !t.count ||
          Object.keys(t.inputs).length > spec.offsets.length ||
          !Object.keys(t.inputs).length ||
          Object.keys(t.outputs).length !== 1 ||
          !t.outputs[t.item] ||
          Object.keys({ ...t.inputs, ...t.outputs }).some((k) => items[k].fluid)
        )
          return
        const count = t.count * b.repeat
        const offset = nextX.get(b.floor) ?? 4
        const inputs = Object.entries(t.inputs).map(([item, n], i) =>
          terminal(b.id, b.floor, item, offset + i * 8, n * b.repeat, false),
        )
        const [w, d] = machines[t.machine].size
        // Leave space for the machine and two four-metre junctions.
        // A second feed needs extra room for its raised return lift.
        const margin = Math.max(compact ? 3 : 4, gap)
        const approach = inputs.length > 1 && count > 1 ? Math.max(8, margin) : margin
        const inner = inputs.at(-1)!.x
        const ox = inner + tiles(d + approach + margin)
        const x = compact ? (inner + ox + approach - margin) / 2 : inner + approach + d / 2
        const out = terminal(b.id, b.floor, t.item, ox, t.outputs[t.item] * b.repeat, true)
        if ([out, ...inputs].some((t) => t.rate > belts.at(-1)! + eps)) return
        const pitch = Math.ceil(w + gap)
        nextX.set(b.floor, ox + 8)
        jobs.push({ dir: 1, id: 'row-' + (jobs.length + 1), b, t, count, spec, x, pitch, inputs, out })
        longest = Math.max(longest, count * pitch)
      }
  if (!jobs.length) return
  const layout = packRows(g, jobs, longest)
  if (!layout) return
  return { ...layout, depth: tiles(longest + layout.space) }
}

function chooseSketch(g: Sketch) {
  const a = sketch(g)
  if (a && a.space === 0) return a
  const b = sketch(g, false)
  return !b || (a && a.cost <= b.cost) ? a : b
}

export function materialRows(project: Pick<Project, 'route'>, g: Sketch) {
  const a = g.active,
    layout = chooseSketch(g)
  if (!layout) return
  const { width, depth, space, channels, shafts } = layout
  const settings = guideRouteSettings(g.config, project.route)
  const decks: Deck[] = a.floorHeights.map((y, i) => ({
    floor: i + 1,
    name: a.blocks.some((b) => b.floor === i + 1 && b.roof)
      ? 'Open roof'
      : i === 0
        ? 'Ground floor'
        : 'Production',
    width,
    depth,
    x: 0,
    z: 0,
    y,
  }))
  const net = beltNetwork(decks, {
    ...settings,
    stack: a.floors > 1,
    distribution: 'manifold',
    bridge: false,
  })
  for (const job of layout.rows) buildRow(net, job, space)
  for (const [i, { from, to, rate, direct }] of shafts.entries()) {
    const inlet = net.port('transfer-' + (i + 1), from.x, -3, from.floor)
    if (direct) net.belt(net.port(direct.owner, from.x, -9, from.floor), inlet, from.item, rate)
    const exit = net.lift(inlet, from.item, rate, to.floor, direct ? 90 : 270, 90)
    from.end = { at: inlet }
    to.end = { at: exit }
  }
  connectRows(net, channels)
  const over = net.lifts.filter((l) => l.bridge).length / 2
  const route = net.finish([
    'Bring the external inputs to the north edge. Each row takes a feed from its splitter manifold and merges its outputs.',
    over
      ? fmt(over) +
        ' raised ' +
        (over === 1 ? 'crossing' : 'crossings') +
        ' keep intersecting belts 4 m apart.'
      : 'The belt lanes stay at floor height.',
    'Keep the roof clear. Add power, belt supports and extra segments for long runs in game. Check the available belt tiers.',
  ])
  route.settings.bridge = over > 0
  return route
}

// With only a few floors, putting every early production step together
// can leave the other decks nearly empty. Try contiguous batches and
// width-balanced rows. Score each trial with its actual belts and shafts.
export function balanceRows(
  base: LayoutGuide,
  config: GuideSettings,
  rebuild: (blocks: Block[]) => LayoutGuide,
) {
  const inside = base.blocks.filter((b) => !b.roof && b.region !== 'source')
  const levels = base.floors - Number(base.blocks.some((b) => b.roof))
  if (
    levels < 2 ||
    inside.length <= levels ||
    inside.length > 18 ||
    base.count > 250 ||
    base.blocks.some((b) =>
      b.steps.some(
        (t) =>
          !!t.recipe &&
          (!t.machine ||
            !sockets[t.machine] ||
            Object.keys({ ...t.inputs, ...t.outputs }).some((k) => items[k].fluid)),
      ),
    )
  )
    return base
  const width = (b: Block) =>
    sum(
      b.steps.map(
        (t) =>
          16 +
          8 * Object.keys(t.inputs).length +
          (t.machine && machines[t.machine].size[1] > 10 ? 16 : 0),
      ),
    )
  const order = inside.toReversed()
  const seen = new Set<string>()
  let best = base,
    least = Infinity
  function trial(assignment: Map<string, number>) {
    const key = inside.map((b) => assignment.get(b.id) ?? b.floor).join(',')
    if (seen.has(key)) return
    seen.add(key)
    const active = assignment.size
      ? rebuild(base.blocks.map((b) => ({ ...b, rank: 0, floor: assignment.get(b.id) ?? b.floor })))
      : base
    const layout = sketch({ config, active })
    if (!layout) return
    const cost = layout.cost + layout.shafts.length * 25
    if (cost < least) {
      least = cost
      best = active
    }
  }
  trial(new Map())
  const byRank = order.toSorted((a, b) => b.rank - a.rank || width(b) - width(a))
  const heavy = order.toSorted((a, b) => width(b) - width(a) || b.rank - a.rank)
  for (const set of [order, byRank, heavy]) {
    const floor = new Map<string, number>(),
      load = Array<number>(levels).fill(0)
    for (const b of [order[0], ...set.filter((b) => b !== order[0])]) {
      const i = load.indexOf(Math.min(...load))
      floor.set(b.id, i + 1)
      load[i] += width(b)
    }
    trial(floor)
  }
  for (const set of [order, byRank]) {
    for (const extra of [false, true]) {
      const floor = new Map<string, number>()
      let n = 0
      for (let i = 1; i <= levels; i++) {
        const m = (set.length - n) / (levels - i + 1)
        const count = extra ? Math.ceil(m) : Math.floor(m)
        for (let j = 0; j < count; j++) floor.set(set[n++].id, i)
      }
      trial(floor)
    }
  }
  return best
}
