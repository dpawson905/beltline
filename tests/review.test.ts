import { describe, it, expect } from 'vitest'
import { sampleWorld } from '../src/world/sample'
import { diagnose } from '../src/world/data'
import { condition, reviewReader } from '../src/world/checks'
import { ventReport } from '../src/world/exhaust'
describe('One finding at a time', () => {
  it('visits the supplier before recommending a larger belt', () => {
    const w = sampleWorld()
    const findings = diagnose(w)
    const read = reviewReader(w, ventReport(w))
    const first = read(findings[0])
    expect(first.checks.map((c) => c.focusId)).toEqual([
      'sample-044',
      'sample-043',
      'sample-044',
      'sample-044',
    ])
    expect(first.checks[1].action).toContain('30 iron ingot/min')
    expect(first.checks[1].action).toContain('100% or less')
    expect(first.checks[2].action).toContain('Mk.2')
    expect(first.checks[2].action).toContain('200%')
    expect(first.highlight.some((k) => k.startsWith('belt-'))).toBe(true)
    expect(findings.map((f) => read(f).checks.length)).toEqual([4, 4, 2, 3, 3, 3])
  })
  it('stops at shared paths and avoids assigning arbitrary capacity through them', () => {
    const w = sampleWorld()
    const f = diagnose(w)[0]
    w.links.push(['sample-043', 'belt-1'])
    const r = reviewReader(w, ventReport(w))(f)
    expect(r.checks[1].action).toContain('shared demand')
    w.links.push(['belt-1', f.id])
    const t = reviewReader(w, ventReport(w))(f)
    expect(t.checks[1].action).toContain('do not identify one source')
  })
  it('only dismisses the same condition at the same recipe and clock', () => {
    const w = sampleWorld()
    const f = diagnose(w)[0],
      p = w.places.find((k) => k.id === f.id)!
    const id = condition(f, p)
    expect(condition({ ...f }, { ...p })).toBe(id)
    expect(condition(f, { ...p, clock: 88 })).not.toBe(id)
    expect(condition({ ...f, code: 'power' }, p)).not.toBe(id)
    expect(condition({ ...f, reason: 'Different' }, p)).not.toBe(id)
  })
  it('uses different markers for the exhaust and the overhead deck', () => {
    const w = sampleWorld()
    const smelter = w.places.find((p) => p.type.includes('Smelter'))!
    const [x, y, z] = smelter.at
    w.bases.push([x, y, z + 20, 0])
    const vents = ventReport(w)
    const f = diagnose(w, vents).find((f) => f.code === 'roof' && f.id === smelter.id)!
    const c = reviewReader(w, vents)(f)
    expect(c.checks[0].at).toEqual(vents.get(smelter.id)!.blocked!.at)
    expect(c.checks[1].at).toEqual([x, y, z + 20])
    expect(c.checks[2].at).toEqual(smelter.at)
  })
})
