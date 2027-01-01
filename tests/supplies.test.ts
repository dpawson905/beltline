import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { fitChanges, freeSlots, applyChanges, totals, type Slot } from '../src/core/inventory'
import { plan } from '../src/core/plan'
import { INITIAL } from '../src/core/project'
import { ironRoute, ROUTING, pathLength } from '../src/core/routing'
import { compareParts, fromSave, layoutParts, machineParts, SHARD } from '../src/core/supplies'
import { parseStock, supplyOf } from '../src/monitor/frm'
import { readInventory } from '../src/world/inventoryFile'

const PLATE = 'Desc_IronPlate_C',
  ROD = 'Desc_IronRod_C',
  CEMENT = 'Desc_Cement_C',
  CABLE = 'Desc_Cable_C',
  STEEL = 'Desc_SteelPlate_C'

describe('parts check', () => {
  it('uses carried and depot parts first, then storage, then reports the rest', () => {
    const [a, b, c] = compareParts(
      { [PLATE]: 100, [ROD]: 100, [CEMENT]: 100 },
      {
        players: [{ id: 'x', name: 'X', items: { [PLATE]: 60, [ROD]: 10 } }],
        depot: { [PLATE]: 40, [ROD]: 20 },
        storage: { [PLATE]: 500, [ROD]: 500, [CEMENT]: 30 },
      },
    )
    expect([a.fetch, a.missing]).toEqual([0, 0])
    expect([b.fetch, b.missing]).toEqual([70, 0])
    expect([c.fetch, c.missing]).toEqual([30, 70])
  })
  it('counts only the chosen player', () => {
    const players = [
      { id: 'a', name: 'A', items: { [PLATE]: 5 } },
      { id: 'b', name: 'B', items: { [PLATE]: 9 } },
    ]
    expect(compareParts({ [PLATE]: 9 }, { players }, 'b')[0].missing).toBe(0)
    expect(compareParts({ [PLATE]: 9 }, { players }, 'a')[0].missing).toBe(4)
  })
  it('counts carried equipment, which a Miner Mk.1 needs', () => {
    const miner = 'BP_ItemDescriptorPortableMiner_C'
    const s = fromSave({
      session: '',
      unlocked: [],
      storage: {},
      depot: {},
      progress: { done: [], maxTier: 0 },
      players: [{ id: 'a', name: 'A', slots: [{ id: miner, count: 1, fixed: true }] }],
    })
    expect(compareParts(machineParts(plan(INITIAL)), s).find((r) => r.id === miner)!.missing).toBe(0)
  })
  it('adds shards for overclocked machines', () => {
    const p = plan({ ...INITIAL, rate: 50, clock: 250 })
    expect(p.shards).toBeGreaterThan(0)
    expect(machineParts(p)).toEqual({ ...p.costs, [SHARD]: p.shards })
  })
  it('prices floors, fittings, belts and lifts of the drawn layout', () => {
    const r = ironRoute(plan(INITIAL), ROUTING)
    const sum = layoutParts(r, { belt: 3, pipe: 1 })
    const splitters = r.fittings.filter((f) => f.kind === 'splitter').length
    const mergers = r.fittings.length - splitters
    expect(sum[CEMENT]).toBe(5 * r.tiles)
    expect(sum[CABLE]).toBe(2 * splitters)
    expect(sum[PLATE]).toBe(2 * r.fittings.length)
    expect(sum[ROD]).toBe(2 * mergers)
    expect(sum[STEEL]).toBe(
      r.runs.reduce((n, l) => n + Math.ceil(pathLength(l) / 2), 0) +
        r.lifts.reduce((n, l) => n + 2 * Math.ceil(Math.abs(l.end - l.start) / 2), 0),
    )
  })
  it('keeps lists FRM did not report unknown', () => {
    const s = supplyOf(parseStock(null, [{ ClassName: PLATE, Amount: 7 }], null))
    expect(s).toEqual({ players: undefined, storage: { [PLATE]: 7 }, depot: undefined })
    expect(compareParts({ [PLATE]: 9 }, s)[0]).toMatchObject({ fetch: 7, missing: 2 })
  })
  it('adds what fits and reports what is left', () => {
    const slots: Slot[] = [
      { id: PLATE, count: 150 },
      { id: '', count: 0 },
    ]
    const { changes, left } = fitChanges(slots, {}, { [PLATE]: 40, [ROD]: 500, [CEMENT]: 5 })
    expect(changes).toEqual({ [PLATE]: 190, [ROD]: 200 })
    expect(left).toEqual({ [ROD]: 300, [CEMENT]: 5 })
    const after = applyChanges(slots, changes)
    expect(freeSlots(after)).toBe(0)
    expect(totals(after)).toEqual(changes)
    expect(fitChanges(slots, { [PLATE]: 100 }, { [PLATE]: 10 }).changes).toEqual({ [PLATE]: 110 })
  })
})
// Point BELTLINE_DEPOT_SAVE at a copy of a save with depot contents to run this.
const sample = process.env.BELTLINE_DEPOT_SAVE
describe.skipIf(!sample)('a real save', () => {
  it('reads storage and the Dimensional Depot', async () => {
    const s = fromSave(readInventory(await readFile(sample!)))
    expect(Object.keys(s.depot!).length).toBeGreaterThan(0)
    expect(Object.keys(s.storage!).length).toBeGreaterThan(0)
    for (const list of [s.depot!, s.storage!])
      for (const [id, n] of Object.entries(list)) {
        expect(id).toMatch(/_C$/)
        expect(n).toBeGreaterThan(0)
      }
  }, 60000)
})
