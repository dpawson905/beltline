import data from './milestones.json' with { type: 'json' }
import { unlockedItems } from './inventory.ts'

export type Milestone = {
  name: string
  tier: number
  cost: Record<string, number>
  schematics: string[]
  recipes: string[]
  items: string[]
  flags: string[]
  slots: number
  hands: number
}
export const milestones = data as unknown as Record<string, Milestone>
export type Progress = {
  done: string[]
  maxTier: number
  // Parts already handed in, by milestone, and the one selected at the HUB.
  paid?: Record<string, Record<string, number>>
  active?: string
}

const last = (path: string) => path.split('.').at(-1)!
// Finishing a Space Elevator phase opens the next tiers. HUB upgrades come first.
export function tierLimit(phase: string, onboarded: boolean) {
  if (!onboarded) return 0
  const n = Number(/_Phase_(\d+)$/.exec(phase.replace(/_C$/, ''))?.[1] ?? 0)
  return [2, 4, 6, 8][n] ?? 9
}
export function lockReason(id: string, { done, maxTier }: Progress) {
  if (done.includes(id)) return 'Already unlocked'
  if (maxTier === 0) return 'Finish the HUB upgrades first'
  return milestones[id].tier > maxTier ? 'Needs a later Space Elevator phase' : ''
}
export const itemsFrom = (ids: string[]) =>
  unlockedItems(
    ids.flatMap((id) => milestones[id].recipes.map(last)),
    ids.flatMap((id) => milestones[id].items.map(last)),
  )
