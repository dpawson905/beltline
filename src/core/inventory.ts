import data from './inventory.json' with { type: 'json' }
import type { Progress } from './milestones.ts'

export type Carried = { name: string; stack: number; path: string }
export const carried: Record<string, Carried> = data.items
const products: Record<string, string[]> = data.recipes

// A slot the editor must not touch is fixed: equipment and other items with
// their own state, and items from mods, whose stack size is unknown here.
export type Slot = { id: string; count: number; fixed?: boolean; size?: number; only?: string }
export type Changes = Record<string, number>
export type Player = { id: string; name: string; slots: Slot[] }
export type Inventory = {
  session: string
  players: Player[]
  unlocked: string[]
  storage: Record<string, number>
  depot: Record<string, number>
  progress: Progress
}
export type SaveEdit = { player: string; changes: Changes; milestones: string[] }

// Keep the new name clear of the game's own autosave rotation.
export function editedName(name: string, date = new Date()) {
  const base = name
    .replace(/\.sav$/i, '')
    .replace(/_inventory_\d{8}-\d{6}$/, '')
    .replace(/_autosave_\d+$/i, '')
    .slice(0, 80)
    .trim()
  const p = (n: number) => String(n).padStart(2, '0')
  const day = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}`
  return `${base}_inventory_${day}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}.sav`
}

export function unlockedItems(recipes: Iterable<string>, known: Iterable<string>) {
  const found = new Set<string>()
  for (const r of recipes) for (const id of products[r] ?? []) found.add(id)
  for (const id of known) if (carried[id]) found.add(id)
  return [...found].sort((a, b) => carried[a].name.localeCompare(carried[b].name))
}
export function totals(slots: Slot[]) {
  const sum: Record<string, number> = {}
  for (const s of slots) if (s.id && !s.fixed) sum[s.id] = (sum[s.id] ?? 0) + s.count
  return sum
}
export const freeSlots = (slots: Slot[]) => slots.filter((s) => !s.id).length

// Set the total carried for each changed item. Existing stacks are topped up
// first, then empty slots are used. Nothing else moves.
export function applyChanges(slots: Slot[], changes: Changes): Slot[] {
  const next = slots.map((s) => ({ ...s }))
  const now = totals(slots)
  const entries = Object.entries(changes).map(([id, target]) => {
    if (!Object.hasOwn(carried, id)) throw new Error('Unknown item ' + id + '.')
    if (!Number.isSafeInteger(target) || target < 0)
      throw new Error('Enter a whole number for ' + carried[id].name + '.')
    return { id, delta: target - (now[id] ?? 0) }
  })
  for (const { id, delta } of entries) {
    let remove = -delta
    for (let i = next.length - 1; i >= 0 && remove > 0; i--) {
      const s = next[i]
      if (s.id !== id || s.fixed) continue
      const n = Math.min(s.count, remove)
      remove -= n
      s.count -= n
      if (!s.count) s.id = ''
    }
  }
  for (const { id, delta } of entries) {
    let add = delta
    for (const existing of [true, false])
      for (const s of next) {
        if (add <= 0) break
        if (s.fixed || s.id !== (existing ? id : '') || (s.only && s.only !== id)) continue
        const n = Math.min(add, (s.size || carried[id].stack) - s.count)
        if (n <= 0) continue
        s.id = id
        s.count += n
        add -= n
      }
    if (add > 0)
      throw new Error(`Not enough room for ${add.toLocaleString('en-US')} more ${carried[id].name}.`)
  }
  return next
}

// Add as much of each item as the inventory can hold on top of earlier
// changes. Parts that need another trip are reported instead of failing.
export function fitChanges(slots: Slot[], changes: Changes, add: Changes) {
  const next = { ...changes }
  const left: Changes = {}
  const now = totals(slots)
  const fits = (id: string, n: number) => {
    try {
      applyChanges(slots, { ...next, [id]: n })
      return true
    } catch {
      return false
    }
  }
  for (const [id, n] of Object.entries(add)) {
    const base = next[id] ?? now[id] ?? 0
    let low = 0,
      high = n
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      if (fits(id, base + mid)) low = mid
      else high = mid - 1
    }
    if (low) next[id] = base + low
    if (low < n) left[id] = n - low
  }
  return { changes: next, left }
}
