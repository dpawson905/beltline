import { byRecipe, items, machines, type Amounts } from '../core/catalog.ts'
import type { Place, World } from './data.ts'
import { extractor, generator, need, network, stateOf, works, yieldOf, type Network } from './network.ts'

// Estimates how parts move through a save, and what changes when something goes.
export type Effect = {
  id: string
  // Share of full speed, before and after.
  from: number
  to: number
  why: 'supply' | 'blocked' | 'power' | 'idle' | 'gain'
  item?: string
  // How long stocked containers keep it going.
  minutes: number
}
export type Removal = {
  effects: Effect[]
  // Net change for each part. Negative means less of it.
  parts: Amounts
  power?: { made: number; used: number; madeBefore: number; usedBefore: number }
}
export type Forecast = {
  id: string
  item: string
  have: number
  room: number
  rate: number
  kind: 'fills' | 'empties' | 'steady' | 'unknown' | 'full'
  minutes?: number
}
// Unused output. `idle` is the part a backed up machine is not making yet.
export type Spare = { id: string; item: string; rate: number; idle: number }
type Edge = { item: string; makers: Place[]; docks: boolean; stores: Place[] }
// Energy in one unit of each fuel, in MJ.
const ENERGY: Amounts = {
  Desc_Coal_C: 300,
  Desc_CompactedCoal_C: 630,
  Desc_PetroleumCoke_C: 180,
  Desc_LiquidFuel_C: 750,
  Desc_LiquidTurboFuel_C: 2000,
  Desc_LiquidBiofuel_C: 750,
  Desc_RocketFuel_C: 3600,
  Desc_IonizedFuel_C: 5000,
  Desc_NuclearFuelRod_C: 750000,
  Desc_PlutoniumFuelRod_C: 1500000,
  Desc_FicsoniumFuelRod_C: 150000,
}
const WATER: [RegExp, number][] = [
  [/Coal/, 45],
  [/Nuclear/, 240],
]
const sink = (p: Place) => p.type.includes('ResourceSink')
const PLANTS: [RegExp, number][] = [
  [/GeneratorNuclear/, 2500],
  [/GeneratorFuel/, 250],
  [/GeneratorCoal/, 75],
  [/GeneratorBiomass/, 30],
  [/GeneratorIntegratedBiomass/, 20],
]
const capacity = (p: Place) => ((PLANTS.find(([r]) => r.test(p.type))?.[1] ?? 0) * p.clock) / 100
const draw = (p: Place) => {
  const m = machines[p.type]
  return m && !p.paused && (p.recipe || extractor(p))
    ? m.power * (p.clock / 100) ** m.exponent * p.boost ** 2
    : 0
}
const levelOf = (p: Place) =>
  p.paused || p.tripped
    ? 0
    : p.efficiency !== undefined
      ? p.efficiency / 100
      : p.running === false || (p.kind === 'machine' && !p.recipe && !extractor(p))
        ? 0
        : 1
// Ready to run whenever parts arrive.
const ready = (p: Place) => {
  const { why } = stateOf(p)
  return why === 'paused' || why === 'no-recipe' || why === 'fuse' || why === 'power' ? 0 : 1
}

type Side = {
  net: Network
  supply: Map<string, Edge[]>
  outlets: Map<string, { item: string; users: Place[]; open: boolean }[]>
}
export type Flows = ReturnType<typeof readFlows>
export function readFlows(world: World) {
  const list = world.places.filter(works)
  const level = new Map(list.map((p) => [p.id, levelOf(p)]))
  const wants = (p: Place, id: string) => {
    const n = need(p, id)
    if (n !== undefined) return n
    if (id === 'Desc_Water_C')
      return ((WATER.find(([r]) => r.test(p.type))?.[1] ?? 0) * p.clock) / 100 || 10
    return ENERGY[id] ? (capacity(p) * 60) / ENERGY[id] : 10
  }
  const inputs = (p: Place, net: Network) => {
    const r = byRecipe.get(p.recipe ?? '')
    if (r) return Object.keys(r.inputs)
    if (!generator(p)) return []
    const fuels = Object.keys(p.input ?? {}).filter((id) => id !== 'Desc_Water_C')
    const all = fuels.length ? fuels : Object.keys(ENERGY).filter((id) => net.takes(p, id))
    return [...all.slice(0, 1), ...(WATER.some(([r]) => r.test(p.type)) ? ['Desc_Water_C'] : [])]
  }
  function side(without?: Set<string>, first?: Side): Side {
    const net = network(world, without)
    const supply: Side['supply'] = new Map(),
      outlets: Side['outlets'] = new Map()
    for (const p of list) {
      if (without?.has(p.id)) continue
      const before = first?.supply.get(p.id)
      supply.set(
        p.id,
        inputs(p, net).map((item, i) => {
          const found = net.partners(p, item, 'up').list.map((v) => v.place)
          const makers = found.filter((v) => works(v) && net.gives(v, item)),
            stores = found.filter((v) => v.kind === 'storage' && !sink(v))
          // Cutting a belt never opens a new way in.
          const was = before?.[i]
          const same = (a: Place[], b?: Place[]) => (b ? a.filter((v) => b.includes(v)) : a)
          return {
            item,
            makers: same(makers, was?.makers),
            stores: same(stores, was?.stores),
            docks: found.some((v) => v.kind === 'station') && was?.docks !== false,
          }
        }),
      )
      const r = byRecipe.get(p.recipe ?? '')
      outlets.set(
        p.id,
        Object.keys(r?.outputs ?? {}).map((item) => {
          const found = net.partners(p, item, 'down').list.map((v) => v.place)
          return {
            item,
            users: found.filter((v) => works(v) && net.takes(v, item)),
            open: found.some((v) => v.kind === 'storage' || v.kind === 'station'),
          }
        }),
      )
    }
    return { net, supply, outlets }
  }
  const base = side()

  // Saves do not say how rich a node is, so an extractor's use gives it away.
  const digs = new Map<string, number>()
  {
    const load = new Map<string, number>(),
      usual = (p: Place) => ((machines[p.type].rate ?? 0) * p.clock * p.boost) / 100
    for (const p of list)
      for (const e of base.supply.get(p.id) ?? []) {
        const pits = e.makers.filter(extractor)
        if (!pits.length || pits.length < e.makers.length) continue
        const total = pits.reduce((n, m) => n + usual(m) * (level.get(m.id) || 0.01), 0)
        for (const m of pits)
          load.set(
            m.id,
            (load.get(m.id) ?? 0) +
              (wants(p, e.item) * level.get(p.id)! * usual(m) * (level.get(m.id) || 0.01)) / total,
          )
      }
    for (const p of list) {
      if (!extractor(p)) continue
      const normal = usual(p)
      const used = (load.get(p.id) ?? normal) / (level.get(p.id) || 1)
      const belt = Math.min(
        ...(base.net.down.get(p.id) ?? []).map((b) => base.net.paths.get(b)?.capacity ?? Infinity),
      )
      // Impure and pure nodes give half and double.
      digs.set(p.id, Math.min(belt, Math.min(normal * 2, Math.max(normal / 2, used))))
    }
  }
  const rateOf = (p: Place, item: string) => yieldOf(p, item) ?? digs.get(p.id) ?? 0

  // Hands out what makers offer. Each shares between the users still short.
  function share(
    edges: Map<string, Edge[]>,
    offer: (p: Place, item: string) => number,
    want: (p: Place, item: string) => number,
  ) {
    const left = new Map<string, number>(),
      got = new Map<string, number>(),
      rows: { key: string; want: number; from: string[] }[] = []
    for (const p of list)
      for (const e of edges.get(p.id) ?? []) {
        const key = p.id + '|' + e.item
        const from = [...new Set(e.makers)].map((m) => {
          const k = m.id + '|' + e.item
          if (!left.has(k)) left.set(k, offer(m, e.item))
          return k
        })
        rows.push({ key, want: want(p, e.item), from })
        got.set(key, 0)
      }
    for (let round = 0; round < 12; round++) {
      const asked = new Map<string, number>()
      const pulls: [string, string, number][] = []
      for (const r of rows) {
        const short = r.want - got.get(r.key)!
        if (short <= 1e-6) continue
        const open = r.from.filter((k) => left.get(k)! > 1e-6)
        const total = open.reduce((n, k) => n + left.get(k)!, 0)
        for (const k of open) {
          const n = (short * left.get(k)!) / total
          asked.set(k, (asked.get(k) ?? 0) + n)
          pulls.push([r.key, k, n])
        }
      }
      if (!pulls.length) break
      const before = new Map(left)
      for (const [key, k, n] of pulls) {
        const give = n * Math.min(1, before.get(k)! / asked.get(k)!)
        got.set(key, got.get(key)! + give)
        left.set(k, left.get(k)! - give)
      }
    }
    return { got, left }
  }

  // The best every machine can do, given what reaches it and what it can pass on.
  function settle(s: Side, off: Set<string>, reference: Side) {
    const can = new Map(list.map((p) => [p.id, off.has(p.id) ? 0 : ready(p)]))
    const reason = new Map<string, { why: Effect['why']; item?: string; got: number; want: number }>()
    const blocked = new Set<string>()
    for (let i = 0; i < 60; i++) {
      const { got } = share(
        s.supply,
        (p, item) => rateOf(p, item) * can.get(p.id)!,
        (p, item) => wants(p, item) * (off.has(p.id) ? 0 : ready(p)),
      )
      let moved = 0
      for (const p of list) {
        if (off.has(p.id)) continue
        let next = ready(p)
        // What already stopped it stays the reason.
        const rows = blocked.has(p.id) ? [] : (s.supply.get(p.id) ?? [])
        for (const [n, e] of rows.entries()) {
          const first = reference.supply.get(p.id)![n]
          const fed = (v: Edge) => v.docks || v.makers.length > 0
          // A container nobody fills lasts as long as it is stocked.
          const hoard = !fed(first) && e.stores.some((v) => (v.output?.[e.item] ?? 0) > 0)
          // Filled by hand, or in a way the save does not show.
          const byHand = !fed(first) && !first.stores.length
          if (e.docks || hoard || byHand) continue
          const want = wants(p, e.item),
            have = got.get(p.id + '|' + e.item) ?? 0
          const part = want > 0 ? Math.min(1, have / want) : 1
          if (part < next - 1e-6) {
            next = part
            reason.set(p.id, { why: 'supply', item: e.item, got: have, want })
          }
        }
        const outs = s.outlets.get(p.id) ?? []
        const stuck = outs.find((o, n) => {
          const was = reference.outlets.get(p.id)![n]
          const had = was.open || was.users.some((u) => ready(u))
          if (!had || o.open) return false
          // A user that waits for this very part still takes it.
          return !o.users.some((u) => {
            const r = reason.get(u.id)
            return can.get(u.id)! > 1e-3 || (!off.has(u.id) && r?.why === 'supply' && r.item === o.item)
          })
        })
        if (blocked.has(p.id) || (stuck && next > 1e-3)) {
          if (stuck && !blocked.has(p.id))
            reason.set(p.id, {
              why: outs.length > 1 ? 'blocked' : 'idle',
              item: stuck.item,
              got: 0,
              want: 0,
            })
          blocked.add(p.id)
          next = 0
        }
        moved = Math.max(moved, Math.abs(can.get(p.id)! - next))
        can.set(p.id, next)
      }
      if (moved < 1e-4) break
    }
    return { can, reason }
  }
  let settled: ReturnType<typeof settle> | undefined

  function circuits(without?: Set<string>) {
    const next = new Map<string, string[]>()
    for (const w of world.wires ?? []) {
      if (without?.has(w.from.id) || without?.has(w.to.id)) continue
      for (const [a, b] of [
        [w.from.id, w.to.id],
        [w.to.id, w.from.id],
      ]) {
        const row = next.get(a)
        if (row) row.push(b)
        else next.set(a, [b])
      }
    }
    const live = new Set<string>()
    const queue = world.places.filter((p) => generator(p) && !without?.has(p.id)).map((p) => p.id)
    for (const id of queue) live.add(id)
    for (let i = 0; i < queue.length; i++)
      for (const b of next.get(queue[i]) ?? [])
        if (!live.has(b)) {
          live.add(b)
          queue.push(b)
        }
    return live
  }

  function remove(ids: Set<string>): Removal {
    settled ??= settle(base, new Set(), base)
    const off = new Set(ids),
      dark = new Set<string>()
    if (world.wires?.length) {
      const before = circuits(),
        after = circuits(ids)
      for (const p of list)
        if (!generator(p) && before.has(p.id) && !after.has(p.id) && !ids.has(p.id)) {
          dark.add(p.id)
          off.add(p.id)
        }
    }
    const now = side(ids, base)
    const { can, reason } = settle(now, off, base)
    const effects: Effect[] = [],
      level2 = new Map(level),
      drain = new Map<string, number>()
    for (const p of list) {
      const from = level.get(p.id)!
      if (ids.has(p.id)) {
        level2.set(p.id, 0)
        continue
      }
      const was = settled.can.get(p.id)!,
        is = can.get(p.id)!
      let to = was > 1e-6 ? from * Math.min(1, is / was) : from
      let why: Effect['why'] = dark.has(p.id) ? 'power' : (reason.get(p.id)?.why ?? 'supply')
      if (dark.has(p.id)) to = 0
      // Only a machine that goes without can use what is set free.
      if (is > was + 0.02 && from < 0.85 && stateOf(p).why === 'short') {
        to = Math.min(1, Math.max(from, was > 1e-6 ? (from * is) / was : is))
        why = 'gain'
      }
      level2.set(p.id, to)
      if (Math.abs(from - to) < 0.01) continue
      const r = reason.get(p.id)
      effects.push({ id: p.id, from, to, why, item: why === 'gain' ? undefined : r?.item, minutes: 0 })
      if (why === 'supply' && r)
        for (const e of now.supply.get(p.id) ?? [])
          if (e.item === r.item)
            for (const v of e.stores)
              drain.set(
                v.id + e.item,
                (drain.get(v.id + e.item) ?? 0) + Math.max(0, r.want * from - r.got),
              )
    }
    // Stock along the way delays each machine, and so everything after it.
    const byId = new Map(effects.map((e) => [e.id, e]))
    const delay = (e: Effect, seen: Set<string>): number => {
      if (e.why !== 'supply') return 0
      const row = now.supply.get(e.id)?.find((v) => v.item === e.item)
      if (!row) return 0
      const own = row.stores.reduce((n, v) => {
        const pull = drain.get(v.id + row.item)
        return n + (pull ? (v.output?.[row.item] ?? 0) / pull : 0)
      }, 0)
      const first = base.supply.get(e.id)!.find((v) => v.item === e.item)!
      const starts = first.makers.flatMap((m) => {
        if (ids.has(m.id) || !row.makers.includes(m)) return [0]
        const f = byId.get(m.id)
        return f && f.to < f.from && !seen.has(m.id) ? [delay(f, new Set(seen).add(m.id))] : []
      })
      return own + (starts.length ? Math.min(...starts) : 0)
    }
    if (effects.length < 400) for (const e of effects) e.minutes = delay(e, new Set([e.id]))
    const parts: Amounts = {}
    for (const p of list) {
      const change = level2.get(p.id)! - level.get(p.id)!
      if (Math.abs(change) < 1e-6) continue
      const r = byRecipe.get(p.recipe ?? '')
      const made = r
        ? Object.keys(r.outputs)
        : extractor(p)
          ? Object.keys(p.output ?? {}).slice(0, 1)
          : []
      for (const id of made) parts[id] = (parts[id] ?? 0) + rateOf(p, id) * change
      for (const e of base.supply.get(p.id) ?? [])
        parts[e.item] = (parts[e.item] ?? 0) - wants(p, e.item) * change
    }
    for (const id in parts) if (Math.abs(parts[id]) < 0.05) delete parts[id]
    const sum = (f: (p: Place) => number, skip?: Set<string>) =>
      world.places.reduce((n, p) => n + (skip?.has(p.id) ? 0 : f(p)), 0)
    const plants =
      world.places.some((p) => ids.has(p.id) && generator(p)) ||
      effects.some((e) => generator(base.net.places.get(e.id)!))
    const fall = (p: Place) =>
      capacity(p) *
      (generator(p) && works(p) ? (level.get(p.id) ? level2.get(p.id)! / level.get(p.id)! : 1) : 1)
    return {
      effects: effects.sort((a, b) => b.from - b.to - (a.from - a.to)),
      parts,
      power: plants
        ? {
            madeBefore: sum(capacity),
            usedBefore: sum(draw),
            made: sum(fall, ids),
            used: sum(draw, off),
          }
        : undefined,
    }
  }

  // What moves right now, as opposed to what could.
  const flowing = () =>
    share(
      base.supply,
      (p, item) => rateOf(p, item) * level.get(p.id)!,
      (p, item) => wants(p, item) * level.get(p.id)!,
    )
  // Parts that no machine uses: what goes to storage or the sink, and what
  // backed up machines would make if someone took it.
  function spares(): Spare[] {
    settled ??= settle(base, new Set(), base)
    const { left } = flowing()
    return list.flatMap((p) => {
      if (p.paused || generator(p)) return []
      const r = byRecipe.get(p.recipe ?? '')
      const made = r ? Object.keys(r.outputs) : Object.keys(p.output ?? {}).slice(0, 1)
      const now = level.get(p.id)!
      const s = stateOf(p)
      return made.flatMap((item) => {
        const full = rateOf(p, item)
        const idle = s.why === 'full' ? Math.max(0, settled!.can.get(p.id)! - now) * full : 0
        // Something outside what the save explains takes the rest.
        // What a train or truck takes away is used somewhere else.
        const shipped = base.net.partners(p, item, 'down').list.some((v) => v.place.kind === 'station')
        const loose = shipped ? 0 : (left.get(p.id + '|' + item) ?? full * now)
        const rate = idle + loose
        return rate > 0.05 ? [{ id: p.id, item, rate, idle }] : []
      })
    })
  }

  let drift: Forecast[] | undefined
  // Where stock is heading if everything carries on as in the last five minutes.
  function forecasts(): Forecast[] {
    if (drift) return drift
    const { got, left } = flowing()
    const change = new Map<string, number>(),
      flow = new Map<string, number>(),
      vague = new Set<string>()
    const add = (map: Map<string, number>, k: string, n: number) => map.set(k, (map.get(k) ?? 0) + n)
    for (const p of list) {
      const r = byRecipe.get(p.recipe ?? '')
      const made = r
        ? Object.keys(r.outputs)
        : extractor(p)
          ? Object.keys(p.output ?? {}).slice(0, 1)
          : []
      for (const item of made) {
        if (items[item]?.fluid) continue
        const ends = base.net
          .partners(p, item, 'down')
          .list.map((v) => v.place)
          .filter((v) => (v.kind === 'storage' || v.kind === 'station') && !v.full)
        if (!ends.length) continue
        const total = rateOf(p, item) * level.get(p.id)!,
          spare = left.get(p.id + '|' + item) ?? total
        const other = ends.some((v) => v.kind === 'station' || sink(v))
        for (const v of ends) {
          const k = v.id + '|' + item
          add(change, k, spare / ends.length)
          add(flow, k, total / ends.length)
          if (other) vague.add(k)
        }
      }
      for (const e of base.supply.get(p.id) ?? []) {
        if (items[e.item]?.fluid) continue
        const want = wants(p, e.item) * level.get(p.id)!,
          short = want - (got.get(p.id + '|' + e.item) ?? 0)
        const stocked = e.stores.filter((v) => (v.output?.[e.item] ?? 0) > 0)
        for (const v of stocked) {
          const k = v.id + '|' + e.item
          add(change, k, -short / stocked.length)
          add(flow, k, want / stocked.length)
          if (e.docks) vague.add(k)
        }
      }
    }
    drift = []
    for (const p of world.places) {
      if (p.kind !== 'storage' || sink(p) || !p.slots) continue
      const held = Object.keys(p.output ?? {})
      // A belt or train beyond it may take stock the save gives no rate for.
      const leads = held.some((item) =>
        base.net
          .partners(p, item, 'down')
          .list.some((v) => v.place.kind === 'station' || v.place.kind === 'storage'),
      )
      const fed = held.some((item) =>
        base.net
          .partners(p, item, 'up')
          .list.some((v) => v.place.kind === 'station' || v.place.kind === 'storage'),
      )
      for (const item of held) {
        const stack = items[item]?.stack ?? 100,
          have = p.output?.[item] ?? 0,
          k = p.id + '|' + item
        const room = (p.spare ?? 0) * stack + Math.ceil(have / stack) * stack - have,
          rate = change.get(k) ?? 0
        const row = { id: p.id, item, have, room, rate }
        // Too close to call from rates that are themselves estimates.
        const even = Math.abs(rate) < Math.max(0.5, 0.05 * (flow.get(k) ?? 0))
        if (p.full) drift.push({ ...row, kind: 'full' })
        else if (vague.has(k) || leads || fed) drift.push({ ...row, kind: 'unknown' })
        else if (even) drift.push({ ...row, kind: 'steady' })
        else if (rate > 0) drift.push({ ...row, kind: 'fills', minutes: room / rate })
        else drift.push({ ...row, kind: 'empties', minutes: have / -rate })
      }
    }
    return drift
  }
  const total = (f: (p: Place) => number) => world.places.reduce((n, p) => n + f(p), 0)
  const power = () => ({ made: total(capacity), used: total((p) => draw(p) * levelOf(p)) })
  return { remove, forecasts, spares, power, net: base.net, rateOf }
}
