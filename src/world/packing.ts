import { byName, items, type Amounts } from '../core/catalog'
import { explored, type Atlas, type XY } from './land'
import type { Place, World } from './data'

export type Supplies = { cost: Amounts; scope: 'blueprint' | 'machines' }
export type Pickup = { place: Place; items: Amounts; distance: number }

export function cleanCost(value: unknown) {
  if (!value || Array.isArray(value) || typeof value !== 'object') return
  const cost = Object.fromEntries(
    Object.entries(value).filter(
      ([id, n]) =>
        /^(?:Desc|BP)_[A-Za-z0-9_]+_C$/.test(id) &&
        id.length <= 200 &&
        Number.isSafeInteger(n) &&
        n > 0 &&
        n <= 1e9,
    ),
  )
  return Object.keys(cost).length ? cost : undefined
}
export function stores(w: World, t?: Atlas, limit = true) {
  return w.places.filter(
    (p) =>
      p.kind === 'storage' &&
      p.output &&
      /^Build_StorageContainer/.test(p.type) &&
      (!limit || w.source === 'sample' || (!!t && explored(t, w.fog, p.at[0], p.at[1]))),
  )
}

// Fill complete stack slots in a stable order. Compute a requested trip by
// intersection with this range, without making an array of every stack.
// Stock for the earlier trips is reserved from the closest containers first.
export function packingList(
  supplies: Supplies,
  origin: XY,
  storage: Place[],
  freeSlots: number,
  requestedTrip = 1,
  copies = 1,
) {
  if (!Number.isInteger(freeSlots) || freeSlots < 1 || freeSlots > 1000)
    throw new Error('Use between 1 and 1000 free inventory slots.')
  if (!Number.isInteger(copies) || copies < 1 || copies > 1000)
    throw new Error('Choose between 1 and 1000 copies.')
  if (!Number.isSafeInteger(requestedTrip) || requestedTrip < 1) throw new Error('Select a valid trip.')
  const unknown: Amounts = {}
  let stacks = 0
  const manifest = Object.keys(supplies.cost)
    .sort(byName)
    .flatMap((id) => {
      const n = Math.ceil(supplies.cost[id] * copies)
      const size = items[id]?.stack
      if (!Number.isSafeInteger(n) || n < 1) return []
      if (!size || items[id].fluid) {
        unknown[id] = n
        return []
      }
      const first = stacks
      const count = Math.ceil(n / size)
      stacks += count
      return [{ id, n, first, count, size }]
    })
  const trips = Math.ceil(stacks / freeSlots)
  const trip = Math.max(1, Math.min(requestedTrip, trips))
  const start = (trip - 1) * freeSlots,
    end = Math.min(start + freeSlots, stacks)
  const lines = manifest.flatMap((row) => {
    const { id, n, first, count, size } = row
    const a = Math.max(first, start),
      b = Math.min(end, first + count)
    if (b <= a) return []
    const earlier = (a - first) * size
    return [{ id, earlier, count: b - a, quantity: Math.min(n - earlier, (b - a) * size), missing: 0 }]
  })
  const stores = storage
    .map((place) => ({ place, distance: Math.hypot(place.at[0] - origin.x, place.at[1] - origin.y) }))
    .sort((a, b) => a.distance - b.distance || a.place.id.localeCompare(b.place.id))
  const used = new Map<string, Pickup>()
  for (const line of lines) {
    let reserved = line.earlier,
      remaining = line.quantity
    for (const { place, distance } of stores) {
      const n = Math.floor(place.output?.[line.id] ?? 0)
      if (!Number.isSafeInteger(n) || n <= 0) continue
      const taken = Math.min(n, reserved)
      reserved -= taken
      const amount = Math.min(n - taken, remaining)
      if (!amount) continue
      const entry: Pickup = used.get(place.id) ?? { place, items: {}, distance }
      entry.items[line.id] = amount
      used.set(place.id, entry)
      remaining -= amount
      if (!remaining) break
    }
    line.missing = remaining
  }
  const stops = [...used.values()].sort((a, b) => a.distance - b.distance)
  return {
    scope: supplies.scope,
    stacks,
    trips,
    trip,
    slots: end - start,
    copies,
    freeSlots,
    manifest,
    unknown,
    lines,
    stops,
  }
}
