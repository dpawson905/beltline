import { addAmounts, items, parts, type Amounts } from './catalog'
import type { Inventory, Slot } from './inventory'
import type { Plan } from './plan'
import { pathLength, type Route } from './routing'

export const SHARD = 'Desc_CrystalShard_C',
  SLOOP = 'Desc_WAT1_C'
// A missing list means the source could not read it. It is not the same as empty.
export type Supply = {
  players?: { id: string; name: string; items: Amounts }[]
  storage?: Amounts
  depot?: Amounts
}
export type NeedRow = {
  id: string
  need: number
  carried: number
  depot: number
  stored: number
  fetch: number
  missing: number
}
// The game charges belts, lifts and pipes for each started 2 m.
const segments = (meters: number) => Math.ceil(meters / 2 - 1e-6)

export function machineParts(plan: Plan): Amounts {
  return {
    ...plan.costs,
    ...(plan.shards ? { [SHARD]: plan.shards } : {}),
    ...(plan.sloops ? { [SLOOP]: plan.sloops } : {}),
  }
}
export function layoutParts(route: Route, tier: { belt: number; pipe: number }): Amounts {
  const sum: Amounts = {}
  for (const d of route.decks)
    addAmounts(sum, parts.foundation, Math.ceil((d.width * d.depth) / 64) - (d.holes?.length ?? 0))
  for (const f of route.fittings) addAmounts(sum, parts[f.kind])
  for (const r of route.runs)
    addAmounts(
      sum,
      r.pipe || items[r.item]?.fluid ? parts.pipes[tier.pipe - 1] : parts.belts[tier.belt - 1],
      segments(pathLength(r)),
    )
  for (const l of route.lifts)
    addAmounts(sum, parts.lifts[(l.tier ?? tier.belt) - 1], segments(Math.abs(l.end - l.start)))
  return sum
}
// Unlike the editor's totals, include equipment. A Miner Mk.1 uses a Portable Miner.
function held(slots: Slot[]) {
  const sum: Amounts = {}
  for (const s of slots) if (s.id) addAmounts(sum, { [s.id]: s.count })
  return sum
}
export const fromSave = (v: Inventory): Supply => ({
  players: v.players.map((p) => ({ id: p.id, name: p.name, items: held(p.slots) })),
  storage: v.storage,
  depot: v.depot,
})
// The build tool uses carried parts and the Dimensional Depot. Parts in
// storage must be picked up first, so they are counted separately.
export function compareParts(need: Amounts, supply: Supply, playerId = ''): NeedRow[] {
  const player = supply.players?.find((p) => p.id === playerId) ?? supply.players?.[0]
  return Object.entries(need)
    .filter(([, n]) => n > 0)
    .map(([id, amount]) => {
      const n = Math.ceil(amount - 1e-6)
      const carried = player?.items[id] ?? 0,
        depot = supply.depot?.[id] ?? 0,
        stored = supply.storage?.[id] ?? 0
      const short = Math.max(0, n - carried - depot)
      const fetch = Math.min(short, stored)
      return { id, need: n, carried, depot, stored, fetch, missing: short - fetch }
    })
}
