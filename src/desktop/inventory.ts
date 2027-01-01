import { carried, unlockedItems, type Inventory, type Player } from '../core/inventory'
import { milestones, tierLimit } from '../core/milestones'

type Amounts = Record<string, number>
export type SentInventory = Omit<Inventory, 'unlocked' | 'progress'> & {
  recipes: string[]
  known: string[]
  bought: string[]
  active: string
  paid: Record<string, Amounts>
  phase: string
}
// Rust reads the save. What the ids mean is decided here, as in inventoryFile.ts.
export function readSent(v: SentInventory): Inventory {
  const players: Player[] = v.players.map((p) => ({
    ...p,
    slots: p.slots.map((s) => (s.id && !carried[s.id] ? { ...s, fixed: true } : s)),
  }))
  const bought = new Set(v.bought)
  const isMilestone = (id: string) => Object.hasOwn(milestones, id)
  return {
    session: v.session,
    players,
    unlocked: unlockedItems(v.recipes, [
      ...v.known,
      ...players.flatMap((p) => p.slots.map((s) => s.id)),
    ]),
    storage: v.storage,
    depot: v.depot,
    progress: {
      done: Object.keys(milestones).filter((id) => bought.has(id)),
      maxTier: tierLimit(v.phase, bought.has('Schematic_Tutorial5_C')),
      paid: Object.fromEntries(Object.entries(v.paid).filter(([id]) => isMilestone(id))),
      ...(isMilestone(v.active) && !bought.has(v.active) ? { active: v.active } : {}),
    },
  }
}
