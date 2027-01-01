import { netTrade } from '../core/delivery'
import { cleanCost } from './packing'
import { byRecipe, items } from '../core/catalog'
import type { SmokeRule } from '../core/roof'
import type { ArtCatalog } from '../core/art'
import type { World, XYZ } from './data'
import { worldLayout } from './layout'
import { ventReport } from './exhaust'
import type { Template } from './site'

// Site snapshots retain placement geometry and the blueprint shopping list.
// Do not retain raw blueprint bytes, inventories, player labels or save data.
export function siteGeometry(w: World): World {
  if (w.source !== 'blueprint') throw new Error('Select an .sbp blueprint to preview on this map.')
  const { places, paths, bases, wires, dimensions, links } = w
  if (!places.length && !bases.length && !paths.length)
    throw new Error('No supported machines, foundations or routes in this blueprint.')
  return {
    source: 'blueprint',
    cost: cleanCost(w.cost),
    name: w.name.slice(0, 128),
    places: places.map(({ at, actor, type, id, kind, yaw, size, recipe, boost, clock, paused }) => ({
      at,
      actor,
      type,
      id,
      kind,
      yaw,
      size,
      paused: paused === true,
      boost: boost >= 1 && boost <= 2 ? boost : 1,
      clock: clock >= 1 && clock <= 250 ? clock : 100,
      recipe: recipe && byRecipe.has(recipe) ? recipe : undefined,
    })),
    paths,
    bases,
    wires,
    dimensions,
    links,
  }
}

// Trace a terminal to the first machines on its line. Mixed ingredients,
// loops and storage give no unambiguous answer. Suppress rates for shared
// feeds, e.g. one arm of a splitter whose allocation is unknown.
function terminalTracer(w: World) {
  const downstream = new Map<string, string[]>(),
    upstream = new Map<string, string[]>()
  for (const [a, b] of w.links) {
    downstream.set(a, [...(downstream.get(a) ?? []), b])
    upstream.set(b, [...(upstream.get(b) ?? []), a])
  }
  const places = new Map(w.places.map((p) => [p.id, p]))
  const belts = new Set(w.paths.filter((p) => p.kind === 'belt').map((p) => p.id))
  let budget = Math.min(40000, Math.max(1200, 10 * w.links.length))
  return (start: string, entry: boolean) => {
    const walk = entry ? downstream : upstream,
      other = entry ? upstream : downstream
    const open = new Set([start])
    let item: string | undefined,
      rate = 0,
      shared = false
    for (const id of open) {
      if (--budget < 0) return
      const m = places.get(id)
      const links = other.get(id) ?? []
      if (links.filter((n) => belts.has(n)).length > 1) shared = true
      if (m?.kind === 'machine') {
        const r = byRecipe.get(m.recipe ?? '')
        if (!r) return
        const flow = entry ? r.inputs : r.outputs
        const solid = Object.keys(flow).filter((k) => items[k] && !items[k].fluid)
        if (solid.length !== 1 || (item && item !== solid[0])) return
        item = solid[0]
        rate += ((flow[item] * 0.6 * m.clock) / r.seconds) * (entry ? 1 : m.boost)
        continue
      }
      if (!belts.has(id) && m?.kind !== 'logistics') return
      const next = walk.get(id)
      if (!next?.length) return
      for (const n of next) {
        if (open.has(n)) return
        open.add(n)
      }
    }
    return item ? { item, rate: shared ? undefined : Math.round(rate * 1000) / 1000 } : undefined
  }
}
export function blueprintTemplate(w: World, smoke: SmokeRule, art?: ArtCatalog | null): Template {
  const { dimensions: box } = w
  if (
    w.source !== 'blueprint' ||
    !box ||
    !box.every((n) => Number.isFinite(n) && n > 0) ||
    box[0] * box[1] > 64 * 4096
  )
    throw new Error(
      'This blueprint needs a valid Designer footprint of up to 4,096 tiles. Open it separately in Save explorer.',
    )
  const nx = Math.ceil(box[0] / 8),
    ny = Math.ceil(box[1] / 8)
  const levels = new Set(w.bases.map(([, , z, , h]) => Math.round((z + (h ?? 1) / 2) * 100) / 100))
  const datum = levels.size ? Array.from(levels).reduce((m, n) => Math.min(m, n), Infinity) : 0
  let height = 0
  const inspect = ([x, y, z]: XYZ, h = 0) => {
    if (![x, y, z, h].every(Number.isFinite)) throw new Error('Missing blueprint coordinates.')
    height = Math.max(height, z + h - datum)
  }
  for (const m of w.places) inspect(m.at, m.size[2])
  for (const p of w.paths) for (const v of p.points) inspect(v, 1)
  for (const [x, y, z] of w.bases) inspect([x, y, z], 0.5)
  const layout = worldLayout(
    w,
    { width: nx * 8, depth: ny * 8, x: 0, y: 0, z: datum, height: Math.max(height, 1) },
    art,
  )
  // An open input has no incoming edge. An open output has no outgoing edge.
  const ends = new Set(w.links.map(([, to]) => to)),
    starts = new Set(w.links.map(([from]) => from))
  const trace = terminalTracer(w)
  const terminals: NonNullable<Template['terminals']> = []
  for (const p of w.paths) {
    if (p.kind !== 'belt' || p.points.length < 2) continue
    for (const entry of [true, false]) {
      if (entry ? ends.has(p.id) : starts.has(p.id)) continue
      const [x, y, z] = entry ? p.points[0] : p.points.at(-1)!
      terminals.push({ x, y, z: z - datum, entry, ...trace(p.id, entry) })
    }
  }
  const internal = [...ventReport(w, smoke).values()].filter((v) => v.blocked).length
  const trade = netTrade(
    w.places.flatMap((p) => {
      const recipe = byRecipe.get(p.recipe ?? '')
      return recipe && !p.paused ? [{ recipe, clock: p.clock, boost: p.boost }] : []
    }),
  )
  return {
    supplies: w.cost ? { scope: 'blueprint', cost: w.cost } : undefined,
    trade,
    layout,
    smoke,
    internal,
    terminals,
    corner: { x: -nx * 4 + 4, z: -ny * 4 + 4 },
    title: w.name
      .replace(/\.sbp$/i, '')
      .replace(/^BL Iron Tower /, 'Iron tower · ')
      .replace(/^BL Iron Starter$/, 'Iron starter tower'),
    nx,
    ny,
    floorCount: Math.max(1, levels.size),
    moduleCount: 0,
  }
}
