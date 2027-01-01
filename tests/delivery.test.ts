import { describe, it, expect } from 'vitest'
import { DEFAULT_ITEM, defaultRecipe, items, primary, recipes, type Amounts } from '../src/core/catalog'
import {
  cargo,
  deliveryNetwork,
  destinations,
  netTrade,
  readFeeds,
  receivingMachine,
  supportedRate,
  type Depot,
  type Feed,
} from '../src/core/delivery'
import { guide } from '../src/core/guide'
import { examplePlan } from '../src/core/examples'
import { readProject } from '../src/core/project'
import { plan } from '../src/core/plan'
import { siteTemplate } from '../src/world/site'
import { connected, cargoMethod } from '../src/world/deliveries'

const plate = 'Desc_IronPlate_C',
  screw = 'Desc_IronScrew_C',
  rod = 'Desc_IronRod_C'
const rip = defaultRecipe(DEFAULT_ITEM)!
const starter = guide(examplePlan('split')).active.outputs
const origin = { x: 0, y: 0, z: 0 }
const feed = (source: string, priority = 1): Feed => ({
  source,
  via: 'auto',
  belt: 1,
  roundTrip: 5,
  threshold: 500,
  priority,
})
const node = (id: string, inputs: Amounts = {}, outputs: Amounts = {}, feeds: Feed[] = []): Depot => ({
  id,
  title: id,
  center: origin,
  inputs,
  outputs,
  feeds,
})
describe('Factories in separate locations', () => {
  it('recommends reinforced plates, computes the bottleneck and makes a one-assembler plan with external supplies', () => {
    expect(destinations(starter)[0]).toBe(rip)
    const full = receivingMachine(rip, starter)
    expect(full.supported).toBeCloseTo(20 / 9)
    expect(full.missing[plate]).toBeCloseTo(50 / 3)
    expect(full.inputs).toEqual({ [plate]: 30, [screw]: 60 })
    const small = receivingMachine(rip, starter, supportedRate(full.supported, full.full))
    expect(small.missing).toEqual({})
    expect(small.clock).toBeCloseTo(400 / 9)
    expect(small.inputs[screw]).toBeCloseTo(80 / 3)
    const p = readProject(small.project)
    const solution = plan(p)
    expect(solution.count).toBe(1)
    expect(solution.imports.sort()).toEqual([plate, screw])
    const t = siteTemplate(p, 1, { tier: 3, gap: 2 })
    expect(t.single?.clock).toBeCloseTo(400 / 9)
    expect(t.trade.inputs[plate]).toBeCloseTo(40 / 3)
    expect(t.trade.outputs[DEFAULT_ITEM]).toBeCloseTo(20 / 9)
    expect(supportedRate(0.04999, 5)).toBeUndefined()
    expect(supportedRate(0.05, 5)).toBe(0.05)
    expect(supportedRate(5, 5)).toBe(5)
    expect(() => receivingMachine(rip, starter, -1)).toThrow(/positive/)
  })
  it('uses the net supply when the process reuses one of its outputs', () => {
    const r = recipes.find((r) => r.name === 'Encased Uranium Cell')!
    const full = receivingMachine(r, {
      Desc_SulfuricAcid_C: 30,
      Desc_OreUranium_C: 50,
      Desc_Cement_C: 15,
    })
    expect(full.inputs.Desc_SulfuricAcid_C).toBe(30)
    expect(full.recycled).toEqual({ Desc_SulfuricAcid_C: 10 })
    expect(full.supported).toBe(25)
    expect(plan(full.project).required).toEqual(full.inputs)
    const half = netTrade([{ recipe: r, clock: 50, boost: 1 }])
    expect(half.inputs.Desc_SulfuricAcid_C).toBe(15)
    expect(half.outputs[primary(r)]).toBe(12.5)
    const boost = netTrade([{ recipe: rip, clock: 150, boost: 2 }])
    expect(boost.outputs[DEFAULT_ITEM]).toBe(15)
    expect(boost.inputs[plate]).toBe(45)
  })
  it('can restore a viable receiving plan for every listed recipe', () => {
    const choices = destinations(Object.fromEntries(Object.keys(items).map((id) => [id, 1e5])))
    expect(choices.length).toBeGreaterThan(200)
    for (const r of choices) {
      const full = receivingMachine(r, {})
      const p = plan(readProject(full.project))
      expect(p.count, r.name).toBe(1)
      for (const [id, n] of Object.entries(full.inputs)) expect(p.required[id], r.name).toBeCloseTo(n)
    }
  })
  it('reserves each product only once and propagates shortages to downstream sites', () => {
    const n = deliveryNetwork([
      node('last', { [DEFAULT_ITEM]: 2 }, { final: 1 }, [feed('second')]),
      node('first', { [plate]: 10 }, {}, [feed('source', 1)]),
      node('second', { [plate]: 10, [screw]: 12 }, { [DEFAULT_ITEM]: 5 }, [feed('source', 2)]),
      node('source', {}, starter),
    ])
    expect(n.accounts.get('first')!.coverage).toBe(1)
    expect(n.accounts.get('second')!.coverage).toBeCloseTo(1 / 3)
    expect(n.accounts.get('last')!.short[DEFAULT_ITEM]).toBeCloseTo(1 / 3)
    expect(n.accounts.get('last')!.left.final).toBeCloseTo(5 / 6)
    const free = n.accounts.get('source')!.left
    expect(free[plate]).toBeCloseTo(0)
    expect(free[screw]).toBe(68)
    expect(free[rod]).toBe(20)
    const shared = n.routes.filter((r) => r.source === 'source')
    expect(shared[0].target).toBe('first')
    expect(shared[0].lines[0].rate + shared[1].lines[0].rate).toBeCloseTo(starter[plate])
    expect(starter[screw]).toBe(80)
  })
  it('can fill a shortfall from a second source with distinct belt terminals', () => {
    const one = node('1', {}, { [plate]: 5 }),
      two = node('2', {}, { [plate]: 8, [screw]: 26 })
    const target = node('3', { [plate]: 10, [screw]: 20 }, {}, [feed('1'), feed('2')])
    one.terminals = [{ ...origin, x: -300, y: -400, entry: false, item: plate }]
    target.terminals = [{ ...origin, z: 12, entry: true, item: plate }]
    const n = deliveryNetwork([one, two, target])
    expect(n.accounts.get('3')!.short).toEqual({})
    expect(n.accounts.get('3')!.received).toEqual({ [plate]: 10, [screw]: 20 })
    expect(n.accounts.get('2')!.left).toEqual({ [plate]: 3, [screw]: 6 })
    expect(n.routes[0].lines[0]).toMatchObject({ exact: true, distance: 500, rise: 12, via: 'truck' })
    expect(n.routes[1].lines[0].exact).toBe(false)
  })
  it('checks belt, pipe and fleet thresholds including whole truck boundaries', () => {
    const end = { x: 300, y: 400, z: 12 }
    const full = cargo(origin, end, plate, (48 * items[plate].stack) / 5, feed('A'))
    expect(full).toMatchObject({ via: 'truck', distance: 500, rise: 12, stacks: 48, trucks: 1 })
    expect(cargo(origin, end, plate, full.rate + 0.01, feed('A')).trucks).toBe(2)
    const small = cargo(origin, end, plate, 2, feed('A'))
    expect(cargoMethod(small, feed('A'))).toContain('1 stack/trip')
    expect(cargo(end, origin, 'Desc_Water_C', 301, feed('A'))).toMatchObject({
      via: 'pipe',
      rise: -12,
      lanes: 2,
    })
    expect(cargo(origin, { ...end, x: 299 }, screw, 60, feed('A'))).toMatchObject({
      via: 'belt',
      lanes: 1,
    })
    expect(cargo(origin, end, screw, 60.1, { ...feed('A'), via: 'belt' })).toMatchObject({
      via: 'belt',
      lanes: 2,
    })
  })
  it('rejects loops and duplicate ids, and cleans unusable persisted links', () => {
    const a = node('a', {}, starter, [feed('b')]),
      b = node('b', {}, starter, [feed('a')])
    expect(() => deliveryNetwork([a, b])).toThrow(/loop/)
    expect(connected([a, b]).routes).toEqual([])
    expect(connected([a, b]).warning).toContain('loop')
    expect(() => deliveryNetwork([a, a])).toThrow(/distinct/)
    expect(deliveryNetwork([a]).routes).toEqual([])
    expect(readFeeds(null)).toEqual([])
    expect(
      readFeeds([
        null,
        feed('a'),
        feed('a'),
        { ...feed('b'), threshold: 0 },
        { ...feed('c'), roundTrip: Infinity },
        { ...feed('c'), via: 'warp' },
        { ...feed('d'), belt: 10 },
        feed(''),
      ]),
    ).toEqual([feed('a')])
  })
})
