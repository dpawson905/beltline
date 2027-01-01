import {
  DEFAULT_ITEM,
  addAmounts,
  belts,
  defaultRecipe,
  items,
  nameOf,
  pipes,
  primary,
  recipes,
  times,
  type Amounts,
  type Recipe,
} from './catalog'
import { INITIAL, type Project } from './project'

export type Trade = { inputs: Amounts; outputs: Amounts }
export type Feed = {
  source: string
  via: 'belt' | 'truck' | 'auto'
  threshold: number
  roundTrip: number
  belt: number
  priority: number
}
type Point = { x: number; y: number; z: number }
export type Terminal = Point & { entry: boolean; item?: string; rate?: number }
export type Depot = Trade & {
  id: string
  title: string
  center: Point
  terminals?: Terminal[]
  feeds: Feed[]
}
export type Cargo = {
  from: Point
  to: Point
  item: string
  rate: number
  distance: number
  rise: number
  via: 'belt' | 'truck' | 'pipe'
  lanes: number
  trucks?: number
  stacks?: number
  exact: boolean
}
export type Delivery = { source: string; target: string; feed: Feed; lines: Cargo[] }
export type Account = { left: Amounts; short: Amounts; coverage: number; received: Amounts }
const eps = 0.00001
const valid = (v: number, min: number, max: number) => Number.isFinite(v) && v >= min && v <= max
export function readFeeds(value: unknown): Feed[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  return value.slice(0, 64).flatMap((t) => {
    if (
      !t ||
      typeof t.source !== 'string' ||
      !t.source ||
      seen.has(t.source) ||
      t.source.length > 120 ||
      !['auto', 'belt', 'truck'].includes(t.via) ||
      !valid(t.threshold, 1, 50000) ||
      !valid(t.roundTrip, 0.1, 10000) ||
      !Number.isInteger(t.belt) ||
      !belts[t.belt - 1] ||
      !valid(t.priority, 0, Number.MAX_SAFE_INTEGER)
    )
      return []
    seen.add(t.source)
    return [
      {
        source: t.source,
        via: t.via,
        threshold: t.threshold,
        roundTrip: t.roundTrip,
        belt: t.belt,
        priority: t.priority,
      },
    ]
  })
}

export function netTrade(entries: { recipe: Recipe; clock: number; boost: number }[]): Trade {
  const balance: Amounts = {}
  for (const { recipe: r, clock, boost } of entries) {
    const cycles = (0.6 * clock) / r.seconds
    addAmounts(balance, r.inputs, -cycles)
    addAmounts(balance, r.outputs, cycles * boost)
  }
  const inputs: Amounts = {},
    outputs: Amounts = {}
  for (const [id, amount] of Object.entries(balance)) {
    if (amount > eps) outputs[id] = amount
    if (amount < -eps) inputs[id] = -amount
  }
  return { inputs, outputs }
}

// One receiving machine. The user can reserve a smaller share for it and
// send the rest elsewhere. Nothing in this calculation alters the sender.
export function receivingMachine(r: Recipe, available: Amounts, requested?: number) {
  const product = primary(r),
    full = (60 * r.outputs[product]) / r.seconds
  const net = netTrade([{ recipe: r, clock: 100, boost: 1 }])
  const need = net.inputs
  const recycled: Amounts = {}
  for (const [id, v] of Object.entries(r.inputs)) {
    if (r.outputs[id]) recycled[id] = (Math.min(v, r.outputs[id]) * 60) / r.seconds
  }
  const supported = Math.min(
    full,
    ...Object.keys(need).map((k) => (full * (available[k] ?? 0)) / need[k]),
  )
  const rate = Math.min(full, requested ?? full)
  if (!valid(rate, 0.01, 100000))
    throw new Error('Choose a positive receiving rate within the machine capacity.')
  const inputs = times(need, rate / full),
    outputs = times(net.outputs, rate / full)
  const missing: Amounts = {}
  for (const [k, v] of Object.entries(inputs))
    if ((available[k] ?? 0) + eps < v) missing[k] = v - (available[k] ?? 0)
  const external = Object.fromEntries(Object.keys(r.inputs).map((k) => [k, 'external']))
  const project: Project = {
    ...INITIAL,
    name: nameOf(product).slice(0, 64),
    product,
    rate,
    overrides: { ...external, [product]: r.id },
  }
  return {
    product,
    full,
    inputs,
    outputs,
    supported,
    missing,
    recycled: times(recycled, rate / full),
    project,
    clock: (rate / full) * 100,
  }
}
export function supportedRate(supported: number, full: number) {
  // Round only for display. Truncating 20/9 here would invent spare plates.
  if (supported < Math.max(0.01, full / 100) - 1e-10) return
  if (supported >= full - 1e-10) return full
  return Math.max(0.01, full / 100, supported)
}
export function destinations(available: Amounts) {
  const options = recipes.filter(
    (r) =>
      !items[primary(r)].resource &&
      !r.inputs[primary(r)] &&
      Object.keys(r.inputs).some((k) => available[k] > eps),
  )
  return options
    .map((r) => {
      const n = receivingMachine(r, available)
      const rank =
        (n.supported > eps ? 0 : 8) +
        (defaultRecipe(n.product) === r ? 0 : 2) +
        (n.product === DEFAULT_ITEM ? 0 : 1)
      return { r, rank }
    })
    .sort((a, b) => a.rank - b.rank || a.r.name.localeCompare(b.r.name))
    .map((t) => t.r)
}

export function cargo(
  from: Point,
  to: Point,
  item: string,
  rate: number,
  f: Feed,
  exact = false,
): Cargo {
  const distance = Math.hypot(from.x - to.x, from.y - to.y)
  const via = items[item].fluid
    ? 'pipe'
    : f.via === 'auto'
      ? distance >= f.threshold
        ? 'truck'
        : 'belt'
      : f.via
  const stacks = via === 'truck' ? Math.ceil((rate * f.roundTrip) / items[item].stack - 1e-8) : undefined
  const lanes = Math.max(1, Math.ceil(rate / (items[item].fluid ? pipes[0] : belts[f.belt - 1]) - 1e-7))
  return {
    from,
    to,
    item,
    rate,
    distance,
    rise: to.z - from.z,
    via,
    lanes,
    exact,
    ...(stacks ? { stacks, trucks: Math.ceil(stacks / 48) } : {}),
  }
}
function endpoints(node: Depot, item: string, entry: boolean) {
  const ports = node.terminals?.filter((t) => t.entry === entry && t.item === item)
  return ports?.length === 1 ? ports[0] : undefined
}

// Reserve material once. Feeds form a directed acyclic graph. A depot
// with no incoming routes uses its own supply. For a linked depot, only
// forward what all its linked inputs can sustain at a common utilization.
export function deliveryNetwork(sites: Depot[]) {
  const accounts = new Map<string, Account>(),
    routes: Delivery[] = []
  const lookup = new Map(sites.map((s) => [s.id, s]))
  if (lookup.size !== sites.length) throw new Error('Site identifiers must be distinct.')
  const waiting = new Map<string, number>()
  for (const s of sites) {
    const n = s.feeds.filter((f) => lookup.has(f.source)).length
    waiting.set(s.id, n)
    accounts.set(s.id, { left: {}, short: n ? { ...s.inputs } : {}, received: {}, coverage: 1 })
  }
  const ready = sites.filter((s) => !waiting.get(s.id))
  for (const source of ready) {
    const current = accounts.get(source.id)!
    for (const [item, missing] of Object.entries(current.short)) {
      if (missing <= eps) {
        delete current.short[item]
        continue
      }
      current.coverage = Math.min(current.coverage, 1 - missing / source.inputs[item])
    }
    current.left = times(source.outputs, current.coverage)
    const targets = sites
      .flatMap((target) =>
        target.feeds.filter((f) => f.source === source.id).map((feed) => ({ target, feed })),
      )
      .sort((a, b) => a.feed.priority - b.feed.priority)
    for (const { target, feed } of targets) {
      const receiver = accounts.get(target.id)!
      const lines: Cargo[] = []
      for (const item of Object.keys(receiver.short)) {
        const rate = Math.min(current.left[item] ?? 0, receiver.short[item])
        if (rate <= eps) continue
        current.left[item] -= rate
        receiver.short[item] -= rate
        receiver.received[item] = (receiver.received[item] ?? 0) + rate
        const start = endpoints(source, item, false),
          end = endpoints(target, item, true)
        lines.push(
          cargo(start ?? source.center, end ?? target.center, item, rate, feed, !!start && !!end),
        )
      }
      routes.push({ source: source.id, target: target.id, feed, lines })
      const pending = waiting.get(target.id)! - 1
      waiting.set(target.id, pending)
      if (!pending) ready.push(target)
    }
  }
  if (ready.length < sites.length)
    throw new Error('This connection would send material in a loop. Choose another destination.')
  return { accounts, routes }
}
