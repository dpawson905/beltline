// A separate, compact 5/min design for a vanilla Mk.2 Designer.
// Coordinates below are metres, X east, Y south, Z up. The writer uses cm.
// All machine sockets are relative to their actor, not the clearance centre.
import { kitPart as from } from './kit.ts'
import type { Blueprint } from '@etothepii/satisfactory-file-parser'
import type { TowerMode } from '../src/core/nativeRows.ts'
import { byRecipe } from '../src/core/catalog.ts'
import data from './blueprint-data.json' with { type: 'json' }

export type Point = { x: number; y: number; z: number }
type Actor = object
type Transform = object
export type Terminal = { position: Point; building?: Actor; name?: string }
type Builder = {
  link: (a: Terminal, b: Terminal) => void
  place: (type: string, at: Transform) => Actor
  powerConnector: (m: Actor) => string
  worldPoint: (m: Actor, local: Point) => Point
  wire: (a: Terminal, b: Terminal) => Actor
  setRecipe: (m: Actor, path: string) => void
  setClock: (m: Actor, v: number) => void
  build: (name: string, options: object) => Blueprint
  lift: (
    type: string,
    at: Point,
    rise: number,
    enter: number,
    exit: number,
  ) => { lift: Actor; input: Point; output: Point }
  belt: (type: string, from: Terminal, to: Terminal) => Actor
  beltTurn: (type: string, from: Terminal, entry: Point, exit: Point, radius: number) => Terminal
}
type Library = {
  create: () => Builder
  transform: (at: Point, yaw?: number) => Transform
  connector: (type: string, name: string) => { offset: Point }
}
const splitter = 'Build_ConveyorAttachmentSplitter_C',
  merger = 'Build_ConveyorAttachmentMerger_C'
const belt = 'Build_ConveyorBeltMk1_C',
  lift = 'Build_ConveyorLiftMk1_C',
  wire = 'Build_PowerLine_C'
const foundation = 'Build_Foundation_8x1_01_C',
  pole = 'Build_PowerPoleMk1_C'
const iron = 'Build_SmelterMk1_C',
  constructor = 'Build_ConstructorMk1_C',
  assembler = 'Build_AssemblerMk1_C'
const fastBelt = 'Build_ConveyorBeltMk2_C'
const types = [
  splitter,
  merger,
  belt,
  fastBelt,
  lift,
  wire,
  pole,
  foundation,
  iron,
  constructor,
  assembler,
]
export const powerSockets: Record<string, [number, number, number]> = {
  [iron]: [2.2, -3.1, 4.8],
  [constructor]: [2.1, -4.7, 6.87],
  [assembler]: [4.84, 0.74, 6.75],
  [pole]: [0, 0, 7],
}
let loaded: Promise<Library> | undefined
export async function library(extra: string[] = []): Promise<Library> {
  const [{ BlueprintBuilder }, { libraryFor }, { connector }, { transform }] = await Promise.all([
    from('builder'),
    from('generators/machine-row'),
    from('connectors'),
    from('geometry'),
  ])
  const templates = libraryFor([], [...new Set([...types, ...extra])])
  return { create: () => new BlueprintBuilder(templates), transform, connector }
}

function cm(x: number, y: number, z: number) {
  return { x: x * 100, y: y * 100, z: z * 100 }
}
const east = { x: 1, y: 0, z: 0 },
  south = { x: 0, y: 1, z: 0 },
  west = { x: -1, y: 0, z: 0 },
  north = { x: 0, y: -1, z: 0 }
const z = (floor: number) => 1 + (floor - 1) * 12

async function workbench() {
  const lib = await (loaded ??= library())
  const b = lib.create()
  function add(type: string, x: number, y: number, h: number, yaw = 0) {
    const m = b.place(type, lib.transform(cm(x, y, h), yaw))
    return {
      port: (name: string) => ({
        building: m,
        name,
        position: b.worldPoint(m, lib.connector(type, name).offset),
      }),
      power: () => ({
        building: m,
        name: b.powerConnector(m),
        position: b.worldPoint(m, cm(...powerSockets[type])),
      }),
      m,
    }
  }
  function job(
    floor: number,
    x: number,
    y: number,
    recipe: keyof typeof data.recipePaths,
    percent = 100,
    yaw = 0,
  ) {
    const placed = add(byRecipe.get(recipe)!.machine, x, y, z(floor), yaw)
    b.setRecipe(placed.m, data.recipePaths[recipe])
    b.setClock(placed.m, percent / 100)
    return placed
  }
  function tee(floor: number, x: number, y: number, yaw: number, type = splitter) {
    return add(type, x, y, z(floor) + 1, yaw).port
  }
  function shaft(x: number, y: number, start: number, end: number, enter: number, exit: number) {
    const part = b.lift(lift, cm(x, y, z(start) + 1), (z(end) - z(start)) * 100, enter, exit)
    return {
      input: { building: part.lift, name: 'ConveyorAny0', position: part.input },
      output: { building: part.lift, name: 'ConveyorAny1', position: part.output },
    }
  }
  const edge = (x: number): Terminal => ({ position: cm(x, -20, 2) })
  function link(a: Terminal, c: Terminal, kind = belt) {
    const start = a.position,
      end = c.position
    if (
      Math.abs(end.z - start.z) > 0.01 ||
      Math.min(Math.abs(end.x - start.x), Math.abs(end.y - start.y)) > 0.01 ||
      Math.hypot(end.x - start.x, end.y - start.y) < 49
    )
      throw new Error('Tower requires a straight belt of at least 0.5 m.')
    const section = b.belt(kind, a, c)
    return { building: section, name: 'ConveyorAny1', position: end }
  }
  function curve(a: Terminal, entry: Point, exit: Point, c: Terminal) {
    const { x, y, z } = a.position
    const delta = (c.position.x - x) * entry.x + (c.position.y - y) * entry.y
    const radius = 250
    if (delta < radius + 49) throw new Error('Insufficient corner clearance')
    const from = link(a, {
      position: { x: x + entry.x * (delta - radius), y: y + entry.y * (delta - radius), z },
    })
    const turn = b.beltTurn(belt, from, entry, exit, radius)
    if ((c.position.x - turn.position.x) * exit.x + (c.position.y - turn.position.y) * exit.y < 49)
      throw new Error('Reversed corner')
    return link(turn, c)
  }

  const post = (floor: number, x: number, y: number) => add(pole, x, y, z(floor))
  const line = (a: ReturnType<typeof add>, ...others: ReturnType<typeof add>[]) => {
    for (const other of others) b.wire(a.power(), other.power())
  }
  return { b, add, job, tee, shaft, edge, link, curve, post, line }
}
type Tools = Awaited<ReturnType<typeof workbench>>

// A normal Mk.1 miner feeding three independent 20/min branches. Each
// smelter is clocked to its share. Only the merged screw output needs Mk.2.
function starter({ b, add, job, tee, shaft, edge, link, curve, post, line }: Tools): Blueprint {
  for (const floor of [1, 2, 3]) {
    for (const x of [-16, -8, 0, 8, 16])
      for (const y of [-16, -8, 0, 8, 16]) {
        if (floor > 1 && x === 0 && Math.abs(y) === 16) continue
        if (floor === 2 && ((Math.abs(x) === 8 && y === -16) || (x === -16 && y === 16))) continue
        if (floor === 3 && ((Math.abs(x) === 8 && y === 16) || (x === 16 && y === 0))) continue
        add(foundation, x, y, z(floor) - 0.5)
      }
  }
  const ore = shaft(0, -16, 1, 3, 90, 90)
  const plates = shaft(0, 16, 3, 1, 90, 180)
  const rods = shaft(-10, 16, 3, 2, 90, 270)
  const screws = shaft(10, 16, 3, 2, 90, 270)
  const rodsOut = shaft(-10, -16, 2, 1, 270, 270)
  const forScrews = shaft(10, -16, 2, 1, 270, 90)
  link(edge(0), ore.input)
  const feed = tee(3, 0, -10, 90)
  link(ore.output, feed('Input1'))
  const clock = 200 / 3
  const left = job(3, -10, -1, 'Recipe_IngotIron_C', clock)
  const middle = job(3, 0, -1, 'Recipe_IngotIron_C', clock)
  const right = job(3, 10, -1, 'Recipe_IngotIron_C', clock)
  curve(feed('Output2'), west, south, left.port('Input0'))
  link(feed('Output1'), middle.port('Input0'))
  curve(feed('Output3'), east, south, right.port('Input0'))
  link(left.port('Output2'), rods.input)
  link(middle.port('Output2'), plates.input)
  link(right.port('Output2'), screws.input)

  // Keep rod production for storage and screws entirely independent.
  function pair(x: number, input: Terminal, output: Terminal) {
    const fork = tee(2, x, 10, 270),
      join = tee(2, x, -10, 270, merger)
    const a = job(2, x - 5, 1, 'Recipe_IronRod_C', clock, 180)
    const c = job(2, x + 5, 1, 'Recipe_IronRod_C', clock, 180)
    link(input, fork('Input1'))
    curve(fork('Output3'), west, north, a.port('Input0'))
    curve(fork('Output2'), east, north, c.port('Input0'))
    curve(a.port('Output0'), north, east, join('Input3'))
    curve(c.port('Output0'), north, west, join('Input2'))
    link(join('Output1'), output)
    return [a, c]
  }
  const plain = pair(-10, rods.output, rodsOut.input)
  const internal = pair(10, screws.output, forScrews.input)
  const press = job(1, -5, 1, 'Recipe_IronPlate_C', clock, 180)
  curve(plates.output, west, north, press.port('Input0'))
  link(press.port('Output0'), edge(-5))
  link(rodsOut.output, edge(-10))
  const a = job(1, 5, 1, 'Recipe_Screw_C'),
    c = job(1, 15, 1, 'Recipe_Screw_C')
  const fork = tee(1, 10, -10, 90),
    join = tee(1, 10, 10, 90, merger)
  link(forScrews.output, fork('Input1'))
  curve(fork('Output2'), west, south, a.port('Input0'))
  curve(fork('Output3'), east, south, c.port('Input0'))
  curve(a.port('Output0'), south, east, join('Input2'))
  curve(c.port('Output0'), south, west, join('Input3'))
  link(join('Output1'), { position: cm(10, 20, 2) }, fastBelt)

  // Leave corner openings for the two wires between decks.
  const grid = post(1, -14, 10),
    approach = post(1, -18, 17.5),
    rear = post(1, -12, -7),
    inside = post(1, 0, -7)
  const lower = post(2, -18, 8.5),
    upper = post(2, 18, 8.5)
  const outside = post(3, 17.5, -6.5),
    top = post(3, 4.5, -6.5)
  line(grid, press, approach, rear)
  line(rear, inside)
  line(inside, a, c)
  line(approach, lower)
  line(lower, ...plain, upper)
  line(upper, ...internal, outside)
  line(outside, right, top)
  line(top, middle, left)
  return b.build('BL Iron Starter', {
    description:
      '60 iron ore per minute. Collect plates and rods beside the arrow, screws on the opposite side with a Mk.2 belt. Power the marked F1 pole. Keep the three roof stacks open.',
    designerSize: 5,
  })
}

export async function towerDesign(mode: TowerMode): Promise<Blueprint> {
  const tools = await workbench()
  if (mode === 'starter') return starter(tools)
  const { b, add, job, tee, shaft, edge, link, curve, post, line } = tools
  // The bottom deck is continuous. Leave shafts through upper slabs and
  // stagger two edge openings for the inter-floor power cables.
  for (const floor of [1, 2, 3]) {
    for (const x of [-16, -8, 0, 8, 16])
      for (const y of [-16, -8, 0, 8, 16]) {
        if (floor > 1 && ((x === 0 && y === -16) || (Math.abs(x) === 16 && y === 16))) continue
        if (floor === 2 && ((Math.abs(x) === 16 && y === -8) || (x === -16 && y === 8))) continue
        if (floor === 3 && x === 16 && y === 8) continue
        add(foundation, x, y, z(floor) - 0.5)
      }
  }
  const ore = shaft(0, -16, 1, 3, 90, 90)
  const forPlates = shaft(-16, 14, 3, 2, 180, 0),
    forRods = shaft(16, 14, 3, 2, 0, 180)
  const plates = shaft(-16, -9, 2, 1, 180, 90),
    rods = shaft(16, -9, 2, 1, 0, 180)
  link(edge(0), ore.input)
  const feed = tee(3, 0, -10, 90)
  link(ore.output, feed('Input1'))
  const dedicated = mode === 'dedicated'
  const left = job(3, -8, -1, 'Recipe_IngotIron_C', dedicated ? 75 : 100),
    right = job(3, 8, -1, 'Recipe_IngotIron_C', dedicated ? 50 : 100)
  const middle = dedicated ? job(3, 0, -1, 'Recipe_IngotIron_C', 75) : undefined
  curve(feed('Output2'), west, south, left.port('Input0'))
  curve(feed('Output3'), east, south, right.port('Input0'))
  if (middle) {
    // Right-hand smelter draws 15/min once its buffer fills. The other
    // two then share the remaining 45/min and supply only plate presses.
    link(feed('Output1'), middle.port('Input0'))
    const combine = tee(3, -8, 14, 180, merger)
    link(left.port('Output2'), combine('Input2'))
    curve(middle.port('Output2'), south, west, combine('Input1'))
    link(combine('Output1'), forPlates.input)
    curve(right.port('Output2'), south, east, forRods.input)
  } else if (mode === 'balanced') {
    // One 30/min stream plus half of the other goes to the two plate presses.
    const fork = tee(3, 8, 14, 90),
      combine = tee(3, -8, 14, 180, merger)
    link(left.port('Output2'), combine('Input2'))
    link(right.port('Output2'), fork('Input1'))
    link(fork('Output2'), combine('Input1'))
    link(combine('Output1'), forPlates.input)
    link(fork('Output3'), forRods.input)
  } else {
    // A single 60/min line. Once the rod branch fills, it takes 15/min.
    const combine = tee(3, 0, 8, 90, merger),
      fork = tee(3, 0, 14, 90)
    curve(left.port('Output2'), south, east, combine('Input2'))
    curve(right.port('Output2'), south, west, combine('Input3'))
    link(combine('Output1'), fork('Input1'))
    link(fork('Output2'), forPlates.input)
    link(fork('Output3'), forRods.input)
  }
  const pA = job(2, -10, 1, 'Recipe_IronPlate_C', 75, 180),
    pB = job(2, 0, 1, 'Recipe_IronPlate_C', 75, 180)
  const rod = job(2, 10, 1, 'Recipe_IronRod_C', 100, 180)
  const fork = tee(2, -10, 14, 0),
    collect = tee(2, -10, -9, 180, merger)
  link(forPlates.output, fork('Input1'))
  link(fork('Output3'), pA.port('Input0'))
  curve(fork('Output1'), east, north, pB.port('Input0'))
  link(pA.port('Output0'), collect('Input3'))
  curve(pB.port('Output0'), north, west, collect('Input1'))
  link(collect('Output1'), plates.input)
  curve(forRods.output, west, north, rod.port('Input0'))
  curve(rod.port('Output0'), north, east, rods.input)

  // Both final inputs approach the assembler from +Y. Output and ore are
  // adjacent on the outside north edge of the ground deck.
  const sA = job(1, 1.5, 1, 'Recipe_Screw_C', 75),
    sB = job(1, 11.5, 1, 'Recipe_Screw_C', 75)
  const final = job(1, -7, 0, 'Recipe_IronPlateReinforced_C', 100, 180)
  const screws = tee(1, 11.5, -9, 180),
    join = tee(1, 1.5, 14, 180, merger)
  link(rods.output, screws('Input1'))
  link(screws('Output3'), sB.port('Input0'))
  curve(screws('Output1'), west, south, sA.port('Input0'))
  link(sA.port('Output0'), join('Input2'))
  curve(sB.port('Output0'), south, west, join('Input1'))
  curve(join('Output1'), west, north, final.port('Input1'))
  const mid = curve(plates.output, south, east, { position: cm(-12.5, 14, 2) })
  curve(mid, east, north, final.port('Input0'))
  link(final.port('Output0'), edge(-7))

  const grid = post(1, -14, 10),
    turn = post(1, 6.5, 10),
    supply = post(1, 6.5, -5.8)
  const lower = post(2, -11.25, 8),
    upper = post(2, 15, 8)
  const corner = post(3, 11, 8),
    outside = post(3, 12, -6.8),
    top = post(3, dedicated ? -4.25 : -0.5, -6.8)
  line(grid, final, turn, lower)
  line(turn, supply)
  line(supply, sA, sB)
  line(lower, pA, pB, upper)
  line(upper, rod, corner)
  line(corner, outside)
  line(outside, right, top)
  line(top, left)
  if (middle) line(top, middle)

  return b.build(
    'BL Iron Tower ' + (dedicated ? 'Dedicated' : mode === 'balanced' ? 'Balanced' : 'Manifold'),
    {
      description:
        '60 iron ore/min to 5 reinforced iron plates/min. Both ports on the arrow edge. Add power to the ground pole, leave the roof open. ' +
        (dedicated
          ? 'Keep three smelters at 75%, 75% and 50%. Allow time for the feed to settle.'
          : mode === 'balanced'
            ? 'Balanced ingots.'
            : 'Allow time for rods to back up.'),
      designerSize: 5,
    },
  )
}
