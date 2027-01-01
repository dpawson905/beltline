import { ROUTING, type Arrangement, type Distribution } from './routing'
import { smokeRule, DEFAULT_SMOKE, type SmokeRule } from './roof'
import { IRON_ORE, items, products, type Amounts } from './catalog'

export type Goal = { item: string; rate: number }
export type GuideSource = 'split' | 'plan'
export type BuildingStyle = 'micro' | 'mega'
export type Growth = 'out' | 'up' | 'remote'
export type Transfer = 'auto' | 'belt' | 'truck'
export type GuideSettings = {
  nodeId?: string
  pad?: { width: number; depth: number }
  localBelts?: boolean
  distribution?: Distribution
  bridge?: boolean
  floorHeight?: number
  source: GuideSource
  style: BuildingStyle
  shared: boolean
  resource: string
  miner: number
  purity: number
  branches: Goal[]
  goals: Goal[]
  reserve: Amounts
  rebalance: boolean
  maxMachines: number
  tier: number
  gap: number
  growth: Growth
  smoke: SmokeRule
  floorLimit: number
  distance: number
  transfer: Transfer
  threshold: number
  roundTrip: number
  done: string[]
}
export const IRON_BRANCHES = ['Desc_IronPlate_C', 'Desc_IronRod_C', 'Desc_IronScrew_C']
export const START_GUIDE: GuideSettings = {
  source: 'split',
  style: 'micro',
  shared: false,
  resource: IRON_ORE,
  miner: 1,
  purity: 1,
  branches: IRON_BRANCHES.map((item) => ({ item, rate: 20 })),
  goals: [],
  reserve: {},
  rebalance: true,
  maxMachines: 6,
  tier: 1,
  gap: 1,
  growth: 'out',
  smoke: DEFAULT_SMOKE,
  floorLimit: 4,
  distance: 600,
  transfer: 'auto',
  threshold: 500,
  roundTrip: 5,
  done: [],
}
export function readGuide(value: unknown): GuideSettings {
  const s = value as GuideSettings
  const fail = (): never => {
    throw new Error('Invalid factory guide settings.')
  }
  const number = (n: number, lo: number, hi: number, integer = false) =>
    Number.isFinite(n) && n >= lo && n <= hi && (!integer || Number.isInteger(n)) ? n : fail()
  const oneOf = <T extends string | number>(s: T, allowed: readonly T[]) =>
    allowed.includes(s) ? s : fail()
  function goals(list: Goal[], min: number) {
    if (!Array.isArray(list) || list.length > 8 || new Set(list.map((g) => g.item)).size !== list.length)
      return fail()
    return list.map((g) => ({ item: oneOf(g.item, products), rate: number(g.rate, min, 100000) }))
  }
  if (
    !s ||
    !Object.hasOwn(items, s.resource) ||
    !items[s.resource].resource ||
    !s.branches?.length ||
    !Array.isArray(s.done) ||
    s.done.length > 3000 ||
    s.done.some((v) => typeof v !== 'string' || v.length > 340) ||
    !s.reserve ||
    typeof s.reserve !== 'object'
  )
    return fail()
  const reserve: Amounts = {}
  for (const [id, n] of Object.entries(s.reserve)) {
    if (!Object.hasOwn(items, id)) return fail()
    reserve[id] = number(n, 0, 1e9)
  }
  const bool = (x: boolean) => (typeof x === 'boolean' ? x : fail())
  return {
    ...(s.pad === undefined
      ? {}
      : {
          pad: s.pad
            ? { width: number(s.pad.width, 2, 64, true), depth: number(s.pad.depth, 2, 64, true) }
            : fail(),
        }),
    ...(s.localBelts === undefined ? {} : { localBelts: bool(s.localBelts) }),
    ...(s.nodeId === undefined
      ? {}
      : {
          nodeId:
            typeof s.nodeId === 'string' && s.nodeId.length > 0 && s.nodeId.length <= 240
              ? s.nodeId
              : fail(),
        }),
    distribution:
      s.distribution === undefined ? undefined : oneOf(s.distribution, ['manifold', 'balanced']),
    bridge: s.bridge === undefined ? undefined : bool(s.bridge),
    floorHeight: s.floorHeight === undefined ? undefined : oneOf(s.floorHeight, [12, 16, 20, 24]),
    source: oneOf(s.source, ['split', 'plan']),
    style: oneOf(s.style, ['micro', 'mega']),
    shared: bool(s.shared),
    resource: s.resource,
    miner: number(s.miner, 1, 3, true),
    purity: oneOf(s.purity, [0.5, 1, 2]),
    branches: goals(s.branches, 0),
    goals: goals(s.goals, 0.01),
    reserve,
    smoke: smokeRule(s.smoke),
    rebalance: bool(s.rebalance),
    maxMachines: number(s.maxMachines, 1, 32, true),
    tier: number(s.tier, 1, 3, true),
    gap: number(s.gap, 0, 8),
    growth: oneOf(s.growth, ['out', 'up', 'remote']),
    floorLimit: number(s.floorLimit, 2, 24, true),
    distance: number(s.distance, 1, 50000),
    transfer: oneOf(s.transfer, ['auto', 'belt', 'truck']),
    threshold: number(s.threshold, 1, 50000),
    roundTrip: number(s.roundTrip, 0.1, 10000),
    done: [...new Set(s.done)],
  }
}

export function guideRouteSettings(cfg: GuideSettings, plan?: Arrangement): Arrangement {
  const base = cfg.source === 'plan' && plan ? plan : ROUTING
  return {
    ...base,
    stack: true,
    height: cfg.floorHeight ?? base.height,
    distribution: cfg.distribution ?? base.distribution,
    bridge: cfg.bridge ?? base.bridge,
    smoke: cfg.smoke,
  }
}
