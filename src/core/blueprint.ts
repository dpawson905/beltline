import { addAmounts, designers, machines, type Amounts } from './catalog'
import type { Plan, Step } from './plan'

export type Rect = { x: number; y: number; w: number; d: number }
type Slot = { step: Step; ordinal: number; size: number[] }
type Tile = Rect & { slot: Slot; rotated: boolean }
type Bin = { free: Rect[]; tiles: Tile[] }
export type BlueprintOptions = { tier: number; gap: number }
export const DEFAULT_DESIGN: BlueprintOptions = { tier: 1, gap: 1 }
export const MAX_PLACEMENTS = 512
export type Placement = {
  id: string
  machine: string
  recipe: string
  item: string
  clock: number
  boost: number
  x: number
  y: number
  yaw: 0 | 90
  width: number
  depth: number
  height: number
  origin: [number, number, number]
}
export type Module = {
  number: number
  placements: Placement[]
  inputs: Amounts
  outputs: Amounts
  materials: Amounts
  occupied: number
  height: number
}
export type Exception = { item: string; machine?: string; count: number; reason: string }
export type Blueprint = {
  format: 'beltline.layout'
  version: 1
  tier: number
  size: number
  gap: number
  modules: Module[]
  excluded: Exception[]
  external: Amounts
  placed: number
  trialCount: number
  routeScore: number
}
const round = (v: number) => Number(v.toFixed(5))
const eps = 0.000001
function contains(a: Rect, b: Rect) {
  return (
    a.x <= b.x + eps && a.y <= b.y + eps && a.x + a.w >= b.x + b.w - eps && a.y + a.d >= b.y + b.d - eps
  )
}
// Maintain maximal free rectangles. They may overlap each other, but never
// placed envelopes. All dimensions include half the aisle at both edges.
export function cut(free: Rect[], used: Rect) {
  const next: Rect[] = []
  for (const f of free) {
    const r = f.x + f.w,
      b = f.y + f.d,
      x = used.x + used.w,
      y = used.y + used.d
    if (r <= used.x + eps || b <= used.y + eps || x <= f.x + eps || y <= f.y + eps) {
      next.push(f)
      continue
    }
    if (used.x > f.x + eps) next.push({ ...f, w: used.x - f.x })
    if (used.y > f.y + eps) next.push({ ...f, d: used.y - f.y })
    if (x < r - eps) next.push({ ...f, x, w: r - x })
    if (y < b - eps) next.push({ ...f, y, d: b - y })
  }
  return next.filter(
    (r, i) => !next.some((v, j) => i !== j && contains(v, r) && (i > j || !contains(r, v))),
  )
}
function pack(list: Slot[], size: number, gap: number, strategy: number) {
  const bins: Bin[] = []
  for (const slot of list) {
    let best: Tile | undefined
    let home: Bin | undefined
    let score = Infinity
    for (let i = 0; i <= bins.length; i++) {
      if (i === bins.length) {
        if (best) break
        bins.push({ tiles: [], free: [{ x: 0, y: 0, w: size, d: size }] })
      }
      const bin = bins[i]
      for (const r of bin.free) {
        for (const rotated of [false, true]) {
          const w = slot.size[rotated ? 1 : 0] + gap,
            d = slot.size[rotated ? 0 : 1] + gap
          if (w > r.w + eps || d > r.d + eps) continue
          const u = r.w - w,
            v = r.d - d
          const s =
            strategy === 0
              ? Math.min(u, v) * 100 + Math.max(u, v)
              : strategy === 1
                ? r.w * r.d - w * d
                : strategy === 2
                  ? (r.y + d) * 100 + r.x
                  : (r.x + w) * 100 + r.y
          if (s < score - eps) {
            home = bin
            best = { x: r.x, y: r.y, w, d, slot, rotated }
            score = s
          }
        }
      }
      if (!best && i === bins.length - 1 && !bin.tiles.length)
        throw new Error('Machine exceeds the selected designer.')
    }
    if (!home || !best) throw new Error('Could not pack this plan.')
    home.free = cut(home.free, best)
    home.tiles.push(best)
  }
  return bins
}
// Proxy for plumbing effort. Score each downstream machine by its Manhattan
// distance to the nearest producer of each required part. Add a module-width
// penalty per boundary. This is not a conveyor route or travel-time estimate.
function routingScore(bins: Bin[], size: number) {
  const centers = new Map<string, { x: number; y: number; bin: number }[]>()
  for (const [bin, b] of bins.entries())
    for (const t of b.tiles) {
      for (const item of Object.keys(t.slot.step.outputs)) {
        const points = centers.get(item) ?? []
        points.push({ x: t.x + t.w / 2, y: t.y + t.d / 2, bin })
        centers.set(item, points)
      }
    }
  let score = 0
  for (const [bin, b] of bins.entries())
    for (const t of b.tiles) {
      for (const item of Object.keys(t.slot.step.inputs)) {
        const points = centers.get(item)
        if (!points) continue
        let cost = Infinity
        for (const p of points)
          cost = Math.min(
            cost,
            Math.abs(t.x + t.w / 2 - p.x) + Math.abs(t.y + t.d / 2 - p.y) + size * Math.abs(p.bin - bin),
          )
        score += cost
      }
    }
  return round(score)
}
function moduleFor(b: Bin, i: number, gap: number): Module {
  const inputs: Amounts = {},
    outputs: Amounts = {},
    materials: Amounts = {}
  const placements: Placement[] = b.tiles.map((t) => {
    const { step, ordinal, size } = t.slot
    const machine = step.machine!
    const m = machines[machine]
    addAmounts(materials, m.cost)
    addAmounts(inputs, step.inputs, 1 / step.count)
    addAmounts(outputs, step.outputs, 1 / step.count)
    const x = round(t.x + t.w / 2),
      y = round(t.y + t.d / 2)
    const [u, v] = m.center
    return {
      id: step.item + '-' + ordinal,
      machine,
      recipe: step.recipe!.id,
      item: step.item,
      clock: step.clock,
      boost: step.factor,
      x,
      y,
      yaw: t.rotated ? 90 : 0,
      width: round(t.w - gap),
      depth: round(t.d - gap),
      height: size[2],
      origin: [round(x - (t.rotated ? -v : u)), round(y - (t.rotated ? u : v)), 0],
    }
  })
  for (const k of new Set([...Object.keys(inputs), ...Object.keys(outputs)])) {
    const net = (inputs[k] ?? 0) - (outputs[k] ?? 0)
    if (net > eps) inputs[k] = round(net)
    else delete inputs[k]
    if (net < -eps) outputs[k] = round(-net)
    else delete outputs[k]
  }
  return {
    number: i + 1,
    placements,
    inputs,
    outputs,
    materials,
    occupied: round(placements.reduce((s, t) => s + t.width * t.depth, 0)),
    height: Math.max(...placements.map((p) => p.height)),
  }
}
export function designBlueprint(
  p: Pick<Plan, 'steps' | 'required' | 'counts'>,
  opts: BlueprintOptions = DEFAULT_DESIGN,
): Blueprint {
  const { tier, gap } = opts,
    size = designers[tier - 1]
  if (!size || !Number.isInteger(tier) || !Number.isFinite(gap) || gap < 0 || gap > 8)
    throw new Error('Choose designer 1 to 3 and a 0 to 8 m aisle.')
  const list: Slot[] = [],
    excluded: Exception[] = [],
    external: Amounts = { ...p.required }
  for (const step of p.steps) {
    const { machine, item, count } = step
    if (!machine) continue
    if (!step.recipe) {
      excluded.push({ item, machine, count, reason: 'Place on the resource site.' })
      continue
    }
    const dimensions = machines[machine].size
    if (Math.max(dimensions[0], dimensions[1]) + gap > size + eps || dimensions[2] > size + eps) {
      excluded.push({
        item,
        machine,
        count,
        reason: 'Clearance exceeds this designer or aisle. Build separately.',
      })
      external[item] = step.rate
      continue
    }
    if (count + list.length > MAX_PLACEMENTS)
      throw new Error(
        `Limit each layout to ${MAX_PLACEMENTS} production machines. Split the line or reduce the target.`,
      )
    for (let ordinal = 1; ordinal <= count; ordinal++) list.push({ step, ordinal, size: dimensions })
  }
  if (p.counts.Build_FrackingSmasher_C)
    excluded.push({
      item: 'Desc_NitrogenGas_C',
      machine: 'Build_FrackingSmasher_C',
      count: p.counts.Build_FrackingSmasher_C,
      reason: 'Place on a resource well.',
    })
  const area = (t: Slot) => t.size[0] * t.size[1]
  const long = (t: Slot) => Math.max(t.size[0], t.size[1])
  const sorts: ((a: Slot, b: Slot) => number)[] = [
    (a, b) => area(b) - area(a),
    (a, b) => long(b) - long(a),
    (a, b) => a.step.rank - b.step.rank || area(b) - area(a),
    (a, b) => b.step.rank - a.step.rank || area(b) - area(a),
    (a, b) => Math.min(b.size[0], b.size[1]) - Math.min(a.size[0], a.size[1]),
  ]
  let best: Bin[] | undefined,
    score = Infinity,
    trialCount = 0
  for (const sort of sorts) {
    const sorted = list.slice().sort(sort)
    for (let strategy = 0; strategy < 4; strategy++) {
      const trial = pack(sorted, size, gap, strategy)
      trialCount++
      if (best && trial.length > best.length) continue
      const cost = routingScore(trial, size)
      if (!best || trial.length < best.length || cost < score) {
        best = trial
        score = cost
      }
    }
  }
  return {
    format: 'beltline.layout',
    version: 1,
    tier,
    size,
    gap,
    modules: best!.map((b, i) => moduleFor(b, i, gap)),
    excluded,
    external,
    placed: list.length,
    trialCount,
    routeScore: score,
  }
}
