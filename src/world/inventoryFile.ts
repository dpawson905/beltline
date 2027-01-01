import { Parser } from '@etothepii/satisfactory-file-parser/build/parser/parser.js'
import type { SaveObject } from '@etothepii/satisfactory-file-parser/build/parser/satisfactory/types/objects/SaveObject.js'
import {
  applyChanges,
  carried,
  unlockedItems,
  type Inventory,
  type Player,
  type SaveEdit,
  type Slot,
} from '../core/inventory.ts'
import { lockReason, milestones, tierLimit, type Progress } from '../core/milestones.ts'

type Ref = { levelName: string; pathName: string }
type Stack = {
  properties: {
    Item?: { value: { itemReference: Ref; itemState?: { hasValidStruct?: boolean } } }
    NumItems?: { value: number }
  }
}
type Property = {
  type?: string
  name?: string
  propertyTagType?: unknown
  flags?: number
  value?: unknown
  values?: unknown[]
}
type Save = ReturnType<typeof Parser.ParseSave>
type Source = { player: Player; stacks: Stack[]; inventory: SaveObject }

const idOf = (path?: string) => path?.split('.').at(-1) ?? ''
const props = (o?: SaveObject) => (o?.properties ?? {}) as unknown as Record<string, Property>
const refs = (p?: Property) => ((p?.values ?? []) as Ref[]).map((r) => idOf(r?.pathName))
const objects = (save: Save) => Object.values(save.levels).flatMap((l) => l.objects) as SaveObject[]
const buffer = (b: Uint8Array) =>
  b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
const parse = (name: string, bytes: Uint8Array) => Parser.ParseSave(name, buffer(bytes))

function write(save: Save) {
  const parts: Uint8Array[] = []
  Parser.WriteSave(
    save,
    (header) => parts.unshift(header),
    (chunk) => parts.push(chunk),
  )
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.byteLength
  }
  return out
}
function slotsOf(inventory: SaveObject, stacks: Stack[]) {
  const p = props(inventory)
  const sizes = (p.mArbitrarySlotSizes?.values ?? []) as number[]
  const allowed = refs(p.mAllowedItemDescriptors)
  return stacks.map(({ properties: s }, i): Slot => {
    const id = idOf(s.Item?.value.itemReference.pathName)
    return {
      id,
      count: id ? (s.NumItems?.value ?? 0) : 0,
      ...(!s.Item || !s.NumItems || (id && (!carried[id] || s.Item.value.itemState?.hasValidStruct))
        ? { fixed: true }
        : {}),
      ...(sizes[i] > 0 ? { size: sizes[i] } : {}),
      ...(allowed[i] ? { only: allowed[i] } : {}),
    }
  })
}
function sources(all: SaveObject[]): Source[] {
  const byName = new Map(all.map((o) => [o.instanceName, o]))
  const found: Source[] = []
  for (const o of all) {
    if (!o.typePath.endsWith('.Char_Player_C')) continue
    const p = props(o)
    const inventory = byName.get((p.mInventory?.value as Ref | undefined)?.pathName ?? '')
    const stacks = props(inventory).mInventoryStacks?.values as Stack[] | undefined
    if (!inventory || !stacks?.length) continue
    const name = p.mCachedPlayerName?.value
    found.push({
      player: {
        id: idOf(o.instanceName),
        name: typeof name === 'string' && name ? name.slice(0, 80) : 'Player ' + (found.length + 1),
        slots: slotsOf(inventory, stacks),
      },
      stacks,
      inventory,
    })
  }
  return found
}
function unlocks(all: SaveObject[], players: Player[]) {
  const manager = props(recipeManager(all))
  const state = props(all.find((o) => o.typePath.endsWith('.BP_GameState_C')))
  return unlockedItems(refs(manager.mAvailableRecipes), [
    ...refs(manager.mAvailableItemDescriptors),
    ...refs(state.mPickedUpItems),
    ...players.flatMap((p) => p.slots.map((s) => s.id)),
  ])
}
const schematicManager = (all: SaveObject[]) =>
  all.find((o) => /SchematicManager(_C)?$/.test(o.typePath))
const recipeManager = (all: SaveObject[]) => all.find((o) => /RecipeManager(_C)?$/.test(o.typePath))
// A list of items with a count for each, as the game stores costs and the depot.
function amounts(list?: Property) {
  const sum: Record<string, number> = {}
  for (const v of (list?.values ?? []) as { properties: Record<string, Property> }[]) {
    const id = idOf((v.properties.ItemClass?.value as Ref | undefined)?.pathName)
    const n = v.properties.amount?.value ?? v.properties.Amount?.value
    if (id && typeof n === 'number' && n > 0) sum[id] = (sum[id] ?? 0) + n
  }
  return sum
}
function progress(all: SaveObject[]): Progress {
  const manager = props(schematicManager(all))
  const bought = new Set(refs(manager.mPurchasedSchematics))
  const active = idOf((manager.mActiveSchematic?.value as Ref | undefined)?.pathName)
  const paid: NonNullable<Progress['paid']> = {}
  for (const v of (manager.mPaidOffSchematic?.values ?? []) as {
    properties: Record<string, Property>
  }[]) {
    const id = idOf((v.properties.schematic?.value as Ref | undefined)?.pathName)
    if (Object.hasOwn(milestones, id)) paid[id] = amounts(v.properties.ItemCost)
  }
  const phase = props(all.find((o) => /GamePhaseManager(_C)?$/.test(o.typePath))).mCurrentGamePhase
  return {
    done: Object.keys(milestones).filter((id) => bought.has(id)),
    maxTier: tierLimit(
      idOf((phase?.value as Ref | undefined)?.pathName),
      bought.has('Schematic_Tutorial5_C'),
    ),
    paid,
    ...(Object.hasOwn(milestones, active) && !bought.has(active) ? { active } : {}),
  }
}
// The game restores anything missing here from the purchased schematics when
// it loads. Write the full result anyway, so the file matches a normal save.
function unlockMilestones(all: SaveObject[], ids: string[]) {
  const now = progress(all)
  const bought = props(schematicManager(all))
  const known = props(recipeManager(all))
  const totals = props(all.find((o) => /UnlockSubsystem(_C)?$/.test(o.typePath)))
  for (const id of new Set(ids)) {
    if (!Object.hasOwn(milestones, id)) throw new Error('Unknown milestone ' + id + '.')
    const reason = lockReason(id, now)
    if (reason) throw new Error(`${milestones[id].name}: ${reason}.`)
    const m = milestones[id]
    for (const [field, paths] of [
      [bought.mPurchasedSchematics, m.schematics],
      [known.mAvailableRecipes, m.recipes],
      [known.mAvailableItemDescriptors, m.items],
    ] as const) {
      if (!paths.length) continue
      if (!field?.values) throw new Error('This save does not store unlocks in a way Beltline knows.')
      const present = new Set((field.values as Ref[]).map((r) => r.pathName))
      for (const pathName of paths)
        if (!present.has(pathName)) field.values.push({ levelName: '', pathName })
    }
    for (const [name, n] of [
      ['mNumTotalInventorySlots', m.slots],
      ['mNumTotalArmEquipmentSlots', m.hands],
    ] as const) {
      if (!n) continue
      if (typeof totals[name]?.value !== 'number')
        throw new Error('This save does not store slot counts in a way Beltline knows.')
      totals[name].value = (totals[name].value as number) + n
    }
    // This reader keeps a true value in bit 16 of the flags. See flagValue in parse.ts.
    for (const name of m.flags)
      totals[name] = {
        type: 'BoolProperty',
        name,
        propertyTagType: { name: 'BoolProperty', children: [] },
        flags: 16,
        value: false,
      }
    if (idOf((bought.mActiveSchematic?.value as Ref | undefined)?.pathName) === id)
      delete bought.mActiveSchematic
    const paid = bought.mPaidOffSchematic
    if (paid?.values) {
      paid.values = paid.values.filter(
        (v) =>
          idOf(
            ((v as { properties: Record<string, Property> }).properties.schematic?.value as Ref)
              ?.pathName,
          ) !== id,
      )
      if (!paid.values.length) delete bought.mPaidOffSchematic
    }
  }
}
// Containers a player can take from, including the HUB and personal boxes.
// Stations and machines are left out because their contents are in use.
function contents(all: SaveObject[]) {
  const sum: Record<string, number> = {}
  const add = (id: string, n?: number) => {
    if (id && n) sum[id] = (sum[id] ?? 0) + n
  }
  const byName = new Map(all.map((o) => [o.instanceName, o]))
  for (const o of all) {
    if (!/\.Build_Storage\w+_C$/.test(o.typePath)) continue
    const inventory =
      byName.get((props(o).mStorageInventory?.value as Ref | undefined)?.pathName ?? '') ??
      byName.get(o.instanceName + '.StorageInventory')
    for (const { properties: s } of (props(inventory).mInventoryStacks?.values ?? []) as Stack[])
      add(idOf(s.Item?.value.itemReference.pathName), s.NumItems?.value)
  }
  return sum
}
export function readInventory(bytes: Uint8Array): Inventory {
  const save = parse('Save', bytes)
  const all = objects(save)
  const players = sources(all).map((s) => s.player)
  if (!players.length) throw new Error('No player inventory was found in this save.')
  return {
    session: String(save.header.sessionName ?? ''),
    players,
    unlocked: unlocks(all, players),
    storage: contents(all),
    depot: amounts(
      props(all.find((o) => /CentralStorageSubsystem(_C)?$/.test(o.typePath))).mStoredItems,
    ),
    progress: progress(all),
  }
}
const text = (o: unknown) => JSON.stringify(o, (_, v) => (typeof v === 'bigint' ? v + 'n' : v))
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])

// Refuse any save this library cannot reproduce exactly, then change only the
// chosen stacks and milestones and read the finished file back before anyone can use it.
export function editSave(
  bytes: Uint8Array,
  saveName: string,
  { player: playerId, changes, milestones: wanted }: SaveEdit,
): Uint8Array {
  const save = parse(saveName, bytes)
  if (!same(write(save), bytes))
    throw new Error('This save has data Beltline cannot copy exactly, so it was left alone.')
  const all = objects(save)
  const list = sources(all)
  const source = list.find((s) => s.player.id === playerId)
  if (!source) throw new Error('That player is no longer in this save.')
  const before = source.player.slots
  unlockMilestones(all, wanted)
  const allowed = new Set(
    unlocks(
      all,
      list.map((s) => s.player),
    ),
  )
  for (const id of Object.keys(changes))
    if (!allowed.has(id)) throw new Error((carried[id]?.name ?? id) + ' is not unlocked in this save.')
  const after = applyChanges(before, changes)
  let edits = wanted.length
  after.forEach((slot, i) => {
    if (slot.id === before[i].id && slot.count === before[i].count) return
    const p = source.stacks[i].properties
    p.Item!.value.itemReference = { levelName: '', pathName: slot.id ? carried[slot.id].path : '' }
    p.NumItems!.value = slot.count
    edits++
  })
  if (!edits) throw new Error('Choose at least one change first.')
  const header = save.header as { saveName?: string }
  if (header.saveName !== undefined) header.saveName = saveName
  const result = write(save)
  const check = parse(saveName, result)
  const copy = objects(check)
  if (
    text(check.header) !== text(save.header) ||
    copy.length !== all.length ||
    copy.some((o, i) => text(o) !== text(all[i])) ||
    text(sources(copy).find((s) => s.player.id === playerId)?.player.slots) !== text(after)
  )
    throw new Error('The edited copy did not pass its check, so nothing was saved.')
  return result
}
