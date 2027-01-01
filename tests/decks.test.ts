import { describe, expect, it } from 'vitest'
import { DEFAULT_ITEM, IRON_ORE, machines, products } from '../src/core/catalog'
import { INITIAL, readProject, type Project } from '../src/core/project'
import { START_GUIDE, readGuide, type GuideSettings } from '../src/core/guideConfig'
import { guide } from '../src/core/guide'
import { guideDrawing } from '../src/core/guideRoute'
import type { Route } from '../src/core/routing'
import { roofRequired } from '../src/core/roof'
import { routeLayout } from '../src/scene/routeLayout'
import { siteTemplate } from '../src/world/site'
import { encodeProposal, decodeProposal } from '../src/core/share'

const up = { ...START_GUIDE, growth: 'up' as const }
const expanded = { ...up, goals: [{ item: DEFAULT_ITEM, rate: 5 }], reserve: { Desc_IronRod_C: 0 } }
function drawing(config: GuideSettings = up, p: Project = INITIAL) {
  const project = readProject({ ...p, guide: config })
  const g = guide(project)
  return { project, g, ...guideDrawing(project, g) }
}
function checkDetailed(r: Route) {
  const actorIDs = [...r.lifts, ...r.fittings, ...r.machines].map((m) => m.id)
  expect(new Set(actorIDs).size).toBe(actorIDs.length)
  const scene = routeLayout(r, 3)
  expect(scene.slabs?.length).toBe(r.tiles)
  for (const l of [...r.fittings, ...r.lifts]) {
    const into = r.runs.filter((t) => t.to === l.id)
    const away = r.runs.filter((t) => t.from === l.id)
    expect(new Set([...into, ...away].map((v) => v.item)).size, l.id).toBe(1)
    expect(into.reduce((s, t) => s + t.rate, 0)).toBeCloseTo(away.reduce((s, t) => s + t.rate, 0))
    for (const v of into) expect(v.points.at(-1)).toEqual([l.x, 'start' in l ? l.start : l.y, l.z])
    for (const v of away) expect(v.points[0]).toEqual([l.x, 'end' in l ? l.end : l.y, l.z])
    if ('kind' in l && l.kind === 'splitter' && r.settings.distribution === 'balanced')
      expect(new Set(away.map((l) => l.rate)).size).toBe(1)
  }
  for (const l of r.lifts.filter((t) => !t.bridge)) {
    for (const d of r.decks)
      expect(l.x < d.x || l.x > d.x + d.width || l.z < d.z || l.z > d.z + d.depth).toBe(true)
    for (const floor of [l.fromFloor, l.toFloor]) {
      const stub = routeLayout(r, 3, floor).lifts!.find((k) => k.id === l.id)!
      expect(Math.sign(stub.end - stub.start)).toBe(Math.sign(l.end - l.start))
    }
  }
  for (const m of r.machines) {
    expect(m.blockId).toBeTruthy()
    const d = r.decks[m.floor - 1],
      size = machines[m.type].size
    if (m.id === 'mine') continue
    expect(m.x - size[1] / 2).toBeGreaterThanOrEqual(d.x)
    expect(m.x + size[1] / 2).toBeLessThanOrEqual(d.x + d.width)
    expect(m.z - size[0] / 2).toBeGreaterThanOrEqual(d.z)
    expect(m.z + size[0] / 2).toBeLessThanOrEqual(d.z + d.depth)
    for (const other of r.machines.filter((o) => o.id !== m.id && m.floor === o.floor)) {
      const b = machines[other.type].size
      expect(
        Math.abs(m.x - other.x) >= (size[1] + b[1]) / 2 ||
          Math.abs(m.z - other.z) >= (size[0] + b[0]) / 2,
      ).toBe(true)
    }
  }
}
describe('machine-level guide drawings', () => {
  it('keeps each of the three 20/min streams intact and reserves a Mk.2 screw line', () => {
    const { mode, route: r, project, g } = drawing()
    expect(mode).toBe('three-way')
    expect(r.machines).toHaveLength(g.active.count)
    expect(r.lifts).toHaveLength(6)
    expect(r.lifts.every((t) => t.rate === 20)).toBe(true)
    expect(r.tiles).toBe(84)
    expect(r.minTier).toBe(2)
    expect(r.runs.filter((t) => t.rate > 60).map((t) => [t.item, t.rate])).toEqual([
      ['Desc_IronScrew_C', 80],
    ])
    expect(routeLayout(r, 1, 2).machines.map((m) => m.machine)).toEqual(
      Array(3).fill('Build_SmelterMk1_C'),
    )
    const site = siteTemplate(project, 0, undefined, true)
    expect([site.nx, site.ny, site.floorCount]).toEqual([6, 7, 2])
    checkDetailed(r)
    const reversed = drawing({ ...up, branches: up.branches.toReversed() })
    expect(reversed.mode).toBe('three-way')
    checkDetailed(reversed.route)
  })
  for (const shared of [false, true])
    for (const distribution of ['balanced', 'manifold'] as const)
      for (const bridge of [false, true]) {
        it(`upgrades the 60 ore split to 5 reinforced plates, shared=${shared}, ${distribution}, bridge=${bridge}`, () => {
          const {
            mode,
            route: r,
            g,
            project,
          } = drawing({ ...expanded, shared, distribution, bridge, floorHeight: 16 })
          expect(mode).toBe('reinforced')
          expect(r.machines).toHaveLength(g.active.count)
          expect(r.machines.filter((m) => m.floor === 3)).toHaveLength(shared ? 2 : 3)
          expect(
            r.machines.filter((m) => m.type.includes('Constructor')).every((b) => b.floor === 2),
          ).toBe(true)
          expect(r.decks.map((d) => d.y)).toEqual([0, 16, 32])
          expect(g.active.floorHeights).toEqual([0, 16, 32])
          expect(r.lifts.filter((l) => l.item === IRON_ORE).map((l) => l.rate)).toEqual(
            shared ? [60] : [45, 15],
          )
          expect(r.lifts).toHaveLength((shared ? 5 : 6) + Number(bridge) * 2)
          expect(r.runs.find((l) => l.to === 'output')?.rate).toBe(5)
          checkDetailed(r)
          expect(decodeProposal(encodeProposal(project, undefined, 'guide')).project.guide).toEqual(
            project.guide,
          )
        })
      }
  it('respects the selected rule, ceiling and layout settings', () => {
    const raised = drawing({ ...up, source: 'plan', smoke: 'all' })
    expect(raised.mode).toBe('reinforced')
    expect(
      raised.route.machines.filter((m) => m.type.includes('Constructor')).every((m) => m.floor === 3),
    ).toBe(true)
    expect(drawing({ ...expanded, smoke: 'all' }).mode).toBe('rows')
    expect(drawing({ ...up, style: 'mega' }).mode).toBe('rows')
    expect(drawing({ ...up, shared: true }).mode).toBe('rows')
    expect(drawing({ ...expanded, floorLimit: 2 }).route.decks).toHaveLength(2)
    expect(() => readGuide({ ...up, floorHeight: -1 })).toThrow()
    expect(() => readGuide({ ...up, distribution: 'random' })).toThrow()
    expect(() => drawing(START_GUIDE)).toThrow(/grow up/)
    expect(() => drawing({ ...up, source: 'plan' }, { ...INITIAL, rate: 600 })).toThrow(/250/)
  })
  it('fits all previewable default recipes on their allocated decks with all vents above the highest slab', () => {
    let produced = 0,
      hasPipe = false
    for (const product of products) {
      const p = { ...INITIAL, product, rate: 4 }
      for (const style of ['micro', 'mega'] as const) {
        const config = { ...up, source: 'plan' as const, style }
        const g = guide(p, config)
        let r: Route
        try {
          r = guideDrawing(p, g).route
        } catch (error) {
          expect((error as Error).message).toMatch(/No production|250 machines|80 vertical|4,200 tiles/)
          continue
        }
        produced++
        expect(r.decks.length, product).toBe(g.active.floors)
        const count = g.active.blocks.reduce(
          (n, b) => n + (b.region === 'source' ? 0 : b.repeat * b.count),
          0,
        )
        expect(r.machines.filter((m) => m.id !== 'mine').length, product).toBe(count)
        const blocks = new Map(g.active.blocks.map((b) => [b.id, b]))
        for (const m of r.machines) {
          expect(blocks.get(m.blockId!)?.floor, product).toBe(m.floor)
          if (roofRequired(m.type)) expect(m.floor).toBe(r.decks.length)
          if (m.id === 'mine') continue
          const [w, d, h] = machines[m.type].size
          const deck = r.decks[m.floor - 1]
          const [x, z] = m.yaw === 90 ? [w, d] : [d, w]
          expect(m.x - x / 2 >= deck.x && m.x + x / 2 <= deck.x + deck.width, product).toBe(true)
          expect(m.z - z / 2 >= deck.z && m.z + z / 2 <= deck.z + deck.depth, product).toBe(true)
          if (m.floor < r.decks.length) expect(m.y + h, product).toBeLessThanOrEqual(r.decks[m.floor].y)
        }
        for (const t of r.runs.filter((l) => l.pipe)) {
          hasPipe = true
          expect(routeLayout(r, 3, t.toFloor).lines.some((l) => l.pipe && l.item === t.item)).toBe(true)
        }
      }
    }
    expect(produced).toBeGreaterThan(150)
    expect(hasPipe).toBe(true)
  }, 30000)
})
