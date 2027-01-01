import { byRecipe, items, machines } from '../core/catalog.ts'
import type { PipeNet, Place, World } from './data.ts'

// Who gives what to whom, read from the belts and pipes of a save.
export type State =
  | { why: 'well' | 'paused' | 'no-recipe' | 'fuse' | 'power' | 'unclear' }
  | { why: 'short' | 'full'; item: string }
export type Reach = { place: Place; trail: string[] }
export const LOW = 85,
  TANK = 50
export const extractor = (p: Place) => machines[p.type]?.rate !== undefined
export const generator = (p: Place) => p.kind === 'power' && p.type.startsWith('Build_Generator')
// The HUB's own burners are fed by hand, so they never belong to a line.
export const works = (p: Place) =>
  p.kind === 'machine' || (generator(p) && !p.type.includes('Integrated'))
export const capOf = (p: Place, id: string) =>
  items[id]?.fluid ? (extractor(p) ? 200 : TANK) : extractor(p) ? 100 : (items[id]?.stack ?? 100)
export function stateOf(p: Place): State {
  if (p.paused) return { why: 'paused' }
  // A Resource Well Pressurizer only powers its wells. It has no recipe to choose.
  if (p.type.includes('Smasher')) return { why: 'well' }
  const r = byRecipe.get(p.recipe ?? '')
  if (!r && p.kind === 'machine' && !extractor(p)) return { why: p.recipe ? 'well' : 'no-recipe' }
  // The five minute average outweighs the single moment a save captures.
  if (p.efficiency === undefined ? p.running !== false : p.efficiency >= LOW) return { why: 'well' }
  if (p.tripped) return { why: 'fuse' }
  if (p.powerCables === 0 && !generator(p)) return { why: 'power' }
  if (generator(p)) {
    // Generators burn without a break, so a gap means fuel or water ran out.
    const fuel = Object.entries(p.input ?? {})[0]
    return {
      why: 'short',
      item:
        fuel && !items[fuel[0]]?.fluid && fuel[1] > 2 && /Coal|Nuclear/.test(p.type)
          ? 'Desc_Water_C'
          : (fuel?.[0] ?? fuelOf(p)),
    }
  }
  const held = Object.entries(p.output ?? {})
  if (!r) {
    const most = held.sort((a, b) => b[1] - a[1])[0]
    // An extractor needs nothing, so it only ever stops for lack of room.
    return most ? { why: 'full', item: most[0] } : { why: 'unclear' }
  }
  const full = Object.keys(r.outputs).find(
    (id) => (p.output?.[id] ?? 0) + r.outputs[id] * p.boost > capOf(p, id) + 1e-6,
  )
  if (full) return { why: 'full', item: full }
  if (!p.input) return { why: 'unclear' }
  // Between stops, the emptiest input or the fullest output gives it away.
  const scarce = Object.entries(r.inputs)
    .map(([id, n]) => ({ id, cycles: (p.input![id] ?? 0) / n }))
    .sort((a, b) => a.cycles - b.cycles)[0]
  if (scarce && scarce.cycles < 1 - 1e-4) return { why: 'short', item: scarce.id }
  const fill = Object.keys(r.outputs)
    .map((id) => ({ id, part: (p.output?.[id] ?? 0) / capOf(p, id) }))
    .sort((a, b) => b.part - a.part)[0]
  if (fill && fill.part > 0.6) return { why: 'full', item: fill.id }
  if (scarce && scarce.cycles < 2) return { why: 'short', item: scarce.id }
  return { why: 'unclear' }
}
export const fuelOf = (p: Place) =>
  p.type.includes('Coal')
    ? 'Desc_Coal_C'
    : p.type.includes('Fuel')
      ? 'Desc_LiquidFuel_C'
      : p.type.includes('Nuclear')
        ? 'Desc_NuclearFuelRod_C'
        : 'Desc_GenericBiomass_C'
export const need = (p: Place, id: string) => {
  const r = byRecipe.get(p.recipe ?? '')
  return r?.inputs[id] ? (((r.inputs[id] * 60) / r.seconds) * p.clock) / 100 : undefined
}
export const yieldOf = (p: Place, id: string) => {
  const r = byRecipe.get(p.recipe ?? '')
  return r?.outputs[id] ? (((r.outputs[id] * 60) / r.seconds) * p.clock * p.boost) / 100 : undefined
}

// Pipes carry both ways, so a cut splits a network into the parts still joined.
function split(net: PipeNet, without: Set<string>): PipeNet[] {
  if (!net.joins)
    return [
      {
        ...net,
        makers: net.makers.filter((id) => !without.has(id)),
        users: net.users.filter((id) => !without.has(id)),
      },
    ]
  const next = new Map<string, string[]>()
  const add = (a: string, b: string) => {
    const list = next.get(a)
    if (list) list.push(b)
    else next.set(a, [b])
  }
  for (const [a, b] of net.joins)
    if (!without.has(a) && !without.has(b)) {
      add(a, b)
      add(b, a)
    }
  // A machine ends a pipe. Its liquid does not run through to another port.
  const ends = new Set([...net.makers, ...net.users]),
    seen = new Set<string>(),
    parts: PipeNet[] = []
  for (const start of next.keys()) {
    if (seen.has(start) || ends.has(start)) continue
    const part = new Set([start]),
      queue = [start]
    for (let i = 0; i < queue.length; i++)
      for (const b of next.get(queue[i]) ?? [])
        if (!part.has(b)) {
          part.add(b)
          if (!ends.has(b)) queue.push(b)
        }
    for (const id of queue) seen.add(id)
    const held = (ids: string[]) => ids.filter((id) => part.has(id))
    parts.push({
      item: net.item,
      makers: held(net.makers),
      users: held(net.users),
      pipes: held(net.pipes),
    })
  }
  return parts
}

export type Network = ReturnType<typeof network>
export function network(world: World, without?: Set<string>) {
  const nets = without ? world.nets?.flatMap((n) => split(n, without)) : world.nets
  const places = new Map(world.places.map((p) => [p.id, p])),
    paths = new Map(world.paths.map((p) => [p.id, p]))
  const up = new Map<string, string[]>(),
    down = new Map<string, string[]>()
  const push = (map: Map<string, string[]>, a: string, b: string) => {
    const list = map.get(a)
    if (list) list.push(b)
    else map.set(a, [b])
  }
  for (const [a, b] of world.links) {
    if (without?.has(a) || without?.has(b)) continue
    push(down, a, b)
    push(up, b, a)
  }
  // What a place gives out. Miners only show it in their buffer or on their belt.
  const digs = new Map<string, string | undefined>()
  function gives(p: Place, id: string) {
    const r = byRecipe.get(p.recipe ?? '')
    if (r) return id in r.outputs
    if (!extractor(p)) return false
    if (!digs.has(p.id))
      digs.set(
        p.id,
        Object.keys(p.output ?? {})[0] ??
          (down.get(p.id) ?? []).flatMap((b) => Object.keys(paths.get(b)?.items ?? {}))[0],
      )
    // An empty one, perhaps on standby, still counts. Its line leads here.
    return (digs.get(p.id) ?? id) === id
  }
  const takes = (p: Place, id: string) => {
    const r = byRecipe.get(p.recipe ?? '')
    if (r) return id in r.inputs
    return (
      generator(p) &&
      (id === fuelOf(p) ||
        id in (p.input ?? {}) ||
        (id === 'Desc_Water_C' && /Coal|Nuclear/.test(p.type)))
    )
  }
  // Everything belts lead to from here, up to the first machine on each way.
  const seenReach = new Map<string, Reach[]>()
  function reach(id: string, item: string, way: 'up' | 'down'): Reach[] {
    const key = way + id + item
    const known = seenReach.get(key)
    if (known) return known
    let found = walk(id, item, way, true)
    // A mixed belt may just not hold the item at this moment.
    if (!found.length) found = walk(id, item, way, false)
    seenReach.set(key, found)
    return found
  }
  function walk(id: string, item: string, way: 'up' | 'down', strict: boolean): Reach[] {
    const next = way === 'up' ? up : down
    const from = new Map<string, string | undefined>([[id, undefined]]),
      queue = [id],
      found: Reach[] = []
    for (let i = 0; i < queue.length && i < 6000; i++) {
      for (const b of next.get(queue[i]) ?? []) {
        if (from.has(b)) continue
        // A loaded belt without this item does not carry it here.
        const load = paths.get(b)?.items
        if (strict && load && Object.keys(load).length && !(item in load)) continue
        from.set(b, queue[i])
        const p = places.get(b)
        if (p && p.kind !== 'logistics') {
          const trail: string[] = []
          for (let at = from.get(b); at && at !== id; at = from.get(at)) trail.unshift(at)
          found.push({ place: p, trail })
          // Parts pass through a container, but not through a machine.
          if (p.kind !== 'storage') continue
        }
        queue.push(b)
      }
    }
    return found
  }
  const netFor = (p: Place, item: string, side: 'makers' | 'users') =>
    nets?.find((n) => n.item === item && n[side].includes(p.id))
  function partners(p: Place, item: string, way: 'up' | 'down'): { list: Reach[]; joined: boolean } {
    if (items[item]?.fluid) {
      const net = netFor(p, item, way === 'up' ? 'users' : 'makers')
      const ids = net?.[way === 'up' ? 'makers' : 'users'] ?? []
      return {
        joined: !!net?.pipes.length,
        list: [...new Set(ids)].flatMap((id) =>
          id !== p.id && places.has(id) ? [{ place: places.get(id)!, trail: net!.pipes }] : [],
        ),
      }
    }
    return { list: reach(p.id, item, way), joined: !!(way === 'up' ? up : down).get(p.id)?.length }
  }
  return { places, paths, up, down, gives, takes, partners }
}
