import { describe, it, expect } from 'vitest'
import { INITIAL, type Project } from '../src/core/project'
import { DEFAULT_ITEM, belts, items, nameOf, products } from '../src/core/catalog'
import { guide, type Guide } from '../src/core/guide'
import { START_GUIDE, type GuideSettings } from '../src/core/guideConfig'
import { guideDrawing } from '../src/core/guideRoute'
import { plan } from '../src/core/plan'
import { materialRows } from '../src/core/materialRows'
import { junctions } from '../src/core/connections'
import { plannerRoute, standardRouting } from '../src/core/plannerRoute'
import { ROUTING, type Route } from '../src/core/routing'
import { checkClearance } from './clearance'
import { siteTemplate } from '../src/world/site'
import { floorSheet } from '../src/core/sheet'
import { routeLayout } from '../src/scene/routeLayout'

const cfg: GuideSettings = { ...START_GUIDE, growth: 'up', source: 'plan' }
function audit(g: Guide, r: Route) {
  const nodes = junctions(r)
  expect(nodes.filter((j) => j.issues.length).map((j) => [j.id, j.issues])).toEqual([])
  const parts = [...r.machines, ...nodes].map((m) => m.id)
  expect(new Set(parts).size).toEqual(parts.length)
  const reachable = new Set(g.active.blocks.filter((b) => b.region === 'source').map((b) => b.id))
  for (const id of reachable) for (const l of r.runs) if (l.from === id) reachable.add(l.to)
  expect(parts.filter((id) => !reachable.has(id))).toEqual([])
  const output = new Set(['output'])
  for (const id of output) for (const l of r.runs) if (l.to === id) output.add(l.from)
  expect(parts.filter((id) => !output.has(id))).toEqual([])
  for (const m of r.machines) {
    const step = g.active.blocks.find((b) => b.id === m.blockId)!.steps.find((t) => t.item === m.item)!
    const incoming = r.runs.filter((l) => l.to === m.id),
      outgoing = r.runs.filter((l) => l.from === m.id)
    expect(incoming.map((l) => l.item).sort()).toEqual(Object.keys(step.inputs).sort())
    for (const l of incoming) expect(l.rate).toBeCloseTo(step.inputs[l.item] / step.count)
    expect(outgoing).toHaveLength(1)
    expect(outgoing[0].item).toEqual(m.item)
    expect(outgoing[0].rate).toBeCloseTo(step.rate / step.count)
    const points = incoming.map((l) => l.points.at(-1)!)
    expect(new Set(points.map((v) => v.join(','))).size).toBe(incoming.length)
    expect(points.every(([x, y]) => y === m.y + 1 && (m.yaw === 0 ? x < m.x : x > m.x))).toBe(true)
  }
  for (const [item, n] of Object.entries(g.active.outputs)) {
    expect(
      r.runs.filter((l) => l.to === 'output' && l.item === item).reduce((v, l) => v + l.rate, 0),
    ).toBeCloseTo(n)
  }
  for (const [i, t] of r.lifts.entries())
    for (const v of r.lifts.slice(i + 1)) {
      if (
        Math.max(t.start, t.end) < Math.min(v.start, v.end) ||
        Math.max(v.start, v.end) < Math.min(t.start, t.end)
      )
        continue
      if (Math.hypot(t.x - v.x, t.z - v.z) < 2.5) throw new Error(t.id + ' too close to ' + v.id)
    }
  checkClearance(r)
  expect(Math.max(...r.runs.map((l) => l.rate))).toBeLessThanOrEqual(belts[r.minTier - 1] + 1e-5)
}
describe('Routed rows for solid products', () => {
  it('connects all solid default products at one per minute to their actual machine ports', () => {
    let count = 0
    for (const product of products) {
      if (items[product].resource) continue
      const p = { ...INITIAL, product, rate: 1 }
      const g = guide(p, cfg)
      if (
        g.combined.steps.some((t) =>
          Object.keys({ ...t.inputs, ...t.outputs }).some((k) => items[k].fluid),
        )
      )
        continue
      const r = materialRows(p, g)
      expect(r, nameOf(product)).toBeDefined()
      audit(g, r!)
      count++
    }
    expect(count).toBeGreaterThan(60)
  }, 25000)
  for (const [product, rate, style, smoke] of [
    ['Desc_IronPlate_C', 60, 'micro', 'vents'],
    ['Desc_IronScrew_C', 80, 'micro', 'vents'],
    ['Desc_Rotor_C', 5, 'micro', 'vents'],
    ['Desc_Motor_C', 5, 'micro', 'vents'],
    ['Desc_CrystalOscillator_C', 5, 'mega', 'vents'],
    ['Desc_SteelPipe_C', 15, 'micro', 'all'],
    ['Desc_Wire_C', 65, 'mega', 'all'],
  ] as const)
    it(nameOf(product) + ' · ' + rate + ' · ' + style + ' · ' + smoke, () => {
      const p = {
        ...INITIAL,
        product,
        rate,
        guide: { ...cfg, style, smoke },
        route: { ...ROUTING, smoke },
      }
      const g = guide(p)
      const { mode, route } = guideDrawing(p, g)
      expect(mode).toEqual('rows')
      audit(g, route)
      const r = plannerRoute(p, plan(p)).route!
      expect(r.runs).toEqual(route.runs)
      expect(r.lifts).toEqual(route.lifts)
      for (const d of r.decks) {
        const sheet = floorSheet(r, d.floor),
          layout = routeLayout(r, p.belt, d.floor)
        expect(sheet.lines).toHaveLength(layout.lines.length)
        for (const l of layout.lines)
          for (const [x, , z] of l.points) {
            if (Math.abs(x) > layout.width / 2 || Math.abs(z) > layout.depth / 2)
              throw new Error('Run outside the camera bounds')
          }
      }
    })
  it('fits a single screw chain on three small decks with straight drops', () => {
    const p = { ...INITIAL, product: 'Desc_IronScrew_C', guide: cfg, route: ROUTING }
    const r = plannerRoute(p, plan(p)).route!
    expect(r.tiles).toBeLessThanOrEqual(24)
    expect(r.decks).toHaveLength(3)
    expect(r.lifts).toHaveLength(3)
    expect(r.lifts.every((l) => !l.bridge)).toBe(true)
  })
  it('keeps required crossings when the optional raised feed is turned off', () => {
    const p = { ...INITIAL, rate: 6, belt: 1, route: { ...ROUTING, bridge: false } }
    const r = plannerRoute(p, plan(p)).route!
    expect(r.settings.bridge).toBe(false)
    expect(r.minTier).toBe(2)
    expect(r.runs.filter((l) => l.bridge)).toHaveLength(1)
  })
  it('respects the chosen footprint, grouping and floor limit in the planner and the site view', () => {
    for (const settings of [
      { pad: { width: 4, depth: 4 } },
      { floorLimit: 2 },
      { style: 'mega' as const },
    ]) {
      const p: Project = {
        ...INITIAL,
        product: DEFAULT_ITEM,
        guide: { ...cfg, ...settings },
        route: ROUTING,
      }
      expect(standardRouting(p, plan(p))).toBe(false)
      const { route } = guideDrawing(p, guide(p))
      const drawing = plannerRoute(p, plan(p))
      expect(drawing.route!.decks).toEqual(route.decks)
      expect(drawing.route!.runs).toEqual(route.runs)
      expect(siteTemplate(p).floorCount).toBe(route.decks.length)
      if ('pad' in settings) expect(route.footprint).toBe(32 * 32)
      if ('floorLimit' in settings) expect(route.decks.length).toBeLessThanOrEqual(2)
    }
  })
  it('keeps an impossible fit visible and identifies transfer-only drawings', () => {
    const p: Project = {
      ...INITIAL,
      guide: { ...cfg, pad: { width: 3, depth: 3 }, floorLimit: 2 },
      route: ROUTING,
    }
    expect(plannerRoute(p, plan(p)).error).toMatch(/fit|roof/)
    const fluid = { ...INITIAL, product: 'Desc_Plastic_C', route: ROUTING }
    expect(plannerRoute(fluid, plan(fluid)).general).toBeDefined()
  })
})
