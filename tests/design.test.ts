import { it, describe, expect } from 'vitest'
import { INITIAL, readProject } from '../src/core/project'
import { plan } from '../src/core/plan'
import { encodeProposal, decodeProposal } from '../src/core/share'
import { DEFAULT_ITEM, IRON_ORE, machines } from '../src/core/catalog'
import { optimize } from '../src/core/optimize'
import { designBlueprint, DEFAULT_DESIGN } from '../src/core/blueprint'
import { START_GUIDE } from '../src/core/guideConfig'
import { constructionSteps, ironRoute, ROUTING } from '../src/core/routing'
import { csv, planCSV } from '../src/core/export'

describe('blueprint, search and interchange', () => {
  for (const tier of [1, 2, 3])
    it('packs non-overlapping envelopes with an aisle inside designer ' + tier, () => {
      const p = plan({ ...INITIAL, rate: 12 })
      const options = { tier, gap: 1.5 }
      const a = designBlueprint(p, options)
      expect(a.size).toBe(24 + tier * 8)
      expect(a.trialCount).toBe(20)
      expect(a.placed + a.excluded.reduce((n, b) => n + b.count, 0)).toBe(p.count)
      expect(a.excluded.map((e) => e.machine)).toEqual(['Build_MinerMk1_C'])
      const net: Record<string, number> = {}
      for (const m of a.modules) {
        for (const [id, n] of Object.entries(m.inputs)) net[id] = (net[id] ?? 0) - n
        for (const [id, n] of Object.entries(m.outputs)) net[id] = (net[id] ?? 0) + n
        expect(m.height).toBeLessThanOrEqual(a.size)
        for (const t of m.placements) {
          const [u, v] = machines[t.machine].center
          expect(t.origin[0] + (t.yaw ? -v : u)).toBeCloseTo(t.x)
          expect(t.origin[1] + (t.yaw ? u : v)).toBeCloseTo(t.y)
          expect(t.x - t.width / 2 - a.gap / 2).toBeGreaterThanOrEqual(-0.00001)
          expect(t.y - t.depth / 2 - a.gap / 2).toBeGreaterThanOrEqual(-0.00001)
          expect(t.x + t.width / 2 + a.gap / 2).toBeLessThanOrEqual(a.size + 0.00001)
          expect(t.y + t.depth / 2 + a.gap / 2).toBeLessThanOrEqual(a.size + 0.00001)
          for (const u of m.placements)
            if (u !== t) {
              const gap = Math.max(
                Math.abs(u.x - t.x) - (u.width + t.width) / 2,
                Math.abs(u.y - t.y) - (u.depth + t.depth) / 2,
              )
              expect(gap).toBeGreaterThanOrEqual(a.gap - 0.00001)
            }
        }
      }
      expect(net[IRON_ORE]).toBeCloseTo(-144, 3)
      expect(net[DEFAULT_ITEM]).toBeCloseTo(12, 3)
      expect(designBlueprint(p, options)).toEqual(a)
    })
  it('refuses oversized layouts and invalid gaps', () => {
    expect(() => designBlueprint(plan({ ...INITIAL, rate: 1000 }))).toThrow(/512/)
    expect(() => designBlueprint(plan(INITIAL), { tier: 3, gap: -1 })).toThrow(/aisle/)
  })
  it('combines alternate recipes while respecting locked selections and budgets', () => {
    const alternates = ['Recipe_Alternate_Wire_1_C', 'Recipe_Alternate_ReinforcedIronPlate_2_C']
    const search = { objective: 'machines' as const, alternates }
    const r = optimize(INITIAL, search)
    expect(r.baseline.plan.count).toBe(9)
    expect(r.best.plan.count).toBe(7)
    expect(Object.values(r.best.project.overrides).sort()).toEqual(alternates.sort())
    expect(r.best.plan.required[IRON_ORE]).toBeCloseTo(43.52, 1)
    expect(r.best.plan.issues).toEqual([])
    expect(
      optimize({ ...INITIAL, overrides: { [DEFAULT_ITEM]: 'Recipe_IronPlateReinforced_C' } }, search)
        .best.plan.count,
    ).toBe(9)
    expect(optimize(INITIAL, { ...search, trials: 1 }).limited).toBe(true)
    expect(() =>
      optimize(INITIAL, { ...search, objective: 'resource', resource: 'Desc_Water_C' }),
    ).toThrow()
  })
  it('keeps private notes, build progress and inactive guides out of plan URLs', () => {
    const p = {
      ...INITIAL,
      route: ROUTING,
      checked: ['check'],
      notes: 'private',
      name: 'Iron 🐾',
      guide: { ...START_GUIDE, done: ['micro-plate'] },
      otherGuide: { ...START_GUIDE, source: 'plan' as const },
    }
    const q = decodeProposal('http://127.0.0.1:5173/#plan=' + encodeProposal(p, undefined, 'guide'))
    expect(q.view).toBe('guide')
    expect(q.project).toEqual({
      ...p,
      checked: [],
      notes: '',
      guide: { ...START_GUIDE },
      otherGuide: undefined,
    })
    expect(decodeProposal(encodeProposal(p, DEFAULT_DESIGN)).design).toEqual(DEFAULT_DESIGN)
    expect(() => decodeProposal('???')).toThrow()
    expect(() => decodeProposal(encodeProposal(p, { tier: 12, gap: 5 }))).toThrow()
    expect(() => readProject({ ...p, route: { ...ROUTING, smoke: 'never' } })).toThrow()
    expect(readProject({ ...p, route: { ...ROUTING, smoke: undefined } }).route?.smoke).toBe('vents')
  })
  it('exports deck and lift instructions alongside construction quantities', () => {
    const r = ironRoute(plan(INITIAL)),
      steps = constructionSteps(r)
    expect(steps.decks[2].title).toContain('Roof')
    expect(steps.links).toHaveLength(7)
    const text = planCSV(plan(INITIAL), { ...INITIAL, route: ROUTING, checked: [steps.decks[0].id] })
    expect(text).toContain('F1 → F3')
    expect(text).toContain('F3 → F2')
    expect(text).toContain('"Yes"')
    expect(csv([['=formula', -4, 'x"y']])).toBe('"\'=formula","-4","x""y"')
  })
})
