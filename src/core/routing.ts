import { DEFAULT_ITEM, IRON_ORE, belts, nameOf } from './catalog.ts'
import { DEFAULT_SMOKE, smokeRule, type SmokeRule } from './roof.ts'
import type { Plan } from './plan'
import type { Project } from './project'

export type Distribution = 'manifold' | 'balanced'
export type Arrangement = {
  stack: boolean
  distribution: Distribution
  bridge: boolean
  height: number
  smoke: SmokeRule
}
export const ROUTING: Arrangement = {
  stack: true,
  distribution: 'manifold',
  bridge: true,
  height: 12,
  smoke: DEFAULT_SMOKE,
}
export function readArrangement(input: unknown): Arrangement {
  const a = input as Arrangement
  if (
    !a ||
    typeof a.stack !== 'boolean' ||
    typeof a.bridge !== 'boolean' ||
    !['manifold', 'balanced'].includes(a.distribution) ||
    ![12, 16, 20, 24].includes(a.height)
  )
    throw new Error('Invalid floor or distribution settings.')
  return {
    stack: a.stack,
    bridge: a.bridge,
    distribution: a.distribution,
    height: a.height,
    smoke: smokeRule(a.smoke),
  }
}
export type RoutePoint = [number, number, number]
export type Deck = {
  floor: number
  name: string
  x: number
  z: number
  width: number
  depth: number
  y: number
  holes?: { x: number; z: number }[]
  poles?: { x: number; z: number; feed: boolean }[]
}
export type RoutedMachine = {
  id: string
  blockId?: string
  item: string
  type: string
  floor: number
  x: number
  z: number
  y: number
  yaw: number
}
export type Fitting = {
  id: string
  x: number
  y: number
  z: number
  kind: 'splitter' | 'merger'
  heading: number
  floor: number
}
export function onFloor(floor: number, from: number, to = from) {
  return !floor || (floor >= Math.min(from, to) && floor <= Math.max(from, to))
}
export type Lift = {
  id: string
  tier?: number
  x: number
  z: number
  start: number
  end: number
  fromFloor: number
  toFloor: number
  input: number
  output: number
  item: string
  rate: number
  bridge: boolean
}
export type Run = {
  from: string
  pipe?: boolean
  toFloor?: number
  to: string
  floor: number
  item: string
  rate: number
  points: RoutePoint[]
  bridge?: boolean
}
export type Route = {
  settings: Arrangement
  decks: Deck[]
  machines: RoutedMachine[]
  fittings: Fitting[]
  lifts: Lift[]
  runs: Run[]
  footprint: number
  tiles: number
  beltMeters: number
  liftMeters: number
  minTier: number
  notes: string[]
}
const ingot = 'Desc_IronIngot_C',
  plate = 'Desc_IronPlate_C',
  rod = 'Desc_IronRod_C',
  screw = 'Desc_IronScrew_C'
const spec: Record<string, [number, string?]> = {
  [IRON_ORE]: [1],
  [ingot]: [2, 'Recipe_IngotIron_C'],
  [plate]: [2, 'Recipe_IronPlate_C'],
  [rod]: [1, 'Recipe_IronRod_C'],
  [screw]: [2, 'Recipe_Screw_C'],
  [DEFAULT_ITEM]: [1, 'Recipe_IronPlateReinforced_C'],
}
export function supportsIronRoute(p: Plan) {
  return (
    p.steps.length === 6 &&
    p.steps.every(
      (s) => spec[s.item]?.[0] === s.count && spec[s.item]?.[1] === s.recipe?.id && s.factor === 1,
    )
  )
}

export function segmentLength(a: RoutePoint, b: RoutePoint) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}
export function pathLength(run: Run) {
  return run.points.slice(1).reduce((n, p, i) => n + segmentLength(run.points[i], p), 0)
}
// This measured route covers the six-step reinforced-plate topology. x & z
// are horizontal meters, y elevation. A positive heading turns +X toward +Z.
// Belt centerlines are measured between sockets, before bend radius rounding.
export function ironRoute(p: Plan, options: Arrangement = ROUTING): Route {
  if (!supportsIronRoute(p))
    throw new Error(
      'This routing template needs the standard 9-machine reinforced iron plate line. Use the factory guide to group a different plan.',
    )
  const settings = readArrangement(options)
  const { stack, distribution, bridge, height, smoke } = settings
  const allSmoke = stack && smoke === 'all'
  const smeltZ = allSmoke ? -16 : 0
  const north = smeltZ - 12,
    depth = 28 - north

  const balanced = distribution === 'balanced'
  const f = p.steps.find((s) => s.item === DEFAULT_ITEM)!.rate / 5
  const decks: Deck[] = stack
    ? [
        { name: 'Final assembly', floor: 1, x: -4, z: north, width: 48, depth, y: 0 },
        {
          name: allSmoke ? 'Ingot distribution' : 'Plates, rods and screws',
          floor: 2,
          x: -4,
          z: north,
          width: 48,
          depth,
          y: height,
        },
        {
          name: allSmoke ? 'Roof · Smelting and parts' : 'Roof · Smelting',
          floor: 3,
          x: -4,
          z: north,
          width: 48,
          depth: allSmoke ? depth : 32,
          y: height * 2,
        },
      ]
    : [{ name: 'Production line', floor: 1, x: -4, z: -12, width: 128, depth: 40, y: 0 }]
  const machines: RoutedMachine[] = [],
    fittings: Fitting[] = [],
    lifts: Lift[] = [],
    runs: Run[] = []
  let floor = 1
  const level = () => (floor - 1) * height
  const place = (id: string, item: string, x: number, z: number, dir = 1) => {
    const type = p.steps.find((s) => s.item === item)!.machine!
    machines.push({ id, item, type, x, z, floor, y: level(), yaw: dir === 1 ? 0 : 180 })
  }
  const junction = (id: string, kind: Fitting['kind'], x: number, z: number, heading = 0) => {
    fittings.push({ id, kind, x, y: level() + 1, z, heading, floor })
  }
  const run = (from: string, to: string, item: string, rate: number, ...points: [number, number][]) => {
    runs.push({
      from,
      to,
      item,
      rate: rate * f,
      floor,
      points: points.map(([x, z]) => [x, level() + 1, z]),
    })
  }
  const lift = (
    id: string,
    item: string,
    rate: number,
    x: number,
    z: number,
    heading: number,
    toFloor: number,
    output = (heading + 180) % 360,
  ) => {
    lifts.push({
      id,
      item,
      rate: rate * f,
      x,
      z,
      start: level() + 1,
      end: (toFloor - 1) * height + 1,
      input: heading,
      output,
      fromFloor: floor,
      toFloor,
      bridge: false,
    })
  }
  // The mine is always at grade. The ore shaft is west of the two return
  // shafts. On the roof its outgoing belt clears the top of both returns.
  const mineX = stack ? -29 : -17
  place('mine', IRON_ORE, mineX, smeltZ)
  if (stack) {
    run('mine', 'ore-up', IRON_ORE, 60, [mineX + 6, smeltZ], [-13, smeltZ])
    lift('ore-up', IRON_ORE, 60, -13, smeltZ, 0, 3, 0)
    floor = 3
    run('ore-up', 'ore-split', IRON_ORE, 60, [-13, smeltZ], [0, smeltZ])
  } else run('mine', 'ore-split', IRON_ORE, 60, [mineX + 6, 0], [0, 0])
  junction('ore-split', 'splitter', 0, smeltZ)
  for (const sign of [-1, 1]) {
    const id = sign < 0 ? 'smelt-a' : 'smelt-b',
      z = smeltZ + sign * 5.5
    place(id, ingot, 9, z)
    run('ore-split', id, IRON_ORE, 30, [0, smeltZ], [0, z], [6, z])
    run(id, 'ingots', ingot, 30, [11, z], [17, z], [17, smeltZ])
  }
  junction('ingots', 'merger', 17, smeltZ)
  if (allSmoke) {
    run('ingots', 'ingot-drop', ingot, 60, [17, smeltZ], [47, smeltZ])
    lift('ingot-drop', ingot, 60, 47, smeltZ, 0, 2)
    floor = 2
    run('ingot-drop', 'first', ingot, 60, [47, smeltZ], [17, smeltZ], [17, 0], [23, 0])
  } else run('ingots', 'first', ingot, 60, [17, 0], [23, 0])
  junction('first', 'splitter', 23, 0)
  if (balanced) {
    junction('quarter', 'splitter', 23, 8, 90)
    junction('three-quarters', 'merger', 32, 0)
    run('first', 'quarter', ingot, 30, [23, 0], [23, 8])
    run('first', 'three-quarters', ingot, 30, [23, 0], [23, -8], [32, -8], [32, 0])
    run('quarter', 'three-quarters', ingot, 15, [23, 8], [32, 8], [32, 0])
  }
  const top = balanced ? 'three-quarters' : 'first',
    bottom = balanced ? 'quarter' : 'first'
  const dir = stack ? -1 : 1,
    heading = stack ? 180 : 0
  const split = stack ? 36 : 39,
    construct = stack ? 26 : 49,
    post = stack ? 16 : 59
  const screwX = stack ? 7 : 68,
    join = stack ? 0 : 78
  const port = construct - dir * 3,
    out = construct + dir * 3
  if (stack) {
    run(top, 'plate-feed', ingot, 45, [balanced ? 32 : 23, 0], [47, 0])
    run(bottom, 'rod-feed', ingot, 15, [23, balanced ? 8 : 0], [23, 16], [47, 16])
    const partsFloor = allSmoke ? 3 : 2
    lift('plate-feed', ingot, 45, 47, 0, 0, partsFloor)
    lift('rod-feed', ingot, 15, 47, 16, 0, partsFloor)
    floor = partsFloor
    run('plate-feed', 'plate-split', ingot, 45, [47, 0], [split, 0])
    run('rod-feed', 'rods', ingot, 15, [47, 16], [port, 16])
  } else {
    run(top, 'plate-split', ingot, 45, [balanced ? 32 : 23, 0], [split, 0])
    run(bottom, 'rods', ingot, 15, [23, balanced ? 8 : 0], [23, 16], [port, 16])
  }
  junction('plate-split', 'splitter', split, 0, heading)
  junction('plates', 'merger', post, 0, heading)
  for (const sign of [-1, 1]) {
    const id = sign < 0 ? 'plate-a' : 'plate-b',
      z = sign * 6
    place(id, plate, construct, z, dir)
    run('plate-split', id, ingot, 22.5, [split, 0], [split, z], [port, z])
    run(id, 'plates', plate, 15, [out, z], [post, z], [post, 0])
  }
  place('rods', rod, construct, 16, dir)
  junction('rod-split', 'splitter', post, 16, heading)
  run('rods', 'rod-split', rod, 15, [out, 16], [post, 16])
  junction('screws', 'merger', join, 16, heading)
  for (const sign of [-1, 1]) {
    const id = sign < 0 ? 'screw-a' : 'screw-b',
      z = 16 + sign * 6
    place(id, screw, screwX, z, dir)
    run('rod-split', id, rod, 7.5, [post, 16], [post, z], [screwX - dir * 3, z])
    run(id, 'screws', screw, 30, [screwX + dir * 3, z], [join, z], [join, 16])
  }
  const ax = stack ? -7 : 78
  if (stack) {
    run('plates', 'plate-out', plate, 30, [post, 0], [ax, 0])
    run('screws', 'screw-out', screw, 60, [join, 16], [ax, 16])
    lift('plate-out', plate, 30, ax, 0, 180, 1)
    lift('screw-out', screw, 60, ax, 16, 180, 1)
    floor = 1
  }
  const left = stack ? 'plate-out' : 'plates',
    right = stack ? 'screw-out' : 'screws'
  const x = stack ? ax : post
  const px = ax + 25.5,
    plateZ = bridge ? 10 : 6,
    screwZ = bridge ? 6 : 10
  run(left, 'assemble', plate, 30, [x, 0], [ax + 10, 0], [ax + 10, plateZ], [px, plateZ])
  if (bridge) {
    const low = level() + 1,
      high = low + 4
    run(right, 'bridge-up', screw, 60, [ax, 16], [ax + 10, 16])
    lifts.push({
      fromFloor: floor,
      toFloor: floor,
      id: 'bridge-up',
      x: ax + 10,
      z: 16,
      item: screw,
      rate: 60 * f,
      start: low,
      end: high,
      input: 0,
      output: 0,
      bridge: true,
    })
    runs.push({
      from: 'bridge-up',
      to: 'bridge-down',
      item: screw,
      rate: 60 * f,
      floor,
      bridge: true,
      points: [
        [ax + 10, high, 16],
        [ax + 17, high, 16],
        [ax + 17, high, screwZ],
        [ax + 21.5, high, screwZ],
      ],
    })
    lifts.push({
      fromFloor: floor,
      toFloor: floor,
      id: 'bridge-down',
      x: ax + 21.5,
      z: screwZ,
      item: screw,
      rate: 60 * f,
      start: high,
      end: low,
      input: 0,
      output: 0,
      bridge: true,
    })
    run('bridge-down', 'assemble', screw, 60, [ax + 21.5, screwZ], [px, screwZ])
  } else run(right, 'assemble', screw, 60, [ax, 16], [ax + 17, 16], [ax + 17, screwZ], [px, screwZ])
  place('assemble', DEFAULT_ITEM, ax + 31, 8)
  run('assemble', 'output', DEFAULT_ITEM, 5, [ax + 36.5, 8], [ax + 44, 8])
  const notes = [
    balanced
      ? 'Split the ingots in half, halve one side again, then merge three quarters for plates. The remaining quarter feeds rods.'
      : 'Feed the rod constructor from the first splitter. While its buffer fills, plates may run slowly. At steady state the rod line takes one quarter of the ingots.',
    allSmoke
      ? 'Lift ore from F1 to the open roof on F3. Drop ingots to F2 for distribution, then lift both feeds to the roof constructors. Lower plates and screws to F1.'
      : stack
        ? 'Lift the ore from F1 to the F3 smelters. Leave the roof open. Lower ingots on the east edge to F2 and plates and screws on the west edge to F1.'
        : 'Keep the plate and rod lanes on the same floor.',
    bridge
      ? 'Lift the screw belt 4 m over the plate belt, then lower it to the other assembler input.'
      : 'Keep the final feeds in separate lanes for a direct connection.',
  ]
  const peak = Math.max(...runs.map((r) => r.rate))
  return {
    settings,
    decks,
    machines,
    fittings,
    lifts,
    runs,
    footprint: decks[0].width * decks[0].depth,
    tiles: decks.reduce((n, d) => n + (d.width * d.depth) / 64, 0),
    beltMeters: runs.reduce((n, r) => n + pathLength(r), 0),
    liftMeters: lifts.reduce((n, l) => n + Math.abs(l.start - l.end), 0),
    minTier: belts.findIndex((n) => n >= peak - 1e-6) + 1,
    notes,
  }
}

export function routeNotes(route: Route, p: Project) {
  return [
    `${p.name} — ${p.rate} ${nameOf(p.product)} /min`,
    `${route.tiles} foundations across ${route.decks.length} floors. Excludes the miner location and external lifts.`,
    `${route.lifts.length} lifts and ${route.fittings.length} splitter/merger fittings. Use at least Mk.${route.minTier} belts.`,
    ...route.notes,
  ]
}

export function constructionSteps(r: Route) {
  const key = [
    'structure-v2',
    r.settings.stack ? 'up' : 'out',
    r.settings.smoke,
    r.settings.height,
    r.settings.distribution,
    Number(r.settings.bridge),
  ].join('-')
  const decks = r.decks.map((d) => ({
    id: key + '-' + d.floor,
    floor: d.floor,
    title: 'F' + d.floor + ' · ' + d.name,
    text:
      d.width / 8 +
      ' × ' +
      d.depth / 8 +
      ' foundations · ' +
      d.y +
      ' m above base' +
      (r.settings.stack && d.floor === r.decks.length ? ' · Leave the sky clear' : ''),
    quantity: (d.width * d.depth) / 64 - (d.holes?.length ?? 0) + ' tiles',
  }))
  const links = r.lifts.map((l) => ({
    id: key + '-' + l.id,
    floor: l.fromFloor,
    title: nameOf(l.item) + (l.bridge ? ' crossing' : ' lift'),
    text:
      (l.bridge
        ? (l.end > l.start ? 'Raise' : 'Lower') +
          ' the ' +
          nameOf(l.item) +
          ' belt ' +
          Math.abs(l.end - l.start) +
          ' m'
        : 'F' + l.fromFloor + ' → F' + l.toFloor + ' · ' + Math.abs(l.end - l.start) + ' m') +
      ' · ' +
      (l.end > l.start ? 'Up' : 'Down') +
      ' · East ' +
      (l.x - r.decks[0].x - 4) +
      ' m · South ' +
      (l.z - r.decks[0].z - 4) +
      ' m',
    quantity: Number(l.rate.toFixed(3)) + '/min',
  }))
  return { decks, links }
}
