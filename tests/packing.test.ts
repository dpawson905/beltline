import { describe, expect, it } from 'vitest'
import { items } from '../src/core/catalog'
import { sampleWorld } from '../src/world/sample'
import { cleanCost, packingList, stores } from '../src/world/packing'
const plate = 'Desc_IronPlate_C'
const origin = { x: 0, y: 0 }
const world = sampleWorld(),
  stock = stores(world)[0]
describe('packing trips at a build site', () => {
  it('carries partial stacks, reserves closer supplies on earlier trips and reports the remainder', () => {
    const size = items[plate].stack
    const costs = { scope: 'blueprint' as const, cost: { [plate]: size * 2 + 5, Desc_NeverSeen_C: 1 } }
    const shelf = (id: string, x: number, n: number) => ({
      ...stock,
      id,
      at: [x, 0, 0] as [number, number, number],
      output: { [plate]: n },
    })
    const chests = [shelf('other', 70, size * 2), shelf('near', 4, size * 2 + 2)]
    const t = packingList(costs, origin, chests, 2, 2, 2)
    expect(t.stacks).toBe(5)
    expect(t.trips).toBe(3)
    expect(t.unknown).toEqual({ Desc_NeverSeen_C: 2 })
    expect(t.stops.map((s) => [s.place.id, s.items[plate]])).toEqual([
      ['near', 2],
      ['other', size * 2 - 2],
    ])
    const last = packingList(costs, origin, chests, 2, 3, 2)
    expect(last.lines[0]).toMatchObject({ quantity: 10, missing: 8, count: 1 })
    expect(last.slots).toBe(1)
  })
  it('keeps only usable material costs and explored storage', () => {
    expect(cleanCost({ [plate]: 30, waste: 2, Desc_Bad_C: -1, Desc_Other_C: 'two' })).toEqual({
      [plate]: 30,
    })
    expect(cleanCost([])).toBeUndefined()
    expect(stores(world).length).toBeGreaterThan(0)
    expect(stores({ ...world, source: 'save' })).toHaveLength(0)
    expect(stores({ ...world, source: 'save' }, undefined, false)).toEqual(stores(world))
    for (const n of [0, -2, 1001, 1.1])
      expect(() => packingList({ scope: 'machines', cost: {} }, origin, [], n)).toThrow(/slots/)
  })
})
