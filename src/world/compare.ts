import { addAmounts, byRecipe, nameOf, type Amounts } from '../core/catalog'
import { nominalRate, productOf, summarize, type World } from './data'
export function compareWorlds(a: World, b: World) {
  const before = summarize(a),
    after = summarize(b)
  const change = (x: Amounts, y: Amounts) => {
    const totals: Amounts = {}
    addAmounts(totals, y)
    addAmounts(totals, x, -1)
    return Object.fromEntries(Object.entries(totals).filter(([, n]) => Math.abs(n) > 0.00001))
  }
  const previous = new Map(a.places.map((p) => [p.id, p])),
    next = new Set(b.places.map((p) => p.id))
  const modified = b.places.flatMap((p) => {
    const q = previous.get(p.id)
    if (!q) return []
    const edits: string[] = []
    if (q.type !== p.type) edits.push('Building type')
    if (q.recipe !== p.recipe) edits.push('Recipe')
    if (q.clock !== p.clock) edits.push('Clock')
    if (q.paused !== p.paused) edits.push('Standby')
    if (q.boost !== p.boost) edits.push('Production boost')
    if (q.at.some((x, i) => Math.abs(x - p.at[i]) > 0.01) || Math.abs(p.yaw - q.yaw) > 0.001)
      edits.push('Position')
    return edits.length ? [{ id: p.id, type: nameOf(p.type), edits }] : []
  })
  return {
    counts: change(before.counts, after.counts),
    contents: change(before.contents, after.contents),
    belts: after.belts - before.belts,
    beltMeters: after.beltMeters - before.beltMeters,
    railMeters: after.railMeters - before.railMeters,
    foundations: after.foundations - before.foundations,
    added: b.places.filter((p) => !previous.has(p.id)).length,
    removed: a.places.filter((p) => !next.has(p.id)).length,
    modified,
  }
}
export function configuredRates(world: World) {
  const rates: Amounts = {}
  for (const p of world.places) {
    if (!p.recipe || !byRecipe.has(p.recipe) || p.paused) continue
    const item = productOf(p),
      rate = nominalRate(p)
    if (item && rate) rates[item] = (rates[item] ?? 0) + rate
  }
  return rates
}
