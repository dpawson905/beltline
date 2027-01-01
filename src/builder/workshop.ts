import {
  belts,
  byRecipe,
  designers,
  envelope,
  nameOf,
  parts as prices,
  primary,
  recipes,
} from '../core/catalog.ts'
import { addAmounts, items, machines, type Amounts, type Recipe } from '../core/catalog.ts'

// A blueprint being designed by hand. Meters from the designer's center, X
// east and Z south. Heading 0 runs east and each turn adds 90° clockwise.
export type Part = {
  id: string
  type: string
  x: number
  z: number
  turn: number
  floor: number
  recipe?: string
  clock?: number
  // Boundary connections: what arrives, and how much of it.
  item?: string
  rate?: number
  // Floor lifts: the level they lead to, and the exit turn relative to the entry.
  to?: number
  exit?: number
}
export type PathPoint = [x: number, z: number, raised: 0 | 1]
export type PortRef = { part: string; port: number }
export type Belt = { id: string; from: PortRef; to: PortRef; tier: number; path?: PathPoint[] }
export type Goal = { item: string; rate: number }
// In percent, with three power shards.
export const FASTEST = 250
export const shardsFor = (clock = 100) => Math.max(0, Math.ceil((clock - 100) / 50 - 1e-6))
export type Want = { recipe: string; count: number; clock: number }
export type Board = {
  name: string
  tier: number
  floors: number
  belt: number
  parts: Part[]
  belts: Belt[]
  goal?: Goal
  // Machines a production plan asks for, and the lesson this board belongs to.
  want?: Want[]
  lesson?: string
}

export const SPLITTER = 'Build_ConveyorAttachmentSplitter_C',
  MERGER = 'Build_ConveyorAttachmentMerger_C',
  LIFT = 'lift',
  INPUT = 'input',
  OUTPUT = 'output'
export const FLOOR = 12
export const MAX_PARTS = 120
type Slot = [name: string, x: number, z: number, turn: number]
type Kit = { in: Slot[]; out: Slot[]; box: [number, number, number, number]; tall: number }
// Sockets relative to the building's own origin, as the game stores them,
// turned so that everything flows east at heading 0.
const sockets: Record<string, Pick<Kit, 'in' | 'out'>> = {
  Build_SmelterMk1_C: { in: [['Input0', -3, 0, 0]], out: [['Output2', 2, 0, 0]] },
  Build_ConstructorMk1_C: { in: [['Input0', -3, 0, 0]], out: [['Output0', 3, 0, 0]] },
  Build_FoundryMk1_C: {
    in: [
      ['Input0', -3, -2, 0],
      ['Input1', -3, 2, 0],
    ],
    out: [['Output2', 2, 2, 0]],
  },
  Build_AssemblerMk1_C: {
    in: [
      ['Input0', -6, -2, 0],
      ['Input1', -6, 2, 0],
    ],
    out: [['Output0', 5, 0, 0]],
  },
  Build_ManufacturerMk1_C: {
    in: [
      ['Input0', -8.75, -6, 0],
      ['Input1', -8.75, -2, 0],
      ['Input2', -8.75, 2, 0],
      ['Input3', -8.75, 6, 0],
    ],
    out: [['Output0', 8, 0, 0]],
  },
}
export const machineTypes = Object.keys(sockets)
const kits: Record<string, Kit> = {
  [SPLITTER]: {
    in: [['Input1', -1, 0, 0]],
    out: [
      ['Output1', 1, 0, 0],
      ['Output2', 0, 1, 1],
      ['Output3', 0, -1, 3],
    ],
    box: [-2, -2, 2, 2],
    tall: 2,
  },
  [MERGER]: {
    in: [
      ['Input1', -1, 0, 0],
      ['Input2', 0, 1, 3],
      ['Input3', 0, -1, 1],
    ],
    out: [['Output1', 1, 0, 0]],
    box: [-2, -2, 2, 2],
    tall: 2,
  },
  [LIFT]: { in: [['', 0, 0, 0]], out: [['', 0, 0, 0]], box: [-1, -1, 1, 1], tall: 2 },
  [INPUT]: { in: [], out: [['', 0, 0, 0]], box: [-1, -1, 1, 1], tall: 2 },
  [OUTPUT]: { in: [['', 0, 0, 0]], out: [], box: [-1, -1, 1, 1], tall: 2 },
}
for (const type of machineTypes) {
  const { size, center } = envelope(type)
  const [w, d, h] = size
  kits[type] = {
    ...sockets[type],
    box: [center[1] - d / 2, -center[0] - w / 2, center[1] + d / 2, -center[0] + w / 2],
    tall: h,
  }
}
export const kitOf = (type: string): Kit => kits[type]
export const isMachine = (type: string) => machineTypes.includes(type)
export const isEdge = (type: string) => type === INPUT || type === OUTPUT
export const spin = (x: number, z: number, turn: number): [number, number] =>
  [
    [x, z],
    [-z, x],
    [-x, -z],
    [z, -x],
  ][((turn % 4) + 4) % 4] as [number, number]
export const steps: [number, number][] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
]
export type Port = {
  ref: PortRef
  name: string
  x: number
  z: number
  turn: number
  floor: number
  out: boolean
}
// Inputs come first. The index into this list is what a belt stores.
export function portsOf(p: Part): Port[] {
  const kit = kits[p.type]
  return [...kit.in, ...kit.out].map(([name, x, z, turn], port) => {
    const [dx, dz] = spin(x, z, p.turn)
    const out = port >= kit.in.length
    const lift = p.type === LIFT && out
    return {
      ref: { part: p.id, port },
      name,
      x: p.x + dx,
      z: p.z + dz,
      turn: (p.turn + turn + (lift ? (p.exit ?? 0) : 0)) % 4,
      floor: lift ? (p.to ?? p.floor) : p.floor,
      out,
    }
  })
}
export type Box = [x0: number, z0: number, x1: number, z1: number]
export function boxOf(p: Part): Box {
  const [a, b, c, d] = kits[p.type].box
  const [x0, z0] = spin(a, b, p.turn),
    [x1, z1] = spin(c, d, p.turn)
  return [p.x + Math.min(x0, x1), p.z + Math.min(z0, z1), p.x + Math.max(x0, x1), p.z + Math.max(z0, z1)]
}
export const sizeOf = (b: Pick<Board, 'tier'>) => designers[b.tier - 1]
export const span = (p: Part): [number, number] =>
  p.type === LIFT
    ? [Math.min(p.floor, p.to ?? p.floor), Math.max(p.floor, p.to ?? p.floor)]
    : [p.floor, p.floor]
export const findPart = (b: Board, id: string) => b.parts.find((p) => p.id === id)
export const findPort = (b: Board, r: PortRef) => {
  const p = findPart(b, r.part)
  return p && portsOf(p)[r.port]
}
export const same = (a: PortRef, b: PortRef) => a.part === b.part && a.port === b.port
export const beltAt = (b: Board, r: PortRef) => b.belts.find((l) => same(l.from, r) || same(l.to, r))
export const maxFloors = (tier: number) => Math.floor((designers[tier - 1] - 9) / FLOOR) + 1
export function freshId(b: Board, prefix: string) {
  let n = 1
  const used = new Set([...b.parts, ...b.belts].map((v) => v.id))
  while (used.has(prefix + n)) n++
  return prefix + n
}
export function labelOf(p: Part) {
  if (p.type === LIFT) return 'Floor lift'
  if (p.type === INPUT) return (p.item ? nameOf(p.item) : 'Items') + ' input'
  if (p.type === OUTPUT) return 'Output'
  if (p.type === SPLITTER) return 'Splitter'
  if (p.type === MERGER) return 'Merger'
  if (p.recipe) return nameOf(primary(byRecipe.get(p.recipe)!)) + ' ' + nameOf(p.type).toLowerCase()
  return nameOf(p.type)
}

// Why a part cannot stand where it is, or nothing when it can.
export function blockedBy(b: Board, p: Part): string {
  const half = sizeOf(b) / 2
  const [x0, z0, x1, z1] = boxOf(p)
  if (isEdge(p.type)) {
    if (Math.abs(p.x) > half || Math.abs(p.z) > half) return 'Outside the designer'
  } else if (x0 < -half || x1 > half || z0 < -half || z1 > half) return 'Outside the designer'
  const [low, high] = span(p)
  if (low < 1 || high > b.floors) return 'There is no floor there'
  if (p.type === LIFT && low === high) return 'Needs another floor'
  const top = 1 + (high - 1) * FLOOR + kits[p.type].tall
  if (top > sizeOf(b)) return 'Too tall for this designer'
  if (p.floor < b.floors && kits[p.type].tall > FLOOR - 1) return 'Too tall below another floor'
  for (const o of b.parts) {
    if (o.id === p.id) continue
    const [a, c] = span(o)
    if (a > high || c < low) continue
    const [u0, v0, u1, v1] = boxOf(o)
    if (x0 < u1 - 0.01 && x1 > u0 + 0.01 && z0 < v1 - 0.01 && z1 > v0 + 0.01)
      return 'Overlaps ' + labelOf(o)
  }
  return ''
}
// Boundary connections sit on the designer's edge and face in or out.
export function settle(b: Board, p: Part): Part {
  if (!isEdge(p.type)) return { ...p, x: Math.round(p.x), z: Math.round(p.z) }
  const half = sizeOf(b) / 2,
    clamp = (v: number) => Math.max(1 - half, Math.min(half - 1, Math.round(v)))
  const west = p.x + half,
    east = half - p.x,
    north = p.z + half,
    south = half - p.z
  const near = Math.min(west, east, north, south)
  const inward = near === west ? 0 : near === north ? 1 : near === east ? 2 : 3
  const [dx, dz] = steps[inward]
  return {
    ...p,
    x: dx ? -dx * half : clamp(p.x),
    z: dz ? -dz * half : clamp(p.z),
    turn: p.type === INPUT ? inward : (inward + 2) % 4,
  }
}

// Recipes the builder knows: solid parts only, one product, in a machine above.
export const builderRecipes = recipes.filter(
  (r) =>
    machineTypes.includes(r.machine) &&
    Object.keys(r.outputs).length === 1 &&
    [...Object.keys(r.inputs), ...Object.keys(r.outputs)].every((i) => !items[i].fluid),
)
export function ratesOf(p: Part): { inputs: Amounts; output?: [string, number]; recipe?: Recipe } {
  const recipe = p.recipe ? byRecipe.get(p.recipe) : undefined
  if (!recipe) return { inputs: {} }
  const per = ((60 / recipe.seconds) * (p.clock ?? 100)) / 100
  return {
    recipe,
    inputs: Object.fromEntries(Object.entries(recipe.inputs).map(([k, n]) => [k, n * per])),
    output: [primary(recipe), recipe.outputs[primary(recipe)] * per],
  }
}
export const powerOf = (b: Board) =>
  b.parts.reduce((sum, p) => {
    const m = machines[p.type]
    return m && p.recipe ? sum + m.power * ((p.clock ?? 100) / 100) ** m.exponent : sum
  }, 0)
// Shafts need an opening through every slab above their lowest floor.
export function slabTiles(b: Board) {
  const half = sizeOf(b) / 2
  const tiles: { x: number; z: number; floor: number }[] = []
  for (let floor = 1; floor <= b.floors; floor++)
    for (let x = 4 - half; x < half; x += 8)
      for (let z = 4 - half; z < half; z += 8) {
        const open = b.parts.some((p) => {
          if (p.type !== LIFT) return false
          const [low, high] = span(p)
          return floor > low && floor <= high && Math.abs(p.x - x) < 5 && Math.abs(p.z - z) < 5
        })
        if (!open) tiles.push({ x, z, floor })
      }
  return tiles
}
export const beltLength = (path: PathPoint[] = []) =>
  path.slice(1).reduce((n, p, i) => n + Math.abs(p[0] - path[i][0]) + Math.abs(p[1] - path[i][1]), 0)
export const crossings = (l: Belt) =>
  (l.path ?? []).filter((p, i, all) => i > 0 && p[2] && !all[i - 1][2]).length
export function materialsOf(b: Board) {
  const total: Amounts = {}
  const sections = (m: number) => Math.max(1, Math.ceil(m / 2))
  for (const p of b.parts) {
    if (machines[p.type]) addAmounts(total, machines[p.type].cost)
    if (p.type === SPLITTER) addAmounts(total, prices.splitter)
    if (p.type === MERGER) addAmounts(total, prices.merger)
    if (p.type === LIFT)
      addAmounts(total, prices.lifts[b.belt - 1], sections(FLOOR * (span(p)[1] - span(p)[0])))
  }
  for (const l of b.belts) {
    addAmounts(total, prices.belts[l.tier - 1], sections(beltLength(l.path)))
    addAmounts(total, prices.lifts[l.tier - 1], crossings(l) * 2 * sections(4))
  }
  addAmounts(total, prices.foundation, slabTiles(b).length)
  return total
}
export function emptyBoard(name = 'My blueprint', tier = 1): Board {
  return { name, tier, floors: 1, belt: 1, parts: [], belts: [] }
}

// Read a stored or imported design. Anything unknown is refused.
export function readBoard(value: unknown): Board {
  const bad = (): never => {
    throw new Error('This is not a Beltline blueprint design, or it uses unknown parts.')
  }
  const b = value as Board
  const whole = (n: unknown, low: number, high: number) =>
    typeof n === 'number' && Number.isInteger(n) && n >= low && n <= high
  const amount = (n: unknown, high: number) =>
    typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= high
  if (!b || typeof b !== 'object' || typeof b.name !== 'string' || !b.name.trim()) bad()
  if (!whole(b.tier, 1, designers.length) || !whole(b.belt, 1, belts.length)) bad()
  if (!whole(b.floors, 1, maxFloors(b.tier))) bad()
  if (!Array.isArray(b.parts) || !Array.isArray(b.belts)) bad()
  if (b.parts.length > MAX_PARTS || b.belts.length > MAX_PARTS * 3) bad()
  const text = (s: unknown) => typeof s === 'string' && /^[\w-]{1,40}$/.test(s)
  const parts = b.parts.map((p): Part => {
    if (!p || !text(p.id) || !Object.hasOwn(kits, p.type)) return bad()
    if (![p.x, p.z].every((n) => typeof n === 'number' && Number.isInteger(n) && Math.abs(n) <= 24))
      return bad()
    if (!whole(p.turn, 0, 3) || !whole(p.floor, 1, b.floors)) return bad()
    if (p.recipe !== undefined && !builderRecipes.some((r) => r.id === p.recipe && r.machine === p.type))
      return bad()
    if (p.item !== undefined && (!Object.hasOwn(items, p.item) || items[p.item].fluid)) return bad()
    if (p.clock !== undefined && (!amount(p.clock, FASTEST) || p.clock < 1)) return bad()
    if (p.rate !== undefined && !amount(p.rate, 1200)) return bad()
    if (p.type === LIFT && (!whole(p.to, 1, b.floors) || !whole(p.exit ?? 0, 0, 3))) return bad()
    const { id, type, x, z, turn, floor, recipe, clock, item, rate, to, exit } = p
    return JSON.parse(
      JSON.stringify({ id, type, x, z, turn, floor, recipe, clock, item, rate, to, exit }),
    ) as Part
  })
  if (new Set(parts.map((p) => p.id)).size !== parts.length) bad()
  const used = new Set<string>()
  const find = (r: PortRef, out: boolean) => {
    const p = parts.find((v) => v.id === r?.part)
    const port = p && portsOf(p)[r.port]
    const key = r?.part + ':' + r?.port
    if (!port || port.out !== out || used.has(key)) return bad()
    used.add(key)
    return { part: r.part, port: r.port }
  }
  const lines = b.belts.map((l): Belt => {
    if (!l || !text(l.id) || !whole(l.tier, 1, belts.length)) return bad()
    return { id: l.id, from: find(l.from, true), to: find(l.to, false), tier: l.tier }
  })
  const goal =
    b.goal && Object.hasOwn(items, b.goal.item) && amount(b.goal.rate, 1e5)
      ? { item: b.goal.item, rate: b.goal.rate }
      : undefined
  const want = Array.isArray(b.want)
    ? b.want
        .slice(0, 60)
        .filter(
          (w) =>
            builderRecipes.some((r) => r.id === w?.recipe) &&
            whole(w.count, 1, 1e6) &&
            amount(w.clock, 100),
        )
        .map(({ recipe, count, clock }) => ({ recipe, count, clock }))
    : []
  return {
    name: b.name.trim().slice(0, 40),
    tier: b.tier,
    floors: b.floors,
    belt: b.belt,
    parts,
    belts: lines,
    ...(goal ? { goal } : {}),
    ...(want.length ? { want } : {}),
    ...(text(b.lesson) ? { lesson: b.lesson } : {}),
  }
}
export const primaryOf = (p: Part) => (p.recipe ? primary(byRecipe.get(p.recipe)!) : undefined)
