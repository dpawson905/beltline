import { describe, it, expect } from 'vitest'
import { checkClearance } from './clearance'
import { guide, transferLabel } from '../src/core/guide'
import { stepDrawing, portLabels } from '../src/core/instructions'
import { guideSteps } from '../src/core/progress'
import { guideDrawing } from '../src/core/guideRoute'
import { START_GUIDE, type GuideSettings } from '../src/core/guideConfig'
import { examplePlan, handPlans } from '../src/core/examples'
import { INITIAL, type Project } from '../src/core/project'
import { plan } from '../src/core/plan'
import { plannerRoute } from '../src/core/plannerRoute'
import { junctions } from '../src/core/connections'
import { IRON_ORE, machines } from '../src/core/catalog'
import { roofRequired } from '../src/core/roof'
import { sheetClocks } from '../src/core/sheet'
import { decodeProposal, encodeProposal } from '../src/core/share'
import { siteTemplate } from '../src/world/site'
import { routeLayout } from '../src/scene/routeLayout'

function check(p: Project, cfg: GuideSettings) {
  const g = guide(p, cfg),
    a = g.active
  const { route: r, mode } = guideDrawing(p, g)
  expect(mode).not.toBe('transfers')
  expect(a.fit?.connected?.route).toBe(r)
  expect(r.tiles).toBe(a.tiles)
  expect(r.decks.length).toBeLessThanOrEqual(cfg.floorLimit)
  expect(routeLayout(r, p.belt).slabs).toHaveLength(a.tiles)
  expect(Object.keys(sheetClocks(r, g))).toHaveLength(r.machines.length)
  expect(junctions(r).filter((n) => n.issues.length)).toEqual([])
  checkClearance(r)
  const { width, depth, holes } = a.fit!
  expect(r.lifts.filter((l) => !l.bridge).length).toBe(a.fit!.shafts.length)
  for (const l of r.runs)
    for (const [x, , z] of l.points) {
      if (x < 0 || x > width || z < 0 || z > depth) throw new Error('A belt left the selected footprint')
    }
  for (const d of r.decks) {
    const level = d.floor
    const tiles = new Set<string>()
    for (let x = 4; x < width; x += 8)
      for (let z = 4; z < depth; z += 8)
        if (!holes[level - 1].some((t) => t.x === x && t.z === z)) tiles.add(x + ',' + z)
    const reached = new Set([tiles.values().next().value!])
    for (const s of reached) {
      const [x, z] = s.split(',').map(Number)
      for (const t of [
        [x - 8, z],
        [x + 8, z],
        [x, z - 8],
        [x, z + 8],
      ])
        if (tiles.has(t.join(','))) reached.add(t.join(','))
    }
    expect(reached).toEqual(tiles)
    for (const m of r.machines.filter((b) => b.floor === level)) {
      const block = a.blocks.find((b) => b.id === m.blockId)!
      expect(block.floor).toBe(level)
      const step = block.steps.find((t) => t.item === m.item)!
      expect(m.y).toBe(d.y)
      if (roofRequired(m.type, cfg.smoke)) expect(level).toBe(r.decks.length)
      const [w, h] = machines[m.type].size
      const [dx, dz] = m.yaw % 180 ? [w / 2, h / 2] : [h / 2, w / 2]
      expect(m.x >= dx && m.x <= width - dx && m.z >= dz && m.z <= depth - dz).toBe(true)
      expect(
        holes[level - 1].some((t) => Math.abs(m.x - t.x) < dx + 4 && Math.abs(m.z - t.z) < dz + 4),
      ).toBe(false)
      const out = r.runs.filter((l) => l.from === m.id)
      expect(out).toHaveLength(1)
      expect(out[0].rate).toBeCloseTo(step.rate / step.count)
      const feed = r.runs.filter((l) => l.to === m.id)
      expect(feed.map((l) => l.item).sort()).toEqual(Object.keys(step.inputs).sort())
      for (const l of feed) expect(l.rate).toBeCloseTo(step.inputs[l.item] / step.count)
    }
    for (const l of r.lifts)
      if (level > Math.min(l.fromFloor, l.toFloor) && level <= Math.max(l.fromFloor, l.toFloor)) {
        expect(holes[level - 1].some((t) => Math.abs(l.x - t.x) <= 4 && Math.abs(l.z - t.z) <= 4)).toBe(
          true,
        )
      }
  }
  return r
}

describe('Inside the footprint', () => {
  for (const kit of ['split', 'upgrade', 'compact', 'plates4']) {
    it(kit + ' · checks every planned shaft, foundation, socket, and transfer at two spacings', () => {
      const p = examplePlan(kit)
      for (const width of [4, 5])
        for (const depth of [4, 5])
          for (const distribution of ['balanced', 'manifold'] as const)
            for (const bridge of [false, true]) {
              const c: GuideSettings = {
                ...p.guide!,
                pad: { width, depth },
                distribution,
                bridge,
                floorHeight: width === 4 ? 12 : 16,
              }
              const r = check(p, c)
              if (kit === 'split') {
                expect(r.decks).toHaveLength(depth === 4 ? 4 : 3)
                expect(r.lifts.filter((l) => l.item === IRON_ORE)).toHaveLength(1)
              } else {
                expect(r.runs.some((l) => l.bridge)).toBe(bridge)
                expect(r.settings.distribution).toBe(distribution)
                expect(r.decks).toHaveLength(3)
              }
            }
    })
  }
  it('keeps all machines and sockets connected as a line expands vertically to 10/min', () => {
    for (const rate of [5.01, 6, 6.66, 6.67, 7.5, 7.51, 8, 10]) {
      const p = { ...examplePlan('plates4'), rate }
      for (const distribution of ['balanced', 'manifold'] as const)
        for (const bridge of [true, false]) {
          const r = check(p, { ...p.guide!, floorLimit: 5, distribution, bridge })
          expect(r.decks).toHaveLength(5)
          expect(r.machines).toHaveLength(plan(p).count - Math.ceil(rate / 5))
          expect(r.lifts.filter((l) => l.bridge)).toHaveLength(bridge ? 4 : 0)
          expect(r.runs.find((l) => l.to === 'output')!.rate).toBeCloseTo(rate)
        }
    }
  })
  it('offers an extra deck, then explains the bypass from L2 through F4 to L4', () => {
    const p = { ...examplePlan('plates4'), rate: 6 }
    const limited = guide(p, { ...p.guide!, floorLimit: 4 })
    expect(limited.active.remedy).toEqual({ floorLimit: 5 })
    expect(limited.active.floors).toBeLessThanOrEqual(4)
    const g = guide(p),
      r = guideDrawing(p, g).route
    expect(g.active.flows.map(transferLabel)).toContain('Shared L2 → L4 ↓ 24 m')
    expect(g.active.flows.map(transferLabel)).toContain('L5 + L6 ↓ 24 m')
    const ids = guideSteps(g).flatMap(
      ({ block, step }) => stepDrawing(r, g, block, step)?.parts.map((v) => v.id) ?? [],
    )
    expect(ids.sort()).toEqual([...r.machines, ...r.lifts, ...r.fittings].map((v) => v.id).sort())
  })
  it('routes a smaller line without leaving sockets for removed machines', () => {
    for (const rate of [0.5, 1, 2.5, 2.51, 3, 3.333, 3.334, 4, 5]) {
      const p = { ...examplePlan('plates4'), rate }
      for (const distribution of ['balanced', 'manifold'] as const)
        for (const bridge of [true, false]) {
          const r = check(p, { ...p.guide!, distribution, bridge })
          expect(r.machines).toHaveLength(plan(p).count - 1)
          expect(r.runs.some((l) => l.bridge)).toBe(bridge)
        }
    }
  })
  it('assigns every junction, machine, lift and bridge to one guide task across all hand plans', () => {
    for (const { id: key } of handPlans) {
      const p = examplePlan(key),
        g = guide(p)
      const r = guideDrawing(p, g).route
      const placements = guideSteps(g).flatMap(
        ({ block, step }) => stepDrawing(r, g, block, step)?.parts ?? [],
      )
      expect(placements.map((m) => m.id).sort()).toEqual(
        [...r.machines, ...r.fittings, ...r.lifts].map((v) => v.id).sort(),
      )
      if (key === 'split4') {
        const first = g.active.blocks.find((b) => b.floor === 4)!
        const { sheet, parts } = stepDrawing(r, g, first, first.steps[0])!
        expect(parts.map((v) => v.key)).toEqual(['01', 'S1'])
        expect(portLabels(sheet, parts[1]).map((v) => [v.neighbor, v.incoming, v.rate])).toEqual([
          ['L1', true, 60],
          ['01', false, 20],
          ['02', false, 20],
          ['03', false, 20],
        ])
      }
    }
  })
  it('marks the combined ore lift and both parallel rod lifts in the step guide', () => {
    const p = examplePlan('split4'),
      g = guide(p)
    expect(g.active.tiles).toBe(53)
    expect(g.active.flows.filter((l) => l.item === IRON_ORE).map(transferLabel)).toEqual(
      Array(3).fill('Shared L1 ↑ 36 m'),
    )
    expect(g.active.flows.map(transferLabel)).toContain('L6 + L7 ↓ 12 m')
    const c = { ...p.guide!, localBelts: false }
    expect(guideDrawing(p, guide(p, c))).toMatchObject({ mode: 'transfers', route: { tiles: 40 } })
  })
  it('carries the actual pad from Planner to a share link and map even after a guide switch', () => {
    const p = examplePlan('plates4')
    const q = { ...p, otherGuide: p.guide, guide: { ...START_GUIDE } }
    const restored = decodeProposal(encodeProposal(q)).project
    const r = plannerRoute(restored, plan(restored)).route!
    expect(r.tiles).toBe(42)
    expect(r.decks).toEqual(guideDrawing(p, guide(p)).route.decks)
    expect(siteTemplate(restored)).toMatchObject({ nx: 4, ny: 4, floorCount: 3 })
  })
  it('can rotate a standard manifold and its junctions into a narrow site', () => {
    const p = { ...INITIAL, product: 'Desc_IronPlate_C', rate: 60 }
    for (const pad of [
      { width: 4, depth: 5 },
      { width: 5, depth: 4 },
    ]) {
      const r = check(p, { ...START_GUIDE, pad, growth: 'up', source: 'plan' })
      expect(r.machines.every((m) => m.yaw % 180 === (pad.depth === 4 ? 90 : 0))).toBe(true)
    }
  })
})
