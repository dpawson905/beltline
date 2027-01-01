import { items, machines, nameOf, fmt, type Amounts } from './catalog'
import { capacity, laneSpeed, type Plan, type Step } from './plan'
import type { PlanSettings } from './project'

export type Shock = {
  offline?: { item: string; count: number }
  delivery?: { item: string; available: number }
  budget?: number
}
type Ceiling = {
  kind: 'production' | 'delivery' | 'power' | 'port' | 'transport' | 'supply'
  item: string
  limit: number
  reason: string
}
export type Scenario = {
  rate: number
  load: number
  mw: number
  shards: number
  clocks: Amounts
  constraints: Ceiling[]
  shortfall: number
}
const tolerance = 1e-7
function groupLoad(step: Step, clock: number) {
  // Equivalent average power per machine at this clock. The 1% minimum
  // uses intermittent production to represent fractional clocks below it.
  const exponent = machines[step.machine!].exponent
  return Math.pow(Math.max(1, clock) / 100, exponent) * Math.min(clock, 1)
}

/**
 * Scale a single solved production mix on its existing equipment. Fixed
 * counts keep the recovery power curve monotone, including for recycling.
 * Only necessary groups and gross material lines from this mix are used.
 */
function potential(p: Plan, s: PlanSettings, fault: Shock, adjust: boolean, maxClock: number): Scenario {
  const n = (t: Step) => t.count - (fault.offline?.item === t.item ? fault.offline.count : 0)
  const limits: Ceiling[] = []
  function cap(kind: Ceiling['kind'], item: string, ratio: number, reason: string) {
    if (ratio < 1 - tolerance) limits.push({ kind, item, limit: Math.max(0, ratio), reason })
  }
  for (const t of p.steps) {
    if (!t.count) continue
    const live = n(t)
    const rate = adjust ? maxClock : t.clock
    cap(
      'production',
      t.item,
      (live * rate) / (t.count * t.clock),
      live
        ? `${fmt(live)} of ${fmt(t.count)} × ${nameOf(t.machine!)} on ${nameOf(t.item)} at up to ${fmt(rate)}%.`
        : `No ${nameOf(t.item)} producers left on this line.`,
    )
    if (!live) continue
    for (const [item, need] of [...Object.entries(t.inputs), ...Object.entries(t.outputs)]) {
      cap(
        'port',
        item,
        (live * laneSpeed(s, item)) / need,
        `Each ${nameOf(t.machine!)} has one ${nameOf(item)} port at this tier.`,
      )
    }
  }
  for (const [id, need] of Object.entries(p.required)) {
    if (s.limits[id] !== undefined) cap('supply', id, s.limits[id] / need, nameOf(id) + ' supply cap.')
  }
  for (const [id, need] of Object.entries(p.totals)) {
    cap(
      'transport',
      id,
      capacity(s, id) / need,
      nameOf(id) + (items[id].fluid ? ' pipe' : ' belt') + ' capacity.',
    )
  }
  if (fault.delivery)
    cap(
      'delivery',
      fault.delivery.item,
      fault.delivery.available / p.totals[fault.delivery.item],
      'Reduced ' + nameOf(fault.delivery.item) + ' delivery.',
    )
  const fixed = Math.max(0, p.power - p.steps.reduce((sum, t) => sum + t.power, 0))
  const clockAt = (t: Step, r: number) =>
    n(t) ? (adjust ? (t.clock * t.count * r) / n(t) : t.clock) : 0
  function demand(r: number) {
    if (!r) return 0
    if (!adjust) return fixed + (p.power - fixed) * r
    let power = fixed
    for (const t of p.steps)
      if (t.count && n(t) && t.power) {
        power += (((t.power * n(t)) / t.count) * groupLoad(t, clockAt(t, r))) / groupLoad(t, t.clock)
      }
    return power
  }
  let load = Math.min(1, ...limits.map((v) => v.limit))
  const budget = fault.budget ?? s.power
  if (budget !== null && demand(load) > budget + tolerance) {
    let a = 0,
      b = load
    for (let i = 0; i < 50; i++) {
      const mid = (a + b) / 2
      if (demand(mid) > budget) b = mid
      else a = mid
    }
    load = a
    cap('power', '', a, fmt(budget) + ' MW average budget.')
  }
  const clocks: Amounts = {}
  let shards = 0
  for (const t of p.steps)
    if (t.count) {
      const clock = load ? clockAt(t, load) : 0
      clocks[t.item] = clock
      shards += n(t) * Math.max(0, Math.ceil((clock - 100) / 50 - tolerance))
    }
  const constraints = limits.filter((v) => v.limit <= load + tolerance)
  return {
    rate: s.rate * load,
    load,
    mw: demand(load),
    shards,
    clocks,
    constraints,
    shortfall: s.rate * (1 - load),
  }
}

export function stress(p: Plan, s: PlanSettings, fault: Shock = {}, maxClock = s.clock) {
  const offline = fault.offline
  if (offline) {
    const group = p.steps.find((t) => t.item === offline.item && t.count)
    if (!group || !Number.isInteger(offline.count) || offline.count < 1 || offline.count > group.count)
      throw new Error('Choose how many machines to stop in an active production step.')
  }
  if (
    fault.delivery &&
    (!Object.hasOwn(p.totals, fault.delivery.item) ||
      !Number.isFinite(fault.delivery.available) ||
      fault.delivery.available < 0)
  )
    throw new Error('Use a material in the plan and a nonnegative delivery rate.')
  if (fault.budget !== undefined && (!Number.isFinite(fault.budget) || fault.budget < 0))
    throw new Error('The power budget must be nonnegative.')
  if (!Number.isFinite(maxClock) || maxClock < s.clock || maxClock > 250)
    throw new Error('Recovery clock must be between the plan ceiling and 250%.')
  const current = potential(p, s, fault, false, s.clock)
  const recovered = potential(p, s, fault, true, maxClock)
  const changes = p.steps
    .flatMap((t) => {
      if (!t.count || !recovered.rate) return []
      const active = t.count - (t.item === offline?.item ? offline.count : 0)
      const after = recovered.clocks[t.item]
      if (!active || Math.abs(after - t.clock) < 1e-5) return []
      return [{ item: t.item, machine: t.machine!, active, before: t.clock, after }]
    })
    .sort((a, b) => b.after - b.before - (a.after - a.before))
  return { current, recovered, changes }
}
export function outageTable(p: Plan, s: PlanSettings, ceiling = s.clock) {
  return p.steps
    .filter((t) => t.count)
    .map((t) => {
      const { current, recovered } = stress(p, s, { offline: { item: t.item, count: 1 } }, ceiling)
      return {
        item: t.item,
        machine: t.machine!,
        count: t.count,
        rate: current.rate,
        retuned: recovered.rate,
      }
    })
    .sort((a, b) => a.retuned - b.retuned || a.rate - b.rate)
}
export const stressNote =
  'Steady-state estimate using the same machines and recipe proportions. Allows even redistribution and disposal of surplus. Power is an average. Verify peak demand, buffers, line routing and restart behavior in game.'
