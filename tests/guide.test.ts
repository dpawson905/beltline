import { describe, expect, it } from 'vitest'
import { IRON_ORE, DEFAULT_ITEM, products, items } from '../src/core/catalog'
import {
  guide,
  blockProject,
  equalSplit,
  preset,
  transferLabel,
  type LayoutGuide,
} from '../src/core/guide'
import { START_GUIDE, IRON_BRANCHES, readGuide, type GuideSettings } from '../src/core/guideConfig'
import { plan } from '../src/core/plan'
import { INITIAL, readProject } from '../src/core/project'
import { roofRequired } from '../src/core/roof'
import { ROUTING } from '../src/core/routing'

const [plate, rod, screw] = IRON_BRANCHES
const grow = { ...START_GUIDE, goals: [{ item: DEFAULT_ITEM, rate: 5 }] }
function checkMaterial(l: LayoutGuide) {
  const net: Record<string, number> = {}
  expect(l.blocks.length).toBeGreaterThan(0)
  for (const b of l.blocks) {
    expect(b.repeat).toBeGreaterThanOrEqual(1)
    expect(Number.isInteger(b.repeat)).toBe(true)
    for (const [item, n] of Object.entries(b.inputs)) {
      const incoming = l.flows.filter((t) => t.item === item && t.to === b.id)
      expect(incoming.reduce((sum, f) => sum + f.rate, 0)).toBeCloseTo(n * b.repeat, 5)
      net[item] = (net[item] ?? 0) - n * b.repeat
    }
    for (const [item, n] of Object.entries(b.outputs)) {
      const outgoing = l.flows.filter((t) => t.item === item && t.from === b.id)
      expect(outgoing.reduce((sum, f) => sum + f.rate, 0)).toBeLessThanOrEqual(n * b.repeat + 0.00001)
      net[item] = (net[item] ?? 0) + n * b.repeat
    }
  }
  for (const [id, n] of Object.entries(net)) expect(n).toBeCloseTo(l.outputs[id] ?? 0, 5)
  expect(Number.isFinite(l.area)).toBe(true)
}
function checkRoof(l: LayoutGuide, config: GuideSettings) {
  for (const b of l.blocks) {
    for (const t of b.steps)
      if (t.recipe && roofRequired(t.machine, config.smoke)) {
        expect(b.roof, t.machine).toBe(true)
        expect(b.floor, t.machine).toBe(l.floors)
      }
    if (b.region === 'source') expect(b.floor).toBe(1)
  }
  for (const f of l.flows) {
    const src = l.blocks.find((b) => b.id === f.from)!,
      dest = l.blocks.find((b) => b.id === f.to)!
    if (src.floor !== dest.floor) {
      expect(f.via).toBe(items[f.item].fluid ? 'vertical pipe' : 'lift')
      expect(f.rise).toBe(l.floorHeights[dest.floor - 1] - l.floorHeights[src.floor - 1])
    }
  }
}
describe('node split and staged expansion', () => {
  it('keeps independent lines and an optional shared smelter bank distinct from pooled production', () => {
    const g = guide(INITIAL)
    expect(g.branches.map((b) => b.raw)).toEqual([20, 20, 20])
    expect(g.capacity).toBe(60)
    expect(g.micro.count).toBe(11)
    expect(g.mega.count).toBe(9)
    expect(g.micro.outputs[plate]).toBeCloseTo(40 / 3)
    expect(g.micro.outputs[rod]).toBeCloseTo(20)
    expect(g.micro.outputs[screw]).toBeCloseTo(80)
    expect(g.micro.flows.map((f) => f.rate)).toEqual([20, 20, 20])
    const shared = guide(INITIAL, { ...START_GUIDE, shared: true })
    expect(shared.active.count).toBe(10)
    expect(shared.linkItem).toBe('Desc_IronIngot_C')
    for (const l of [shared.active, g.micro, g.mega]) checkMaterial(l)
  })
  it('preserves unused rods until the user explicitly redirects their ore', () => {
    const g = guide(INITIAL, grow)
    expect(g.fraction * 5).toBeCloseTo(20 / 9)
    expect(g.limiting).toBe(plate)
    expect(g.request).toBe(80)
    expect(g.shortage).toBe(20)
    expect(g.targets).toEqual({ [DEFAULT_ITEM]: 5, [rod]: 20 })
    const r = guide(INITIAL, { ...grow, reserve: { [rod]: 0 } })
    expect(r.branches.map((b) => b.needed)).toEqual([45, 0, 15])
    expect(r.request).toBe(60)
    expect(r.shortage).toBe(0)
    expect(r.active.outputs).toEqual({ [DEFAULT_ITEM]: 5 })
    expect(r.single?.rate).toBe(5)
    expect(plan(r.single!).required[IRON_ORE]).toBe(60)
    for (const l of [g.micro, g.mega, r.micro, r.mega]) checkMaterial(l)
  })
  it('moves only cross-site cargo by truck, with independent distance and travel time controls', () => {
    const cfg = { ...grow, growth: 'remote' as const, distance: 600 }
    const g = guide(INITIAL, cfg)
    const shipments = g.active.flows.filter((t) => t.via === 'truck')
    expect(shipments.map((f) => f.item).sort()).toEqual([plate, screw].sort())
    expect(shipments.find((f) => f.item === screw)?.rate).toBe(60)
    expect(shipments.find((f) => f.item === plate)?.rate).toBe(30)
    expect(shipments.every((t) => t.lanes === 1 && t.distance === 600)).toBe(true)
    expect(guide(INITIAL, { ...cfg, distance: 499 }).active.flows.every((t) => t.via === 'belt')).toBe(
      true,
    )
    expect(
      guide(INITIAL, { ...cfg, transfer: 'belt' }).active.flows.every((t) => t.via === 'belt'),
    ).toBe(true)
    expect(
      guide(INITIAL, { ...cfg, roundTrip: 10000 }).active.flows.some(
        (t) => t.via === 'truck' && t.lanes > 1,
      ),
    ).toBe(true)
  })
  it('splits non-divisible supplies and other resources without losing material', () => {
    expect(
      equalSplit(
        Array.from({ length: 7 }, (_, i) => ({ item: String(i), rate: i })),
        60,
      ).reduce((s, b) => s + b.rate, 0),
    ).toBeCloseTo(60, 7)
    const config = preset({ ...START_GUIDE, miner: 2, purity: 2 }, 'Desc_OreCopper_C')
    expect(config.branches.map((b) => b.rate)).toEqual([80, 80, 80])
    const g = guide(INITIAL, config)
    expect(g.request).toBeCloseTo(240)
    checkMaterial(g.micro)
  })
  it('groups an industrial line into repeated sets with supply preserved', () => {
    const big = { ...INITIAL, product: 'Desc_ModularFrameHeavy_C', rate: 40 }
    const s = { ...START_GUIDE, source: 'plan' as const, maxMachines: 4 }
    const g = guide(big, s)
    expect(g.active.count).toBeGreaterThan(1000)
    expect(g.active.count).toBe(plan(big).count)
    expect(g.active.blocks.some((b) => b.repeat > 5)).toBe(true)
    expect(g.active.blocks.filter((b) => b.region !== 'source').every((b) => b.count <= 4)).toBe(true)
    expect(g.active.outputs[big.product]).toBeCloseTo(40)
    checkMaterial(g.active)
  })
  it('turns a single independent branch into a plan with external handoffs', () => {
    const g = guide(INITIAL)
    const b = g.active.blocks.find((b) => b.item === screw)!
    const project = blockProject(INITIAL, g, b)!
    expect(project.overrides[IRON_ORE]).toBe('external')
    expect(plan(readProject(project)).count).toBe(b.count)
    expect(project.guide).toBeUndefined()
  })
  it('rejects malformed settings and duplicate products', () => {
    expect(() => readGuide({ ...START_GUIDE, smoke: 'off' })).toThrow()
    expect(() =>
      readGuide({ ...START_GUIDE, branches: [...START_GUIDE.branches, START_GUIDE.branches[0]] }),
    ).toThrow()
    expect(() => guide(INITIAL, { ...grow, goals: [{ item: plate, rate: 10 }] })).toThrow()
  })
})
describe('open-air exhaust rule', () => {
  it('agrees with measured decks, preserves pitch and shows down lifts', () => {
    const s = { ...START_GUIDE, source: 'plan' as const, growth: 'up' as const }
    const p = { ...INITIAL, route: { ...ROUTING, height: 16 } }
    const l = guide(p, s).micro
    expect(l.floorHeights).toEqual([0, 16, 32])
    expect(l.blocks.map((b) => b.floor)).toEqual([1, 3, 2, 2, 2, 1])
    expect(l.flows.filter((l) => l.via === 'lift').map((l) => l.rise)).toEqual([32, -16, -16, -16, -16])
    expect(transferLabel(l.flows[0])).toContain('↑ 32 m')
    checkRoof(l, s)
    const strict = guide(p, { ...s, smoke: 'all' })
    expect(strict.micro.blocks.filter((b) => b.roof)).toHaveLength(4)
    expect(strict.micro.flows.filter((t) => t.viaFloor === 2)).toHaveLength(2)
  })
  it('separates mixed split branches vertically without changing the 20/20/20 recipe math', () => {
    const s = { ...START_GUIDE, growth: 'up' as const }
    const g = guide(INITIAL, s)
    expect(g.micro.blocks.filter((b) => b.roof)).toHaveLength(3)
    expect(g.micro.flows.filter((l) => l.rise === 12)).toHaveLength(3)
    expect(g.micro.flows.filter((l) => l.rise === -12)).toHaveLength(3)
    expect(g.micro.floors).toBe(2)
    for (const l of [g.micro, g.mega]) {
      checkRoof(l, s)
      checkMaterial(l)
    }
  })
  it('keeps chimneys and vents clear for all catalog targets in micro and mega factories', () => {
    const s = { ...START_GUIDE, source: 'plan' as const, growth: 'up' as const, floorLimit: 3 }
    for (const product of products) {
      const g = guide({ ...INITIAL, product, rate: 4 }, s)
      for (const l of [g.micro, g.mega]) {
        expect(l.floors).toBeLessThanOrEqual(3)
        expect(l.count).toBe(g.combined.count)
        expect(l.outputs[product], product).toBeCloseTo(4, 5)
        checkRoof(l, s)
      }
    }
  }, 30_000)
})
