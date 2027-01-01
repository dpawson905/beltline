import { DEFAULT_ITEM, IRON_ORE, byRecipe, times, primary, type Amounts } from './catalog.ts'
import { ROUTING, pathLength, type Route, type RoutePoint, type Run } from './routing.ts'
import type { Batch, TowerMode } from './nativeRows.ts'
import type { World } from '../world/data.ts'
import { ventReport } from '../world/exhaust.ts'

// A complete alternative to laying out separate rows. It applies only to
// the vanilla 60 -> 5 line, without shards, loops or external intermediates.
const loads: Amounts = {
  Recipe_IngotIron_C: 200,
  Recipe_IronPlate_C: 150,
  Recipe_IronRod_C: 100,
  Recipe_Screw_C: 150,
  Recipe_IronPlateReinforced_C: 100,
}
export function supportsTower(batches: Batch[]) {
  return compatible(loads, batches)
}
export function supportsStarter(batches: Batch[]) {
  return compatible(
    {
      Recipe_IngotIron_C: 200,
      Recipe_IronPlate_C: 200 / 3,
      Recipe_IronRod_C: 800 / 3,
      Recipe_Screw_C: 200,
    },
    batches,
  )
}
export function towerOption(
  batches: Batch[],
  preferred: 'balanced' | 'manifold',
): TowerMode | undefined {
  if (supportsStarter(batches)) return 'starter'
  if (!supportsTower(batches)) return
  const total = batches.filter((b) => b.recipe === 'Recipe_IngotIron_C').reduce((n, b) => n + b.count, 0)
  return total >= 3 ? 'dedicated' : preferred
}
function compatible(required: Amounts, batches: Batch[]) {
  const wanted = { ...required }
  for (const b of batches) {
    if (b.boost !== 1 || !Object.hasOwn(wanted, b.recipe)) return false
    wanted[b.recipe] -= b.clock * b.count
  }
  return Object.values(wanted).every((n) => Math.abs(n) < 0.001)
}

export type Flow = { item: string; rate: number }
// Replay the steady state through the actual saved components. Requiring all
// paths to be visited catches reversed/disconnected ends and isolated loops.
export function checkTower(world: World, mode: TowerMode) {
  const starter = mode === 'starter',
    dedicated = mode === 'dedicated'
  const fail = (why: string): never => {
    throw new Error('Tower validation failed · ' + why)
  }
  const parts = new Map(world.places.filter((p) => p.kind !== 'power').map((p) => [p.id, p]))
  const paths = new Map(world.paths.map((p) => [p.id, p]))
  const flows = new Map<string, Flow>()
  const before = new Map<string, string[]>(),
    after = new Map<string, string[]>()
  for (const [a, b] of world.links) {
    before.set(b, [...(before.get(b) ?? []), a])
    after.set(a, [...(after.get(a) ?? []), b])
  }
  const start = world.paths.filter((p) => !before.has(p.id)),
    end = world.paths.filter((p) => !after.has(p.id))
  const outputs = starter
    ? [
        { x: -5, y: -20, item: 'Desc_IronPlate_C', rate: 40 / 3 },
        { x: -10, y: -20, item: 'Desc_IronRod_C', rate: 20 },
        { x: 10, y: 20, item: 'Desc_IronScrew_C', rate: 80 },
      ]
    : [{ x: -7, y: -20, item: DEFAULT_ITEM, rate: 5 }]
  if (
    start.length !== 1 ||
    end.length !== outputs.length ||
    Math.hypot(start[0].points[0][0], start[0].points[0][1] + 20) > 0.001
  )
    fail('outside connections')
  const active = [start[0].id]
  const seen = new Set<string>()
  while (active.length) {
    const id = active.shift()!
    const parents = before.get(id) ?? [],
      children = after.get(id) ?? []
    if (seen.has(id) || parents.some((p) => !seen.has(p))) continue
    seen.add(id)
    const path = paths.get(id),
      p = parts.get(id)
    const incoming = parents.map((k) => flows.get(k)!)
    const feed = incoming[0] ?? { item: IRON_ORE, rate: 60 }
    let flow = feed
    if (path) {
      if (parents.length > 1 || children.length > 1 || path.kind !== 'belt') fail('belt connections')
      const prev = parts.get(parents[0])
      if (
        mode === 'manifold' &&
        prev?.type.includes('Splitter') &&
        prev.at[2] === 26 &&
        prev.at[1] === 14
      ) {
        // The rod side backs up after filling its buffer.
        flow = { item: feed.item, rate: path.points[0][0] < 0 ? 45 : 15 }
      }
      if (dedicated && prev?.type.includes('Splitter') && feed.item === IRON_ORE) {
        flow = { item: IRON_ORE, rate: path.points[0][0] > 0.5 ? 15 : 22.5 }
      }
      if (!path.capacity || flow.rate > path.capacity + 0.001) fail('under-capacity belt')
    } else if (p?.kind === 'machine') {
      const r = byRecipe.get(p.recipe ?? '') ?? fail('unset recipe')
      if (
        p.type !== r.machine ||
        p.paused ||
        p.boost !== 1 ||
        p.powerCables !== 1 ||
        children.length !== 1
      )
        fail('machine or power')
      const need = times(r.inputs, (p.clock * 0.6) / r.seconds)
      for (const f of incoming) need[f.item] -= f.rate
      if (Object.values(need).some((n) => !Number.isFinite(n) || Math.abs(n) > 0.001))
        fail('incorrect rates for ' + r.name)
      const item = primary(r)
      flow = { item, rate: (r.outputs[item] * p.clock * 0.6) / r.seconds }
    } else if (p?.type.includes('Splitter')) {
      if (
        children.length !== ((starter || dedicated) && feed.item === IRON_ORE ? 3 : 2) ||
        parents.length !== 1
      )
        fail('splitter')
      flow = { item: feed.item, rate: feed.rate / children.length }
    } else if (p?.type.includes('Merger')) {
      if (children.length !== 1 || parents.length !== 2 || incoming.some((f) => f.item !== feed.item))
        fail('merger')
      flow = { item: feed.item, rate: incoming.reduce((n, f) => n + f.rate, 0) }
    } else fail('unexpected fitting')
    flows.set(id, flow)
    active.push(...children)
  }
  if (seen.size !== parts.size + paths.size) fail('unreachable parts')
  for (const p of parts.values())
    if (p.type.includes('Splitter')) {
      const inlet = flows.get(before.get(p.id)![0])!
      const output = after.get(p.id)!.reduce((sum, id) => sum + flows.get(id)!.rate, 0)
      if (Math.abs(inlet.rate - output) > 0.001) fail('splitter balance')
    }
  // Every deck should be one edge-connected set of foundations. No
  // unsupported islands separated by corner-touching shaft openings.
  for (const z of [1, 13, 25]) {
    const tiles = new Set(world.bases.filter((t) => Math.abs(t[2] - z) < 1).map(([x, y]) => x + ',' + y))
    if (!tiles.size) fail('missing floor')
    const adjacent = new Set([tiles.values().next().value!])
    for (const tile of adjacent) {
      const [x, y] = tile.split(',').map(Number)
      for (const [a, b] of [
        [8, 0],
        [-8, 0],
        [0, 8],
        [0, -8],
      ]) {
        const near = x + a + ',' + (y + b)
        if (tiles.has(near)) adjacent.add(near)
      }
    }
    if (adjacent.size !== tiles.size) fail('isolated foundation')
  }
  for (const expected of outputs) {
    const at = end.find((p) => {
      const [x, y, z] = p.points.at(-1)!
      return Math.hypot(x - expected.x, y - expected.y, z - 2) < 0.001
    })
    const exit = at && flows.get(at.id)
    if (exit?.item !== expected.item || Math.abs(exit.rate - expected.rate) > 0.001)
      fail('incorrect output for ' + expected.item)
  }
  const lifts = world.paths.filter((p) => p.lift)
  const machines = world.places.filter((p) => p.kind === 'machine')
  if (
    world.dimensions?.join(',') !== '40,40,40' ||
    lifts.length !== (starter ? 6 : 5) ||
    world.bases.length !== 65 ||
    machines.length !== (starter ? 10 : dedicated ? 9 : 8) ||
    !(starter ? supportsStarter : supportsTower)(
      machines.map((p) => ({ recipe: p.recipe!, clock: p.clock, count: 1, boost: p.boost })),
    )
  )
    fail('incorrect layout')
  for (const l of lifts) {
    const [[x, y, h], last] = l.points
    if (
      world.bases.some(
        ([a, b, c]) =>
          Math.abs(a - x) < 5 &&
          Math.abs(b - y) < 5 &&
          Math.min(h, last[2]) < c &&
          Math.max(h, last[2]) > c,
      )
    )
      fail('shaft intersects deck')
  }
  const vents = ventReport(world)
  if (
    vents.size !== (starter || dedicated ? 3 : 2) ||
    [...vents.values()].some((v) => v.blocked || v.locations[0][2] < 25)
  )
    fail('covered roof')
  const grid = world.places.find((p) => p.kind === 'power' && p.at[0] === -14 && p.at[1] === 10)
  if (!grid || !grid.powerCables || grid.powerCables >= 4) throw new Error('No open power connection')
  const poles = world.places.filter((p) => p.kind === 'power')
  for (const pole of poles) {
    const [x, y, z] = pole.at
    if (
      !world.bases.some(
        ([a, b, c]) => Math.abs(c + 0.5 - z) < 0.01 && Math.abs(a - x) <= 4 && Math.abs(b - y) <= 4,
      )
    )
      fail('unsupported power pole ' + [x, y, z])
  }
  // All inter-deck leads connect two Mk.1 pole sockets, 7 m above their
  // foundations. Test the line at both slab faces and across its thickness.
  for (const w of world.wires ?? []) {
    const [x, y, z] = w.from.at,
      [a, b, c] = w.to.at
    if (Math.abs(c - z) < 1) continue
    if (![w.from, w.to].every((p) => p.type === 'Build_PowerPoleMk1_C')) fail('inter-floor wire')
    for (const [fx, fy, fz] of world.bases) {
      const t0 = (fz - 0.5 - z - 7) / (c - z),
        t1 = (fz + 0.5 - z - 7) / (c - z)
      if (Math.max(t0, t1) < 0 || Math.min(t0, t1) > 1) continue
      const clip = (v: number, delta: number) => {
        if (!delta) return Math.abs(v) < 4 ? [-Infinity, Infinity] : [Infinity, -Infinity]
        const first = (-4 - v) / delta,
          last = (4 - v) / delta
        return [Math.min(first, last), Math.max(first, last)]
      }
      const [x0, x1] = clip(x - fx, a - x),
        [y0, y1] = clip(y - fy, b - y)
      if (Math.max(0, Math.min(t0, t1), x0, y0) < Math.min(1, Math.max(t0, t1), x1, y1))
        fail('wire crosses foundation')
    }
  }
  const powered = new Set([grid.id])
  for (let i = 0; i < world.places.length; i++)
    for (const w of world.wires ?? []) {
      if (powered.has(w.from.id) || powered.has(w.to.id)) {
        powered.add(w.from.id)
        powered.add(w.to.id)
      }
    }
  if (machines.some((m) => !powered.has(m.id))) fail('isolated circuit')
  return flows
}

// Turn read-back data into the same floor drawing format as the hand plans.
// Joined straight and quarter-turn belt actors form one continuous run.
export function towerRoute(w: World, distribution: TowerMode) {
  const starter = distribution === 'starter'
  const flows = checkTower(w, distribution)
  const level = (z: number) => 1 + Math.floor(z / 12)
  const degrees = (r: number) => ((Math.round((r * 180) / Math.PI) % 360) + 360) % 360
  const clocks: Amounts = {}
  const route: Route = {
    decks: (starter
      ? ['Plates and screws', 'Rods for storage and screws', 'Open roof']
      : ['Screws and assembly', 'Plates and rods', 'Open roof']
    ).map((name, i) => {
      const holes: { x: number; z: number }[] = []
      for (let x = -16; x <= 16; x += 8)
        for (let z = -16; z <= 16; z += 8) {
          if (!w.bases.some((b) => b[0] === x && b[1] === z && level(b[2]) === i + 1))
            holes.push({ x, z })
        }
      const poles = w.places
        .filter((p) => p.kind === 'power' && level(p.at[2]) === i + 1)
        .map(({ at: [x, z] }) => ({ x, z, feed: i === 0 && x === -14 && z === 10 }))
      return { floor: i + 1, x: -20, z: -20, width: 40, depth: 40, name, y: i * 12, holes, poles }
    }),
    settings: {
      ...ROUTING,
      bridge: false,
      distribution: distribution === 'balanced' || starter ? 'balanced' : 'manifold',
    },
    footprint: 1600,
    tiles: w.bases.length,
    minTier: starter ? 2 : 1,
    machines: [],
    fittings: [],
    lifts: [],
    runs: [],
    beltMeters: 0,
    liftMeters: 0,
    notes: [
      'Gray squares are open shafts or gaps. Gold dots mark poles. Connect power at the gold ring on F1.',
      distribution === 'dedicated'
        ? 'Allow the 50% smelter to back up. The other two need 22.5 ore/min each.'
        : starter
          ? 'Use a Mk.2 belt for the 80/min screw connection on the opposite edge. Keep all three outputs moving.'
          : distribution === 'balanced'
            ? 'The roof splits one smelter output in half.'
            : 'Fill the rod branch before checking plate throughput.',
    ],
  }
  const byDeck = w.places.toSorted((a, b) => a.at[2] - b.at[2] || a.at[0] - b.at[0])
  for (const p of byDeck) {
    if (p.kind === 'power') continue
    const [x, z, y] = p.at,
      base = { id: p.id, x, z, y: y - 1, floor: level(y) }
    if (p.kind === 'machine') {
      clocks[p.id] = p.clock
      route.machines.push({
        ...base,
        item: flows.get(p.id)!.item,
        type: p.type,
        yaw: (degrees(p.yaw) + 90) % 360,
      })
    } else if (p.kind === 'logistics') {
      route.fittings.push({
        ...base,
        kind: p.type.includes('Merger') ? 'merger' : 'splitter',
        heading: degrees(p.yaw),
      })
    }
  }
  const first = new Map(w.links.map(([a, b]) => [b, a]))
  const next = new Map(w.links)
  const sections = new Map(w.paths.filter((p) => !p.lift).map((p) => [p.id, p]))
  const mm = (n: number) => Math.round(n * 1000) / 1000
  const point = ([x, y, z]: number[]): RoutePoint => [mm(x), mm(z - 1), mm(y)]
  // Keep all curved samples and only the ends of a straight section.
  const waypoints = (points: RoutePoint[]) =>
    points.filter(([x, y, z], i) => {
      if (!i || i === points.length - 1) return true
      const [a, h, b] = points[i - 1],
        [c, k, d] = points[i + 1]
      return y !== h || y !== k || Math.abs((x - a) * (d - z) - (z - b) * (c - x)) > 0.00001
    })
  for (const p of w.paths) {
    const flow = flows.get(p.id)!
    if (p.lift) {
      const [[x, z, a], [, , b]] = p.points
      route.lifts.push({
        id: p.id,
        tier: 1,
        ...flow,
        x,
        z,
        start: a - 1,
        end: b - 1,
        fromFloor: level(a),
        toFloor: level(b),
        bridge: false,
        input: p.lift.input,
        output: p.lift.output,
      })
      route.liftMeters += Math.abs(b - a)
      continue
    }
    const from = first.get(p.id) ?? 'input'
    if (sections.has(from)) continue
    const points = p.points.map(point)
    let to = next.get(p.id) ?? 'output'
    while (sections.has(to)) {
      const part = sections.get(to)!
      points.push(...part.points.slice(1).map(point))
      to = next.get(part.id) ?? 'output'
    }
    const run: Run = { from, to, floor: level(p.points[0][2]), points: waypoints(points), ...flow }
    route.runs.push(run)
    route.beltMeters += pathLength(run)
  }
  return { route, clocks }
}
