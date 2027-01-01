import { describe, it, expect } from 'vitest'
import { IRON_ORE, products } from '../src/core/catalog'
import { INITIAL } from '../src/core/project'
import { plan } from '../src/core/plan'
import { outageTable, stress } from '../src/core/stress'

const p = plan(INITIAL)
const plate = 'Desc_IronPlate_C'
const offline = { item: plate, count: 1 }
describe('test one fixed production mix', () => {
  it('reallocates work only to surviving equipment and accounts for power', () => {
    const result = stress(p, INITIAL, { offline })
    expect(result.current.rate).toBeCloseTo(2.5)
    expect(result.recovered.rate).toBeCloseTo(10 / 3)
    expect(result.recovered.clocks[plate]).toBeCloseTo(100)
    expect(result.recovered.constraints[0]).toMatchObject({ kind: 'production', item: plate })
    const over = stress(p, INITIAL, { offline }, 150)
    expect(over.recovered.rate).toBeCloseTo(5)
    expect(over.recovered.shards).toBe(1)
    expect(over.changes).toHaveLength(1)
    expect(over.changes[0]).toMatchObject({ item: plate, active: 1, before: 75, after: 150 })
    expect(over.recovered.mw).toBeGreaterThan(p.power)
    expect(outageTable(p, INITIAL).filter((a) => a.retuned === 0)).toHaveLength(3)
  })
  it('keeps material and port constraints in effect, including during overclocking', () => {
    const r = stress(p, INITIAL, { offline, delivery: { item: IRON_ORE, available: 24 } }, 250)
    expect(r.current.rate).toBeCloseTo(2)
    expect(r.recovered.rate).toBeCloseTo(2)
    expect(r.recovered.constraints[0].kind).toBe('delivery')
    const stop = stress(p, INITIAL, { offline: { item: IRON_ORE, count: 1 } }, 250)
    expect(stop.recovered.rate).toBe(0)
    expect(stop.changes).toHaveLength(0)
    const s = {
      ...INITIAL,
      rate: 10,
      belt: 1,
      lanes: { [IRON_ORE]: 5, Desc_IronIngot_C: 5, Desc_IronScrew_C: 5 },
    }
    const q = stress(plan(s), s, { offline: { item: IRON_ORE, count: 1 } }, 250)
    expect(q.recovered.rate).toBeCloseTo(5)
    expect(q.recovered.constraints.find((c) => c.kind === 'port')?.item).toBe(IRON_ORE)
  })
  it('solves the fixed-count average power ceiling and respects zero power', () => {
    const q = stress(p, INITIAL, { budget: p.power / 2 })
    expect(q.current.rate).toBeCloseTo(2.5)
    expect(q.recovered.rate).toBeGreaterThan(q.current.rate)
    expect(q.recovered.rate).toBeLessThan(5)
    expect(q.recovered.mw).toBeCloseTo(p.power / 2)
    expect(q.recovered.constraints[0].kind).toBe('power')
    expect(stress(p, INITIAL, { budget: 0 }).recovered.rate).toBe(0)
  })
  it('matches all baseline plans at installed clocks and handles tiny rates', () => {
    for (const product of products) {
      const s = { ...INITIAL, product, rate: 0.01 }
      const q = plan(s)
      const { current, recovered } = stress(q, s)
      expect(current.rate, product).toBeCloseTo(q.possible, 7)
      expect(recovered.rate, product).toBeCloseTo(q.possible, 7)
      if (!q.issues.length) expect(recovered.mw, product).toBeCloseTo(q.power, 5)
    }
  })
  it('rejects unknown delivery lines, impossible outage counts and invalid recovery clocks', () => {
    expect(() => stress(p, INITIAL, { delivery: { item: 'other', available: 0 } })).toThrow()
    expect(() => stress(p, INITIAL, { offline: { ...offline, count: 3 } })).toThrow()
    expect(() => stress(p, INITIAL, { offline: { ...offline, count: 1.5 } })).toThrow()
    expect(() => stress(p, INITIAL, {}, 300)).toThrow()
    expect(() => stress(p, INITIAL, { budget: NaN })).toThrow()
  })
})
