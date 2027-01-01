import { DEFAULT_ITEM, IRON_ORE } from './catalog'
import { INITIAL, readProject, type Project } from './project'
import { START_GUIDE } from './guideConfig'
import type { TowerMode } from './nativeRows'
import { ROUTING } from './routing'

export const examples = [
  {
    id: 'split',
    name: 'Three-way iron split',
    short: '20 / 20 / 20',
    floors: 2,
    detail: 'Independent lines for plates, rods and screws. Three roof smelters use 20 ore/min each.',
  },
  {
    id: 'upgrade',
    name: 'Keep three smelters',
    short: '5 reinforced plates/min',
    floors: 3,
    detail: 'Redirect the rod supply. Two smelters make ingots for plates and one feeds screws.',
  },
  {
    id: 'compact',
    name: 'Shared smelting',
    short: '5 reinforced plates/min',
    floors: 3,
    detail: 'Use two roof smelters and split the ingots 45/15. Nine machines including the miner.',
  },
] as const
export const smallExamples = [
  {
    id: 'split4',
    name: '4 × 4 iron split',
    short: '20 / 20 / 20',
    floors: 4,
    detail:
      'Send one ore belt to the roof. Split it into three 20/min feeds. Collect all three products on the ground floor.',
  },
  {
    id: 'upgrade4',
    name: '4 × 4 three-smelter upgrade',
    short: '5 reinforced plates/min',
    floors: 3,
    detail:
      'Keep three smelters. Move them down one level and redirect the rod supply to make reinforced plates.',
  },
  {
    id: 'plates4',
    name: '4 × 4 reinforced plates',
    short: '5 reinforced plates/min',
    floors: 3,
    detail:
      'Share two roof smelters. Make plates and rods on F2 and cross the screw belt over the plate feed on F1.',
  },
] as const
export const handPlans = [...examples, ...smallExamples]
export type Example = (typeof handPlans)[number]['id']
export function towerPlan(mode: TowerMode) {
  const p = examplePlan(mode === 'starter' ? 'split' : mode === 'dedicated' ? 'upgrade' : 'compact')
  const distribution = mode === 'balanced' || mode === 'starter' ? 'balanced' : 'manifold'
  return readProject({
    ...p,
    route: p.route ? { ...p.route, distribution } : undefined,
    guide: { ...p.guide!, distribution, tier: 2 },
  })
}
export function examplePlan(id: string): Project {
  const small = smallExamples.find((x) => x.id === id)
  if (small) {
    const reinforced = small.id === 'plates4'
    const plan = examplePlan(reinforced ? 'compact' : small.id === 'upgrade4' ? 'upgrade' : 'split')
    return readProject({
      ...plan,
      name: small.name,
      guide: {
        ...plan.guide!,
        ...(reinforced ? { source: 'plan', shared: false, goals: [], reserve: {}, floorLimit: 5 } : {}),
        pad: { width: 4, depth: 4 },
        localBelts: true,
      },
    })
  }
  const example = examples.find((x) => x.id === id)
  if (!example) throw new Error('Unknown starter plan.')
  const reinforced = example.id !== 'split'
  const settings = { ...ROUTING, distribution: 'balanced' as const }
  return readProject({
    ...INITIAL,
    name: example.name,
    belt: 2,
    limits: { [IRON_ORE]: 60 },
    route: example.id === 'compact' ? settings : undefined,
    guide: {
      ...START_GUIDE,
      tier: reinforced ? 2 : 1,
      distribution: settings.distribution,
      shared: example.id === 'compact',
      bridge: reinforced,
      growth: 'up',
      goals: reinforced ? [{ item: DEFAULT_ITEM, rate: 5 }] : [],
      reserve: reinforced ? { Desc_IronRod_C: 0 } : {},
    },
  })
}
