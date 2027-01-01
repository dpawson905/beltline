import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtemp, open, readFile, readdir, rm, stat, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  applyChanges,
  carried,
  freeSlots,
  totals,
  unlockedItems,
  type Slot,
} from '../src/core/inventory'
import { editSave, readInventory } from '../src/world/inventoryFile'
import { itemsFrom, lockReason, milestones, tierLimit } from '../src/core/milestones'
import { writeEdited } from '../scripts/local-saves'
import { editedName } from '../src/core/inventory'

const SPHERE = 'Desc_WAT2_C',
  PLATE = 'Desc_IronPlate_C'
const slots: Slot[] = [
  { id: SPHERE, count: 3 },
  { id: 'Desc_Mod_C', count: 7, fixed: true },
  { id: PLATE, count: 150 },
  { id: '', count: 0 },
  { id: PLATE, count: 200 },
  { id: '', count: 0 },
]
describe('milestones', () => {
  it('follows Space Elevator phases and HUB upgrades', () => {
    expect(tierLimit('', false)).toBe(0)
    expect(tierLimit('', true)).toBe(2)
    expect([0, 1, 2, 3, 4, 5].map((n) => tierLimit('GP_Project_Assembly_Phase_' + n, true))).toEqual([
      2, 4, 6, 8, 9, 9,
    ])
    const progress = { done: ['Schematic_1-1_C'], maxTier: 2 }
    expect(lockReason('Schematic_1-1_C', progress)).toContain('Already')
    expect(lockReason('Schematic_2-1_C', progress)).toBe('')
    expect(lockReason('Schematic_3-1_C', progress)).toContain('later')
  })
  it('includes hidden unlocks and the items a milestone makes available', () => {
    expect(milestones['Schematic_5-1_C'].schematics).toHaveLength(2)
    expect(itemsFrom(['Schematic_3-4_C'])).toContain('Desc_SteelIngot_C')
  })
})
describe('inventory changes', () => {
  it('tops up a stack before using empty slots and leaves the input alone', () => {
    const next = applyChanges(slots, { [SPHERE]: 60, [PLATE]: 400 })
    expect(next.map((s) => s.count)).toEqual([50, 7, 200, 10, 200, 0])
    expect(totals(next)).toEqual({ [SPHERE]: 60, [PLATE]: 400 })
    expect(slots[0].count).toBe(3)
  })
  it('removes from the last stack and frees room for additions in the same edit', () => {
    const next = applyChanges(slots, { [PLATE]: 0, [SPHERE]: 200 })
    expect(totals(next)).toEqual({ [SPHERE]: 200 })
    expect(next[1]).toEqual(slots[1])
    expect(freeSlots(next)).toBe(1)
  })
  it('rejects overflow, fractions, negatives and unknown items', () => {
    expect(() => applyChanges(slots, { [SPHERE]: 151 })).toThrow(
      'Not enough room for 1 more Mercer Sphere',
    )
    for (const n of [1.5, -1, NaN, '5' as unknown as number])
      expect(() => applyChanges(slots, { [SPHERE]: n })).toThrow('whole number')
    for (const id of ['Desc_Mod_C', 'constructor', '__proto__x'])
      expect(() => applyChanges(slots, { [id]: 1 })).toThrow('Unknown item')
  })
  it('respects slots with their own size or a required item', () => {
    const odd: Slot[] = [
      { id: '', count: 0, only: PLATE },
      { id: '', count: 0, size: 5 },
    ]
    expect(applyChanges(odd, { [SPHERE]: 5 }).map((s) => s.count)).toEqual([0, 5])
    expect(() => applyChanges(odd, { [SPHERE]: 6 })).toThrow('Not enough room')
  })
  it('lists products of unlocked recipes and discovered items only', () => {
    expect(unlockedItems(['Recipe_IronPlate_C', 'Recipe_Unknown_C'], [SPHERE, 'Desc_Mod_C'])).toEqual([
      PLATE,
      SPHERE,
    ])
  })
  it('keeps new names clear of autosaves and earlier edits', () => {
    const d = new Date(2026, 11, 31, 9, 5, 7)
    expect(editedName('Desert_autosave_2.sav', d)).toBe('Desert_inventory_20261231-090507.sav')
    expect(editedName('Desert_inventory_20261230-010101.sav', d)).toBe(
      'Desert_inventory_20261231-090507.sav',
    )
  })
})

// Point BELTLINE_INVENTORY_SAVE at a copy of a real save to run these.
const sample = process.env.BELTLINE_INVENTORY_SAVE
describe.skipIf(!sample)('a real save', () => {
  let folder = ''
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'beltline-inventory-'))
  })
  afterAll(() => rm(folder, { recursive: true, force: true }))
  it('writes a new checked file, changes only the chosen items and keeps the original', async () => {
    const path = join(folder, 'World_autosave_1.sav')
    await copyFile(sample!, path)
    const original = await readFile(path)
    const info = await stat(path)
    const before = readInventory(original)
    const player = before.players[0]
    const id = before.unlocked[0]
    const target = (totals(player.slots)[id] ?? 0) + 12
    const file = await open(path)
    const name = await writeEdited(
      file,
      {
        path,
        name: 'World_autosave_1.sav',
        time: info.mtimeMs,
        bytes: info.size,
        dev: info.dev,
        ino: info.ino,
      },
      { player: player.id, changes: { [id]: target }, milestones: [] },
    ).finally(() => file.close())
    expect((await readdir(folder)).sort()).toEqual(['World_autosave_1.sav', name].sort())
    expect((await readFile(path)).equals(original)).toBe(true)
    const after = readInventory(await readFile(join(folder, name)))
    expect(totals(after.players[0].slots)).toEqual({ ...totals(player.slots), [id]: target })
    expect(after.players[0].slots.filter((s) => s.fixed)).toEqual(player.slots.filter((s) => s.fixed))
    expect(after.unlocked).toEqual(before.unlocked)
  }, 60000)
  it('refuses locked items, missing players and empty edits', async () => {
    const bytes = await readFile(sample!)
    const { players, unlocked } = readInventory(bytes)
    const locked = Object.keys(carried).find((id) => !unlocked.includes(id))
    if (locked)
      expect(() =>
        editSave(bytes, 'x', { player: players[0].id, changes: { [locked]: 1 }, milestones: [] }),
      ).toThrow('not unlocked')
    expect(() => editSave(bytes, 'x', { player: 'nobody', changes: {}, milestones: [] })).toThrow(
      'no longer',
    )
    expect(() => editSave(bytes, 'x', { player: players[0].id, changes: {}, milestones: [] })).toThrow(
      'Choose at least one',
    )
  }, 60000)
})
