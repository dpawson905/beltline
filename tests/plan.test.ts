import { describe, it, expect } from 'vitest'
import {
  items,
  machines,
  addAmounts,
  products,
  recipes,
  primary,
  type Amounts,
} from '../src/core/catalog'
import { plan, safePlan } from '../src/core/plan'
import { INITIAL, readProject, importProject, serializeProject } from '../src/core/project'

describe('production planning', () => {
  it('consolidates demand before rounding on the starter line', () => {
    const p = plan(INITIAL)
    expect(p.required).toEqual({ Desc_OreIron_C: 60 })
    expect(p.counts).toEqual({
      Build_MinerMk1_C: 1,
      Build_SmelterMk1_C: 2,
      Build_ConstructorMk1_C: 5,
      Build_AssemblerMk1_C: 1,
    })
    expect(p.count).toBe(9)
    expect(p.power).toBeCloseTo(42.939, 3)
    expect(p.issues).toEqual([])
    expect(p.steps.map((s) => s.clock).sort()).toEqual([100, 100, 100, 100, 75, 75])
    expect(p.flows).toHaveLength(6)
    expect(p.costs.Desc_Cable_C).toBeGreaterThanOrEqual(40)
  })
  it('balances by-products and converts liters to cubic meters', () => {
    const p = plan({ ...INITIAL, product: 'Desc_AluminumIngot_C', rate: 120 })
    expect(p.required.Desc_OreBauxite_C).toBeCloseTo(120)
    expect(p.required.Desc_Water_C).toBeCloseTo(120)
    expect(p.required.Desc_RawQuartz_C).toBeCloseTo(60)
    expect(p.required.Desc_Coal_C).toBeCloseTo(60)
    expect(p.surplus).toEqual({})
    expect(
      p.flows.find((f) => f.from === 'Desc_AluminumScrap_C' && f.item === 'Desc_Water_C')?.rate,
    ).toBe(60)
  })
  it('tracks by-product overflow explicitly', () => {
    const p = plan({ ...INITIAL, product: 'Desc_Plastic_C', rate: 20 })
    expect(p.surplus).toEqual({ Desc_HeavyOilResidue_C: 10 })
    expect(p.required.Desc_LiquidOil_C).toBe(30)
  })
  it('reports input, machine port, trunk capacity and power deficits', () => {
    const p = plan({ ...INITIAL, rate: 10, belt: 1, limits: { Desc_OreIron_C: 36 }, power: 70 })
    expect(p.possible).toBeCloseTo(3)
    expect(new Set(p.issues.map((i) => i.kind))).toEqual(new Set(['line', 'source', 'power']))
    const q = plan({
      ...INITIAL,
      product: 'Desc_Rotor_C',
      rate: 4,
      belt: 1,
      lanes: { Desc_IronScrew_C: 2 },
    })
    expect(q.issues.some((i) => i.item === 'Desc_IronScrew_C' && i.kind === 'port')).toBe(true)
  })
  it('can switch to a cast screw line or import screws from offsite', () => {
    const p = plan({ ...INITIAL, overrides: { Desc_IronScrew_C: 'Recipe_Alternate_Screw_C' } })
    expect(p.count).toBe(8)
    expect(p.steps.find((s) => s.item === 'Desc_IronRod_C')).toBeUndefined()
    const q = plan({ ...INITIAL, overrides: { Desc_IronScrew_C: 'external' } })
    expect(q.required).toEqual({ Desc_OreIron_C: 45, Desc_IronScrew_C: 60 })
    expect(q.count).toBe(6)
  })
  it('supports closed loops but rejects recipes that just package and unpackage', () => {
    const p = plan({
      ...INITIAL,
      product: 'Desc_Plastic_C',
      rate: 30,
      overrides: {
        Desc_Plastic_C: 'Recipe_Alternate_Plastic_1_C',
        Desc_Rubber_C: 'Recipe_Alternate_RecycledRubber_C',
      },
    })
    expect(p.required.Desc_LiquidOil_C).toBeCloseTo(45)
    const unpackage = recipes.find((r) => r.name === 'Unpackage Water')!
    expect(
      safePlan({ ...INITIAL, product: 'Desc_Water_C', overrides: { Desc_Water_C: unpackage.id } }).error,
    ).toMatch(/cannot supply/)
  })
  it('accounts for shards and full machine amplification', () => {
    const p = plan({ ...INITIAL, rate: 10, clock: 200, amplified: [INITIAL.product] })
    const last = p.steps.find((s) => s.item === INITIAL.product)!
    expect(last.power).toBe(60)
    expect(p.required.Desc_OreIron_C).toBe(60)
    expect(p.sloops).toBe(2)
    expect(p.shards).toBeGreaterThan(0)
  })
  it('has a known name, usable machine and positive cycle time for every recipe', () => {
    for (const r of recipes) {
      expect(machines[r.machine]).toBeDefined()
      expect(r.seconds).toBeGreaterThan(0)
      expect(primary(r)).toBeTruthy()
      for (const id of [...Object.keys(r.inputs), ...Object.keys(r.outputs)])
        expect(items[id].name).toBeTruthy()
    }
  })
  it('conserves material for every default output', () => {
    for (const product of products) {
      const p = plan({ ...INITIAL, product, rate: 5 })
      const net: Amounts = {}
      for (const step of p.steps) {
        addAmounts(net, step.outputs)
        addAmounts(net, step.inputs, -1)
        expect(step.clock, product).toBeLessThanOrEqual(100.001)
        expect(step.power).toBeGreaterThanOrEqual(0)
      }
      expect(net[product], product).toBeCloseTo(5, 5)
      for (const [id, qty] of Object.entries(net)) {
        expect(qty, product + ' ' + id).toBeGreaterThanOrEqual(-1e-6)
        if (id !== product) expect(qty).toBeCloseTo(p.surplus[id] ?? 0, 5)
      }
    }
  })
})
describe('file validation', () => {
  it('imports the local plan format and refuses unknown formats', () => {
    expect(importProject(serializeProject(INITIAL))).toEqual(INITIAL)
    expect(() => importProject('{}')).toThrow()
    for (const change of [
      { product: 'unknown' },
      { rate: NaN },
      { rate: Infinity },
      { rate: 0 },
      { overrides: { [INITIAL.product]: 'external' } },
      { miner: 4 },
      { power: -1 },
      { limits: { constructor: 1 } },
    ]) {
      expect(() => readProject({ ...INITIAL, ...change })).toThrow()
    }
  })
})
