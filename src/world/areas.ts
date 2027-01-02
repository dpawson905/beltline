import { addAmounts, byRecipe, nameOf, primary, type Amounts } from '../core/catalog'
import { INITIAL, MAX_RATE, MIN_RATE, readProject, type Project } from '../core/project'
import { guide } from '../core/guide'
import { START_GUIDE } from '../core/guideConfig'
import { diagnose, type World, type Path, type XYZ } from './data'
import type { XY } from './land'

export type Area = { name: string; west: number; north: number; east: number; south: number }
export function rectangle(a: XY, b: XY, name = 'Factory'): Area {
  return {
    name,
    west: Math.min(a.x, b.x),
    north: Math.min(a.y, b.y),
    east: Math.max(a.x, b.x),
    south: Math.max(a.y, b.y),
  }
}
export function contains(b: Area, x: number, y: number) {
  return x >= b.west && x <= b.east && y >= b.north && y <= b.south
}
export function areaFrame(b: Area) {
  return {
    x: (b.west + b.east) / 2,
    y: (b.north + b.south) / 2,
    z: 0,
    width: Math.max(16, b.east - b.west) + 16,
    depth: Math.max(16, b.south - b.north) + 16,
    height: 30,
  }
}

// Clip each segment parametrically, including a belt crossing the entire area
// with both endpoints outside. Preserve its elevation at the two boundaries.
function segment(b: Area, a: XYZ, c: XYZ): [XYZ, XYZ] | undefined {
  let start = 0,
    end = 1
  for (const [axis, min, max] of [
    [0, b.west, b.east],
    [1, b.north, b.south],
  ] as const) {
    const d = c[axis] - a[axis]
    if (!d) {
      if (a[axis] < min || a[axis] > max) return
      continue
    }
    const u = (min - a[axis]) / d,
      v = (max - a[axis]) / d
    start = Math.max(start, Math.min(u, v))
    end = Math.min(end, Math.max(u, v))
    if (start >= end) return
  }
  const at = (t: number): XYZ =>
    t === 0
      ? a
      : t === 1
        ? c
        : [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t]
  return [at(start), at(end)]
}
export function areaWorld(world: World, b: Area): World {
  const places = world.places.filter((p) => contains(b, p.at[0], p.at[1]))
  const ids = new Set(places.map((p) => p.id))
  const paths: Path[] = []
  for (const p of world.paths) {
    let piece: Path | undefined
    let n = 0
    for (let i = 1; i < p.points.length; i++) {
      const clipped = segment(b, p.points[i - 1], p.points[i])
      if (!clipped) {
        piece = undefined
        continue
      }
      if (!piece || piece.points.at(-1) !== clipped[0]) {
        const id = n ? p.id + '-section-' + n : p.id
        piece = { ...p, id, points: [clipped[0]] }
        paths.push(piece)
        ids.add(id)
        n++
      }
      piece.points.push(clipped[1])
    }
  }
  const bases = world.bases.filter(([x, y]) => contains(b, x, y))
  const ramps = world.ramps?.filter(([x, y]) => contains(b, x, y))
  const shell = world.shell?.map((s) => ({
    ...s,
    parts: s.parts.filter(([x, y]) => contains(b, x, y)),
  }))
  const landmarks = world.landmarks?.filter(({ at }) => contains(b, at[0], at[1]))
  const wires = world.wires?.filter((w) => ids.has(w.from.id) && ids.has(w.to.id))
  const links = world.links.filter(([from, to]) => ids.has(from) && ids.has(to))
  return {
    ...world,
    name: b.name,
    places,
    paths,
    bases,
    ramps,
    shell,
    landmarks,
    links,
    wires,
    trains: world.trains?.filter(
      (t) => t.vehicles.some((id) => ids.has(id)) || t.stops.some((s) => s.id && ids.has(s.id)),
    ),
  }
}

// Static balance, in /min, at the saved clocks. No assumed ore extraction
// without a measured node. Material can still be in a buffer or an import.
export function areaBalance(w: World) {
  const made: Amounts = {},
    consumed: Amounts = {},
    choices = new Map<string, Map<string, number>>()
  let active = 0,
    standby = 0,
    unrated = 0
  for (const p of w.places) {
    if (p.kind !== 'machine') continue
    const r = p.recipe && byRecipe.get(p.recipe)
    if (p.paused) {
      standby++
      continue
    }
    if (!r) {
      unrated++
      continue
    }
    const cycles = ((60 / r.seconds) * p.clock) / 100
    if (!Number.isFinite(cycles) || cycles <= 0 || !(p.boost > 0)) {
      unrated++
      continue
    }
    addAmounts(made, r.outputs, cycles * p.boost)
    addAmounts(consumed, r.inputs, cycles)
    active++
    const id = primary(r)
    const options = choices.get(id) ?? new Map<string, number>()
    options.set(r.id, (options.get(r.id) ?? 0) + r.outputs[id] * cycles * p.boost)
    choices.set(id, options)
  }
  const inputs: Amounts = {},
    outputs: Amounts = {},
    recipes: Record<string, string> = {}
  let mixed = 0
  for (const id of new Set([...Object.keys(made), ...Object.keys(consumed)])) {
    const net = (made[id] ?? 0) - (consumed[id] ?? 0)
    if (net > 0.00001) outputs[id] = net
    if (net < -0.00001) inputs[id] = -net
  }
  for (const [id, candidates] of choices) {
    if (candidates.size > 1) mixed++
    recipes[id] = [...candidates].sort((a, b) => b[1] - a[1])[0][0]
  }
  const targets = Object.keys(recipes)
    .filter((id) => made[id] >= MIN_RATE)
    .sort(
      (a, b) =>
        Number(!!outputs[b]) - Number(!!outputs[a]) ||
        Number(!!consumed[a]) - Number(!!consumed[b]) ||
        nameOf(a).localeCompare(nameOf(b)),
    )
  return {
    made,
    consumed,
    inputs,
    outputs,
    targets,
    recipes,
    mixed,
    active,
    standby,
    unrated,
    issues: diagnose(w),
  }
}

export function rebuildArea(
  report: ReturnType<typeof areaBalance>,
  settings: Project,
  name: string,
  product: string,
  rate: number,
  includeOthers = false,
) {
  if (!report.targets.includes(product))
    throw new Error('Select a product with an active recipe in this factory.')
  const others = includeOthers
    ? report.targets.filter((k) => k !== product && report.outputs[k] >= MIN_RATE)
    : []
  if (others.length > 8)
    throw new Error(
      'Select a smaller factory to include all its outputs. The guide supports up to eight additional products.',
    )
  if (rate < MIN_RATE || rate > MAX_RATE || !Number.isFinite(rate))
    throw new Error('Use a target between 0.01 and 100,000 per minute.')
  const p = readProject({
    ...INITIAL,
    miner: settings.miner,
    purity: settings.purity,
    belt: settings.belt,
    pipe: settings.pipe,
    name: (name.trim() || nameOf(product)).slice(0, 64),
    product,
    rate,
    overrides: report.recipes,
    guide: {
      ...START_GUIDE,
      source: 'plan',
      growth: 'up',
      style: 'micro',
      smoke: settings.guide?.smoke ?? settings.route?.smoke ?? START_GUIDE.smoke,
      reserve: others.length ? { [product]: rate } : {},
      goals: others.map((item) => ({ item, rate: report.outputs[item] })),
    },
  })
  const g = guide(p)
  return { project: p, g }
}
