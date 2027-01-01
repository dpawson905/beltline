import { it, describe, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { unzipSync, strFromU8 } from 'fflate'
import { FloorDiagram } from '../src/components/FloorDiagram'
import { handPlans, examplePlan } from '../src/core/examples'
import { guideDrawing } from '../src/core/guideRoute'
import { guide } from '../src/core/guide'
import { INITIAL } from '../src/core/project'
import { floorSheet, sheetCSV, sheetClocks } from '../src/core/sheet'
import { decodeProposal, encodeProposal } from '../src/core/share'
import { guideCSV, guideSteps } from '../src/core/progress'
import { makeKit } from '../scripts/examples'

describe('iron works', () => {
  for (const e of handPlans)
    it('keeps numbered floor plans consistent with ' + e.id, () => {
      const p = examplePlan(e.id)
      const g = guide(p)
      const { route: r, mode } = guideDrawing(p, g)
      expect(mode).not.toBe('transfers')
      expect(g.shortage).toBe(0)
      expect(g.active.issues).toHaveLength(0)
      expect(r.decks).toHaveLength(e.floors)
      expect(r.tiles).toBe(e.id === 'split4' ? 53 : e.id.endsWith('4') ? 42 : 84)
      const clocks = sheetClocks(r, g)
      expect(Object.keys(clocks)).toHaveLength(r.machines.length)
      const sheets = r.decks.map((d) => floorSheet(r, d.floor, clocks))
      for (const s of sheets) {
        expect(new Set(s.parts.map((t) => t.key)).size).toBe(s.parts.length)
        for (const t of s.parts) {
          expect(t.x).toBeGreaterThan(s.left)
          expect(t.x).toBeLessThan(s.left + s.width)
          expect(t.z).toBeGreaterThan(s.top)
          expect(t.z).toBeLessThan(s.top + s.depth)
        }
        const svg = renderToStaticMarkup(createElement(FloorDiagram, { sheet: s }))
        expect(svg).not.toMatch(/NaN|undefined|Infinity/)
        expect(svg).toContain(s.title)
      }
      for (const l of r.lifts) {
        const parts = sheets.flatMap((s) => s.parts.filter((p) => p.id === l.id))
        expect(parts.filter((p) => !p.through)).toHaveLength(l.bridge ? 1 : 2)
        expect(parts.length).toBe(1 + Math.abs(l.fromFloor - l.toFloor))
        expect(new Set(parts.map((part) => part.key)).size).toBe(1)
      }
      expect(sheetCSV(r, clocks)).toContain('L1')
      expect(guideCSV(g)).toContain('Connect outputs')
    })
  it('uses the right guide and includes completed tasks only on request', () => {
    expect(decodeProposal(encodeProposal(INITIAL, undefined, 'guide')).project.guide?.source).toBe(
      'split',
    )
    const p = examplePlan('upgrade')
    p.guide!.done = guideSteps(guide(p))
      .slice(0, 2)
      .map((t) => t.id)
    const copy = (include: boolean) =>
      decodeProposal(encodeProposal(p, undefined, 'guide', include)).project
    expect(copy(false).guide!.done).toHaveLength(0)
    expect(guideSteps(guide(copy(true))).filter((t) => t.complete)).toHaveLength(2)
  })
  it('ships unique pairs, plans and portable drawings without saves or game art', async () => {
    const files = unzipSync((await makeKit()).archive)
    const names = Object.keys(files)
    expect(names.filter((n) => n.endsWith('.sbp'))).toHaveLength(22)
    expect(names.filter((n) => n.endsWith('.sbpcfg'))).toHaveLength(22)
    expect(names.filter((n) => n.endsWith('.svg'))).toHaveLength(30)
    expect(names.filter((n) => n.endsWith('.beltline.json'))).toHaveLength(6)
    expect(names.filter((n) => n.includes('4 × 4') && n.endsWith('.sbp'))).toEqual([])
    expect(strFromU8(files['Start here.html'])).toContain('4 × 4 by hand')
    expect(names.filter((n) => /\.(sav|png|bin|webp)$/i.test(n))).toHaveLength(0)
    expect(strFromU8(files['Start here.html'])).toContain('Keep three smelters')
  })
})
