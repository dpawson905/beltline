import { describe, it, expect } from 'vitest'
import { DEFAULT_ITEM, machines, type Amounts } from '../src/core/catalog'
import { INITIAL, readProject, type Project } from '../src/core/project'
import { readGuide, START_GUIDE, type GuideSettings } from '../src/core/guideConfig'
import { guide } from '../src/core/guide'
import { guideDrawing } from '../src/core/guideRoute'
import { floorSheet, sheetCSV, sheetClocks } from '../src/core/sheet'
import { roofRequired } from '../src/core/roof'
import { routeLayout } from '../src/scene/routeLayout'
import { siteTemplate } from '../src/world/site'
import { encodeProposal, decodeProposal } from '../src/core/share'

const base: GuideSettings = {
  ...START_GUIDE,
  growth: 'up',
  localBelts: false,
  pad: { width: 4, depth: 4 },
}
function amounts(a: Amounts, b: Amounts) {
  for (const k in { ...a, ...b }) expect(a[k] ?? 0, k).toBeCloseTo(b[k] ?? 0, 5)
}
function check(project: Project, cfg: GuideSettings) {
  const p = { ...project, guide: cfg }
  const g = guide(p)
  const a = g.active,
    b = guide(project, { ...cfg, pad: undefined }).active
  expect(a.fitProblem).toBeUndefined()
  const { width, depth, holes, shafts } = a.fit!
  expect(a.count).toEqual(b.count)
  expect(a.power).toBeCloseTo(b.power, 4)
  for (const prop of ['required', 'outputs', 'counts', 'materials'] as const) amounts(a[prop], b[prop])
  expect(a.issues).toEqual(b.issues)
  const { mode, route: r } = guideDrawing(p, g)
  expect(mode).toBe('transfers')
  expect(r.tiles).toBe(((width * depth) / 64) * a.floors - holes.flat().length)
  expect(a.tiles).toBe(r.tiles)
  expect(a.area).toBe(width * depth)
  expect(routeLayout(r, p.belt).slabs).toHaveLength(r.tiles)
  expect(siteTemplate(p, 0, undefined, true)).toMatchObject({
    nx: width / 8,
    ny: depth / 8,
    floorCount: a.floors,
  })
  expect(shafts.length).toBe(r.lifts.length + r.runs.filter((t) => t.pipe).length)
  expect(a.floors).toBeLessThanOrEqual(cfg.floorLimit)
  expect(new Set(r.machines.map((m) => m.id)).size).toEqual(r.machines.length)
  const clocks = sheetClocks(r, g)
  expect(Object.keys(clocks)).toHaveLength(r.machines.length)
  for (const b of a.blocks) {
    if (b.region === 'source') continue
    const batch = r.machines.filter((m) => m.blockId === b.id)
    expect(batch).toHaveLength(b.count * b.repeat)
    expect(batch.every((m) => m.floor === b.floor)).toBe(true)
    if (cfg.style === 'micro') expect(b.count).toBeLessThanOrEqual(cfg.maxMachines)
  }
  for (const d of r.decks) {
    const occupied = r.machines
      .filter((m) => m.floor === d.floor)
      .map((m) => {
        const [w, l, h] = machines[m.type].size
        if (roofRequired(m.type, cfg.smoke)) expect(d.floor).toBe(a.floors)
        if (d.floor < a.floors) expect(m.y + h + 1).toBeLessThanOrEqual(r.decks[d.floor].y + 1e-6)
        const dx = w + Math.max(1, cfg.gap),
          dz = l + Math.max(5, cfg.gap)
        return { ...m, w: m.yaw ? dx : dz, d: m.yaw ? dz : dx }
      })
    for (const [i, m] of occupied.entries()) {
      expect(m.x - m.w / 2).toBeGreaterThanOrEqual(-1e-6)
      expect(m.z - m.d / 2).toBeGreaterThanOrEqual(-1e-6)
      expect(m.x + m.w / 2).toBeLessThanOrEqual(width + 1e-6)
      expect(m.z + m.d / 2).toBeLessThanOrEqual(depth + 1e-6)
      for (const other of occupied.slice(i + 1)) {
        expect(
          Math.abs(other.x - m.x) + 1e-6 >= (m.w + other.w) / 2 ||
            Math.abs(other.z - m.z) + 1e-6 >= (m.d + other.d) / 2,
        ).toBe(true)
      }
      for (const { x, z } of shafts)
        expect(Math.abs(x - m.x) >= m.w / 2 + 2 || Math.abs(z - m.z) >= m.d / 2 + 2).toBe(true)
    }
  }
  for (const line of r.runs)
    for (const [x, , z] of line.points) expect(x > 0 && z > 0 && x < width && z < depth).toBe(true)
  for (const l of r.lifts)
    for (let i = Math.min(l.fromFloor, l.toFloor); i < Math.max(l.fromFloor, l.toFloor); i++)
      expect(holes[i].some((h) => Math.abs(l.x - h.x) < 4 && Math.abs(l.z - h.z) < 4)).toBe(true)
  return r
}
describe('Fit vertical production to available foundations', () => {
  it('splits the 60 ore starter over three floors and keeps all exhaust open', () => {
    const r = check(INITIAL, base)
    expect(r.decks).toHaveLength(3)
    expect(r.tiles).toEqual(40)
    expect(r.lifts).toHaveLength(8)
    expect(r.machines.filter((m) => m.floor === 3).map((m) => m.type)).toEqual(
      Array(3).fill('Build_SmelterMk1_C'),
    )
    const mid = floorSheet(r, 2)
    expect(mid.parts.filter((p) => p.through)).toHaveLength(6)
    expect(routeLayout(r, 3, 2).lifts?.filter((l) => l.clipStart && l.clipEnd)).toHaveLength(6)
    expect(sheetCSV(r, {})).toContain('No foundation')
    const wide = check(INITIAL, { ...base, pad: { width: 5, depth: 5 } })
    expect(wide.tiles).toBe(47)
    expect(wide.lifts).toHaveLength(6)
  })
  it('offers only a placement it can actually produce', () => {
    for (const cfg of [
      { ...base, pad: { width: 3, depth: 3 } },
      { ...base, floorLimit: 2 },
    ]) {
      const g = guide(INITIAL, cfg)
      expect(g.active.fitProblem).toMatch(/open roof|floors/)
      expect(() => guideDrawing(INITIAL, g)).toThrow(g.active.fitProblem)
      expect(g.active.remedy).toBeDefined()
      check(INITIAL, { ...cfg, ...g.active.remedy })
    }
  })
  it('round-trips through storage and sharing, leaving horizontal builds unchanged', () => {
    const p = readProject({ ...INITIAL, guide: base })
    expect(decodeProposal(encodeProposal(p, undefined, 'guide')).project.guide?.pad).toEqual(base.pad)
    expect(guide(p, { ...base, growth: 'out' }).active.fit).toBeUndefined()
    for (const pad of [
      null,
      { width: 1, depth: 3 },
      { width: 4, depth: 65 },
      { width: 4.4, depth: 4 },
    ]) {
      expect(() => readGuide({ ...base, pad })).toThrow('Invalid factory guide')
    }
  })
  for (const style of ['micro', 'mega'] as const)
    it('keeps ' + style + ' transfers at the original clock on split floors, including pipes', () => {
      for (const [product, rate, width, depth] of [
        [DEFAULT_ITEM, 5, 4, 3],
        [DEFAULT_ITEM, 20, 5, 6],
        ['Desc_Motor_C', 5, 6, 9],
        ['Desc_AluminumIngot_C', 1, 8, 9],
      ] as const) {
        const r = check(
          { ...INITIAL, product, rate },
          {
            ...base,
            source: 'plan',
            style,
            pad: { width, depth },
            maxMachines: 2,
            floorHeight: 16,
            floorLimit: 8,
          },
        )
        if (product === 'Desc_AluminumIngot_C') expect(r.runs.some((l) => l.pipe)).toBe(true)
      }
    })
  it('can optionally place even brief puffs outdoors and bounds excessive previews', () => {
    const r = check(INITIAL, { ...base, smoke: 'all', source: 'plan', pad: { width: 6, depth: 7 } })
    expect(
      r.machines
        .filter((m) => m.type === 'Build_ConstructorMk1_C')
        .every((m) => m.floor === r.decks.length),
    ).toBe(true)
    expect(guide({ ...INITIAL, rate: 500 }, { ...base, source: 'plan' }).active.fitProblem).toMatch(
      /250 production/,
    )
  })
})
