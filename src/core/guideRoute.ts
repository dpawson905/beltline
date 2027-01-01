import { IRON_ORE, belts, items, machines, nameOf } from './catalog'
import { ironRows } from './ironRows'
import { materialRows } from './materialRows'
import type { Guide, Block } from './guide'
import { guideRouteSettings, IRON_BRANCHES } from './guideConfig'
import type { Project } from './project'
import {
  ROUTING,
  ironRoute,
  supportsIronRoute,
  pathLength,
  type Deck,
  type Fitting,
  type Lift,
  type Route,
  type RoutedMachine,
  type Run,
} from './routing'

export type GuideDrawing = { mode: 'three-way' | 'reinforced' | 'rows' | 'transfers'; route: Route }
const [plate, rod, screw] = IRON_BRANCHES
const ingot = 'Desc_IronIngot_C'

function branchLine(g: Guide) {
  const c = g.config
  if (
    c.style !== 'micro' ||
    c.source !== 'split' ||
    c.resource !== IRON_ORE ||
    c.goals.length ||
    c.smoke !== 'vents' ||
    g.linkItem ||
    g.active.count !== 11 ||
    g.active.floors !== 2 ||
    g.branches.length !== 3 ||
    g.active.blocks.length !== 7
  )
    return false
  return IRON_BRANCHES.every((item) =>
    g.branches.some((b) => b.item === item && Math.abs(b.raw - 20) < 1e-6),
  )
}

function measuredBranches(g: Guide): Route {
  const h = g.active.floorHeights[1]
  const decks: Deck[] = [
    { floor: 1, name: 'Parts and outputs', x: -4, z: -28, width: 48, depth: 56, y: 0 },
    { floor: 2, name: 'Roof · Smelting', x: -4, z: -28, width: 48, depth: 56, y: h },
  ]
  const parts: RoutedMachine[] = [],
    fittings: Fitting[] = [],
    lifts: Lift[] = [],
    runs: Run[] = []
  function machine(id: string, block: Block, item: string, x: number, z: number, yaw = 180) {
    const type = block.steps.find((t) => t.item === item)!.machine!
    parts.push({
      id,
      blockId: block.id,
      item,
      type,
      x,
      z,
      floor: block.floor,
      y: decks[block.floor - 1].y,
      yaw,
    })
  }
  function fitting(id: string, kind: Fitting['kind'], x: number, z: number, heading = 180) {
    fittings.push({ id, kind, x, z, heading, y: 1, floor: 1 })
  }
  function run(
    from: string,
    to: string,
    item: string,
    rate: number,
    floor: number,
    ...points: [number, number][]
  ) {
    runs.push({
      from,
      to,
      item,
      rate,
      floor,
      points: points.map(([x, z]) => [x, 1 + decks[floor - 1].y, z]),
    })
  }
  const source = g.active.blocks.find((b) => b.region === 'source')!
  machine('mine', source, IRON_ORE, -30, -4, 0)
  fitting('ore-split', 'splitter', -15, -4, 0)
  run('mine', 'ore-split', IRON_ORE, 60, 1, [-24, -4], [-15, -4])
  for (const [i, z] of [-20, -4, 16].entries()) {
    const item = IRON_BRANCHES[i]
    const branch = g.active.blocks.find((t) => t.item === item)!
    const transfer = g.active.flows.find((l) => l.to === branch.id && l.item === ingot)!
    const roof = g.active.blocks.find((t) => t.id === transfer.from)!
    const up = 'ore-up-' + i,
      down = 'ingots-down-' + i,
      smelt = 'smelter-' + i
    const elbow: [number, number][] = i === 1 ? [] : [[-15, z]]
    run('ore-split', up, IRON_ORE, 20, 1, [-15, -4], ...elbow, [-8, z])
    lifts.push({
      id: up,
      item: IRON_ORE,
      x: -8,
      z,
      start: 1,
      end: h + 1,
      fromFloor: 1,
      toFloor: 2,
      bridge: false,
      rate: 20,
      input: 0,
      output: 0,
    })
    machine(smelt, roof, ingot, 10, z, 0)
    run(up, smelt, IRON_ORE, 20, 2, [-8, z], [7, z])
    run(smelt, down, ingot, 20, 2, [12, z], [47, z])
    lifts.push({
      id: down,
      item: ingot,
      x: 47,
      z,
      start: h + 1,
      end: 1,
      fromFloor: 2,
      toFloor: 1,
      bridge: false,
      rate: 20,
      input: 0,
      output: 180,
    })
    if (item === plate) {
      machine('plate', branch, plate, 26, z)
      run(down, 'plate', ingot, 20, 1, [47, z], [29, z])
      run('plate', 'plate-output', plate, 40 / 3, 1, [23, z], [-2, z])
      continue
    }
    const split = 'split-' + i,
      join = 'merge-' + i,
      joinX = item === rod ? 14 : 1
    fitting(split, 'splitter', 36, z)
    fitting(join, 'merger', joinX, z)
    run(down, split, ingot, 20, 1, [47, z], [36, z])
    for (const dir of [-1, 1]) {
      const row = z + dir * 5.5,
        r = 'rods-' + i + '-' + dir,
        s = 'screws-' + dir
      machine(r, branch, rod, 26, row)
      run(split, r, ingot, 10, 1, [36, z], [36, row], [29, row])
      if (item === rod) run(r, join, rod, 10, 1, [23, row], [joinX, row], [joinX, z])
      else {
        machine(s, branch, screw, 10, row)
        run(r, s, rod, 10, 1, [23, row], [13, row])
        run(s, join, screw, 40, 1, [7, row], [joinX, row], [joinX, z])
      }
    }
    run(join, 'output-' + i, item, item === rod ? 20 : 80, 1, [joinX, z], [item === rod ? 0 : -4, z])
  }
  return {
    decks,
    machines: parts,
    fittings,
    lifts,
    runs,
    footprint: 48 * 56,
    tiles: 84,
    settings: { ...ROUTING, distribution: 'balanced', height: h, bridge: false },
    minTier: 2,
    beltMeters: runs.reduce((sum, l) => sum + pathLength(l), 0),
    liftMeters: 6 * h,
    notes: [
      'Split the ore three ways outside the building, then lift 20/min per line to the roof.',
      'Set the three smelters to 66.667% each. One return lift carries ingots to each ground-floor branch.',
      'The screws line makes its own rods. Use Mk.2 or faster after the screw merger to carry 80/min.',
    ],
  }
}

// An expanded micro line can keep all three existing smelters. Send a
// 3:1 ore split to the roof, instead of joining the ingots into one bus.
function keepSmelters(r: Route) {
  const h = r.decks[2].y
  const mine = r.machines.find((m) => m.id === 'mine')!
  mine.x = -45
  const mold = r.machines.find((m) => m.id === 'smelt-a')!
  const rate = r.lifts.find((l) => l.id === 'rod-feed')!.rate
  const y = h + 1
  const balance = r.settings.distribution === 'balanced'
  r.machines.push({ ...mold, id: 'smelt-rods', z: 16 })
  r.fittings = r.fittings.filter((f) => f.floor !== 3 || f.id === 'ingots' || f.id === 'ore-split')
  const split = (id: string, kind: Fitting['kind'], x: number, z: number, heading = 0) =>
    r.fittings.push({ id, kind, x, z, floor: 1, y: 1, heading })
  split('ore-divider', 'splitter', -33, 0)
  r.runs = r.runs.filter((l) => l.floor !== 3 && l.from !== 'mine')
  const line = (
    from: string,
    to: string,
    item: string,
    amount: number,
    elevation: number,
    ...points: [number, number][]
  ) => {
    r.runs.push({
      from,
      to,
      item,
      rate: amount,
      floor: elevation === 1 ? 1 : 3,
      points: points.map(([x, z]) => [x, elevation, z]),
    })
  }
  line('mine', 'ore-divider', IRON_ORE, rate * 4, 1, [-39, 0], [-33, 0])
  if (balance) {
    split('quarter', 'splitter', -33, 8, 90)
    split('three-quarters', 'merger', -24, 0)
    line('ore-divider', 'quarter', IRON_ORE, rate * 2, 1, [-33, 0], [-33, 8])
    line(
      'ore-divider',
      'three-quarters',
      IRON_ORE,
      rate * 2,
      1,
      [-33, 0],
      [-33, -8],
      [-24, -8],
      [-24, 0],
    )
    line('quarter', 'three-quarters', IRON_ORE, rate, 1, [-33, 8], [-24, 8], [-24, 0])
  }
  line(
    balance ? 'three-quarters' : 'ore-divider',
    'ore-up',
    IRON_ORE,
    rate * 3,
    1,
    [balance ? -24 : -33, 0],
    [-13, 0],
  )
  line(
    balance ? 'quarter' : 'ore-divider',
    'rod-ore-up',
    IRON_ORE,
    rate,
    1,
    [-33, balance ? 8 : 0],
    [-33, 16],
    [-13, 16],
  )
  const up = r.lifts.find((l) => l.id === 'ore-up')!
  up.rate = rate * 3
  r.lifts.push({ ...up, id: 'rod-ore-up', rate, z: 16 })
  line('ore-up', 'ore-split', IRON_ORE, rate * 3, y, [-13, 0], [0, 0])
  for (const [id, z] of [
    ['smelt-a', -5.5],
    ['smelt-b', 5.5],
  ] as const) {
    line('ore-split', id, IRON_ORE, rate * 1.5, y, [0, 0], [0, z], [6, z])
    line(id, 'ingots', ingot, rate * 1.5, y, [11, z], [17, z], [17, 0])
  }
  line('ingots', 'plate-feed', ingot, rate * 3, y, [17, 0], [47, 0])
  line('rod-ore-up', 'smelt-rods', IRON_ORE, rate, y, [-13, 16], [6, 16])
  line('smelt-rods', 'rod-feed', ingot, rate, y, [11, 16], [47, 16])
  r.beltMeters = r.runs.reduce((sum, l) => sum + pathLength(l), 0)
  r.liftMeters += h
  r.notes[0] = balance
    ? 'Divide ore in half, halve one branch again, then merge three quarters for plates. Send the remaining quarter to the screw line.'
    : 'Feed the screw smelter from the side of the first splitter. Once its buffer fills, the two plate smelters receive the remaining ore.'
  r.notes[1] =
    'Keep three roof smelters. Two supply plates and one supplies the rod constructor for screws. Return plates and screws to F1.'
}

function reinforced(project: Project, g: Guide): Route | undefined {
  const c = g.config
  if (c.style !== 'micro' || c.floorLimit < 3 || g.active.floors !== 3 || !supportsIronRoute(g.combined))
    return
  const expansion = c.source === 'split'
  if (
    expansion &&
    (c.smoke !== 'vents' ||
      c.resource !== IRON_ORE ||
      c.goals.length !== 1 ||
      g.active.count !== (c.shared ? 9 : 10))
  )
    return
  if (!expansion && c.goals.length) return
  const r = ironRoute(g.combined, guideRouteSettings(c, project.route))
  if (expansion && !c.shared) keepSmelters(r)
  // Match actual build blocks, including rods made inside a screw block.
  // Reject the template if the user has a different set of machines or rates.
  const usage = new Map<string, number>()
  for (const m of r.machines) {
    const incoming = r.runs.filter((l) => l.to === m.id),
      output = r.runs.find((l) => l.from === m.id)!
    const b = g.active.blocks.find(
      (b) =>
        b.floor === m.floor &&
        b.steps.some(
          (s) =>
            s.item === m.item &&
            s.machine === m.type &&
            (usage.get(b.id + m.item) ?? 0) < s.count * b.repeat &&
            Math.abs(output.rate - s.rate / s.count) < 1e-5 &&
            incoming.every((l) => Math.abs(l.rate - s.inputs[l.item] / s.count) < 1e-5),
        ),
    )
    if (!b) return
    m.blockId = b.id
    usage.set(b.id + m.item, (usage.get(b.id + m.item) ?? 0) + 1)
  }
  return r
}

type Cell = { b: Block; item: string; type: string; w: number; d: number; id: string }
type Spot = Cell & { x: number; z: number }
function rows(perDeck: Cell[][], width: number) {
  const placed: Spot[] = []
  let depth = 0
  for (const layer of perDeck) {
    let x = 0,
      z = 0,
      row = 0
    for (const c of layer) {
      if (x + c.w > width) {
        z += row
        x = 0
        row = 0
      }
      placed.push({ ...c, x: x + c.w / 2, z: z + c.d / 2 })
      x += c.w
      row = Math.max(row, c.d)
    }
    depth = Math.max(depth, z + row)
  }
  return { width, depth, placed }
}

// General layout: actual machine envelopes, a service aisle around each row
// and exterior inter-floor transfer stations. Local port routing is separate.
function transferDecks(g: Guide): Route {
  const a = g.active
  const levels: Cell[][] = Array.from({ length: a.floors }, () => [])
  const count = a.blocks.reduce((sum, b) => sum + (b.region === 'source' ? 0 : b.count * b.repeat), 0)
  if (!count) throw new Error('No production machines in this guide.')
  if (count > 250)
    throw new Error(
      'Preview up to 250 machines at once. Select a smaller block in the guide to see its individual layout.',
    )
  const gap = Math.max(1, g.config.gap)
  for (const b of a.blocks)
    if (b.region !== 'source')
      for (let copy = 0; copy < b.repeat; copy++)
        for (const t of b.steps) {
          if (!t.machine) continue
          const [w, d] = machines[t.machine].size
          for (let i = 0; i < t.count; i++)
            levels[b.floor - 1].push({
              b,
              type: t.machine,
              item: t.item,
              w: w + gap,
              d: d + Math.max(5, gap),
              id: [b.id, copy, t.item, i].join('-'),
            })
        }
  const transfers = a.flows.filter((f) => !!f.rise)
  const lanes = transfers.reduce((n, f) => n + f.lanes, 0)
  if (lanes > 80)
    throw new Error(
      'More than 80 vertical lines. Split the guide into smaller lines before previewing the decks.',
    )
  const minWidth = Math.max(...levels.flat().map((c) => c.w), lanes * 4, 8)
  const largest = Math.max(...levels.map((l) => l.reduce((sum, c) => sum + c.d * c.w, 0)))
  const maxWidth = Math.max(minWidth, Math.sqrt(largest) * 2)
  let cost = Infinity,
    best: ReturnType<typeof rows> | undefined
  for (let w = 8 * Math.ceil(minWidth / 8); w < maxWidth + 8; w += 8) {
    const trial = rows(levels, w)
    const depth = 8 * Math.ceil(trial.depth / 8) + (lanes ? 8 : 0)
    const score = w * depth + 0.17 * (w - depth) ** 2
    if (score < cost) {
      cost = score
      best = { ...trial, depth }
    }
  }
  const { placed } = best!
  const { width, depth } = a.fit ?? best!
  if ((width * depth * a.floors) / 64 > 4200)
    throw new Error('This stack needs over 4,200 tiles. Open a build block to work at a smaller scale.')
  const decks: Deck[] = levels.map((cells, i) => ({
    floor: i + 1,
    width,
    depth,
    x: 0,
    z: 0,
    y: a.floorHeights[i],
    holes: a.fit?.holes[i],
    name: cells.some((c) => c.b.roof) ? 'Open roof' : i === 0 ? 'Ground floor' : 'Production',
  }))
  const parts =
    a.fit?.machines ??
    placed.map(({ b, item, type, x, z, id }): RoutedMachine => ({
      id,
      blockId: b.id,
      item,
      type,
      x,
      z,
      y: a.floorHeights[b.floor - 1],
      floor: b.floor,
      yaw: 90,
    }))
  const lifts: Lift[] = [],
    runs: Run[] = []
  let lane = 0
  for (const t of transfers) {
    const floor = a.blocks.find((b) => b.id === t.from)!.floor,
      other = a.blocks.find((b) => b.id === t.to)!.floor
    const start = a.floorHeights[floor - 1] + 1,
      end = a.floorHeights[other - 1] + 1
    for (let i = 0; i < t.lanes; i++) {
      const axis = (width - lanes * 4) / 2 + 2 + lane * 4
      const { x, z, landingX, landingZ, input, output } = a.fit?.shafts[lane] ?? {
        x: axis,
        z: depth + 3,
        landingX: axis,
        landingZ: depth - 5,
        input: 90,
        output: 270,
      }
      lane++
      const rate = t.rate / t.lanes,
        id = 'transfer-' + lane
      const common = { item: t.item, rate }
      if (items[t.item].fluid) {
        runs.push({
          from: t.from,
          to: t.to,
          ...common,
          pipe: true,
          floor,
          toFloor: other,
          points: [
            [landingX, start, landingZ],
            [x, start, z],
            [x, end, z],
            [landingX, end, landingZ],
          ],
        })
      } else {
        lifts.push({
          id,
          ...common,
          x,
          z,
          start,
          end,
          fromFloor: floor,
          toFloor: other,
          bridge: false,
          input,
          output,
        })
        runs.push({
          from: t.from,
          to: id,
          ...common,
          floor,
          points: [
            [landingX, start, landingZ],
            [x, start, z],
          ],
        })
        runs.push({
          from: id,
          to: t.to,
          ...common,
          floor: other,
          points: [
            [x, end, z],
            [landingX, end, landingZ],
          ],
        })
      }
    }
  }
  const peak = Math.max(0, ...lifts.map((l) => l.rate))
  return {
    decks,
    machines: parts,
    fittings: [],
    lifts,
    runs,
    footprint: width * depth,
    tiles: a.fit ? a.tiles : ((width * depth) / 64) * a.floors,
    settings: { ...ROUTING, smoke: g.config.smoke, bridge: false, stack: a.floors > 1 },
    minTier: belts.findIndex((n) => n >= peak - 1e-5) + 1,
    beltMeters: runs.filter((l) => !l.pipe).reduce((n, r) => n + pathLength(r), 0),
    liftMeters: lifts.reduce((s, l) => s + Math.abs(l.start - l.end), 0),
    notes: [
      'Machine positions and vertical transfers only. Connect the local ports, power and belt supports in game.',
      ...(a.fit
        ? ['Leave the marked shaft tiles open. Use stages or lift holes for runs above 48 m.']
        : []),
      'Extractors stay at their resource sites. Verify lift segment lengths, pipe head lift and clearance.',
      ...[...new Set(parts.filter((p) => p.floor === decks.length).map((p) => nameOf(p.type)))].map(
        (t) => t + ' on the top deck.',
      ),
    ],
  }
}

export function guideDrawing(project: Project, g: Guide): GuideDrawing {
  if (g.config.growth !== 'up') throw new Error('Set the guide to grow up to preview its decks.')
  if (g.active.fitProblem) throw new Error(g.active.fitProblem)
  if (g.active.fit?.connected) return g.active.fit.connected
  if (g.active.fit) return { mode: 'transfers', route: transferDecks(g) }
  if (branchLine(g)) return { mode: 'three-way', route: measuredBranches(g) }
  const route = reinforced(project, g) ?? ironRows(project, g)
  if (route) return { mode: 'reinforced', route }
  const rows = materialRows(project, g)
  if (rows) return { mode: 'rows', route: rows }
  return { mode: 'transfers', route: transferDecks(g) }
}
