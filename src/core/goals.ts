import { INITIAL, MAX_RATE, MIN_RATE, type Project } from './project'
import { nameOf, products, type Amounts } from './catalog'
import type { Inventory } from './inventory'
import { lockReason, milestones } from './milestones'
import { planTargets } from './plan'

// What a milestone still needs, after the parts already handed in at the HUB.
export type Goal = { id: string; name: string; tier: number; need: Amounts; reason: string }

export function saveGoals({ progress }: Inventory): Goal[] {
  return Object.entries(milestones)
    .filter(([id]) => !progress.done.includes(id))
    .map(([id, m]) => ({
      id,
      name: m.name,
      tier: m.tier,
      need: Object.fromEntries(
        Object.entries(m.cost)
          .map(([item, n]) => [item, n - (progress.paid?.[id]?.[item] ?? 0)] as const)
          .filter(([, n]) => n > 0),
      ),
      reason: lockReason(id, progress),
    }))
}
// Prefer the milestone chosen at the HUB, then the first one that is open.
export const nextGoal = (goals: Goal[], active?: string) =>
  goals.find((g) => g.id === active) ?? goals.find((g) => !g.reason) ?? goals[0]

type Settings = Pick<Project, 'miner' | 'purity' | 'clock' | 'belt' | 'pipe'>
const settingsOf = ({ miner, purity, clock, belt, pipe }: Settings): Project => ({
  ...INITIAL,
  miner,
  purity,
  clock,
  belt,
  pipe,
})
// Round up so a plan never finishes later than asked.
export const rateFor = (amount: number, minutes: number) =>
  Math.min(MAX_RATE, Math.max(MIN_RATE, Math.ceil((amount / minutes) * 100 - 1e-6) / 100))

export function productionFor(short: Amounts, minutes: number, settings: Settings) {
  const targets = Object.fromEntries(
    Object.entries(short)
      .filter(([id, n]) => n > 0 && products.includes(id))
      .map(([id, n]) => [id, rateFor(n, minutes)]),
  )
  if (!Object.keys(targets).length) return { targets }
  try {
    return { targets, plan: planTargets(settingsOf(settings), targets) }
  } catch (e) {
    return { targets, error: e instanceof Error ? e.message : 'Cannot plan these parts.' }
  }
}
export const goalProject = (goal: string, item: string, rate: number, settings: Settings): Project => ({
  ...settingsOf(settings),
  name: `${nameOf(item)} for ${goal}`.slice(0, 64).trim(),
  product: item,
  rate,
})
// Minutes until the current output covers every missing part. Undefined when
// at least one of them is not being made.
export function finishTime(short: Amounts, making: Amounts) {
  const times = Object.entries(short)
    .filter(([, n]) => n > 0)
    .map(([id, n]) => (making[id] > 0 ? n / making[id] : Infinity))
  const last = Math.max(0, ...times)
  return Number.isFinite(last) ? last : undefined
}
export function duration(minutes: number) {
  if (minutes < 1) return 'under a minute'
  const total = Math.ceil(minutes)
  const h = Math.floor(total / 60),
    m = total % 60
  return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ')
}
