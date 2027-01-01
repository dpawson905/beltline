import { describe, expect, it } from 'vitest'
import { machines } from '../src/core/catalog'
import { plan } from '../src/core/plan'
import { INITIAL, readProject } from '../src/core/project'
import { ironRoute, ROUTING, supportsIronRoute, type Route, type RoutePoint } from '../src/core/routing'
import { routeLayout } from '../src/scene/routeLayout'

function crossings(r: Route) {
  const segments = r.runs.flatMap((l) =>
    l.points.slice(1).map((b, i) => ({ run: l, a: l.points[i], b })),
  )
  const result: { point: RoutePoint; otherHeight: number }[] = []
  const inside = (x: number, a: number, b: number) => x > Math.min(a, b) && x < Math.max(a, b)
  for (const { run: f, a, b } of segments.filter((s) => s.a[2] === s.b[2]))
    for (const { run: g, a: v, b: w } of segments.filter((s) => s.a[0] === s.b[0])) {
      const x = v[0],
        z = a[2]
      if (f.floor === g.floor && inside(x, a[0], b[0]) && inside(z, v[2], w[2]))
        result.push({ point: [x, a[1], z], otherHeight: v[1] })
    }
  return result
}
describe('open floors and conveyor routing', () => {
  for (const smoke of ['vents', 'all'] as const)
    for (const stack of [true, false])
      for (const bridge of [true, false])
        for (const distribution of ['balanced', 'manifold'] as const) {
          it(`routes ${stack ? 'up' : 'out'}, ${distribution}, bridge=${bridge}, smoke=${smoke}`, () => {
            const p = plan(INITIAL)
            const r = ironRoute(p, { ...ROUTING, stack, bridge, distribution, smoke })
            expect(r.tiles).toBe(stack ? (smoke === 'all' ? 126 : 84) : 80)
            if (stack) {
              const roof = r.machines.filter((m) => m.floor === 3)
              expect(roof.filter((m) => m.type.includes('Smelter'))).toHaveLength(2)
              expect(roof.filter((m) => m.type.includes('Constructor'))).toHaveLength(
                smoke === 'all' ? 5 : 0,
              )
              expect(r.machines.find((m) => m.id === 'mine')?.floor).toBe(1)
              expect(r.machines.find((m) => m.id === 'assemble')?.floor).toBe(1)
              expect(r.lifts.find((l) => l.id === 'ore-up')).toMatchObject({
                fromFloor: 1,
                toFloor: 3,
                start: 1,
                end: 25,
                rate: 60,
              })
              for (const l of r.lifts.filter((l) => !l.bridge)) {
                const low = Math.min(l.fromFloor, l.toFloor),
                  high = Math.max(l.fromFloor, l.toFloor)
                for (const other of r.lifts.filter(
                  (k) =>
                    k !== l &&
                    Math.min(k.fromFloor, k.toFloor) <= high &&
                    Math.max(k.fromFloor, k.toFloor) >= low,
                )) {
                  expect(Math.hypot(l.x - other.x, l.z - other.z)).toBeGreaterThanOrEqual(3)
                }
                for (const n of [l.fromFloor, l.toFloor]) {
                  const v = routeLayout(r, 3, n).lifts!.find((e) => e.id === l.id)!
                  expect(Math.sign(v.end - v.start)).toBe(Math.sign(l.end - l.start))
                }
              }
            }
            expect(r.lifts).toHaveLength((stack ? (smoke === 'all' ? 6 : 5) : 0) + (bridge ? 2 : 0))
            expect(r.minTier).toBe(1)
            const all = routeLayout(r, 3)
            expect(all.slabs).toHaveLength(r.tiles)
            expect(all.machines).toHaveLength(9)
            const crossing = crossings(r)
            expect(crossing).toHaveLength(bridge ? 1 : 0)
            if (bridge) expect(Math.abs(crossing[0].point[1] - crossing[0].otherHeight)).toBe(4)
            for (const d of r.decks) {
              const m = routeLayout(r, 2, d.floor)
              expect(m.slabs?.length).toBe((d.width * d.depth) / 64)
              expect(m.machines.every((b) => b.y === 0)).toBe(true)
              for (const l of r.lifts.filter((l) => !l.bridge))
                expect(l.x < d.x || l.x > d.x + d.width).toBe(true)
            }
            for (const { id, item, x, z, type, floor } of r.machines) {
              const step = p.steps.find((s) => s.item === item)!
              const size = machines[type].size
              if (id !== 'mine') {
                const deck = r.decks[floor - 1]
                expect(x - size[1] / 2).toBeGreaterThanOrEqual(deck.x)
                expect(x + size[1] / 2).toBeLessThanOrEqual(deck.x + deck.width)
                expect(z - size[0] / 2).toBeGreaterThanOrEqual(deck.z)
                expect(z + size[0] / 2).toBeLessThanOrEqual(deck.z + deck.depth)
              }
              for (const other of r.machines.filter((o) => o.floor === floor && o.id !== id)) {
                const b = machines[other.type].size
                expect(
                  Math.abs(x - other.x) >= (size[1] + b[1]) / 2 ||
                    Math.abs(z - other.z) >= (size[0] + b[0]) / 2,
                ).toBe(true)
              }
              const to = r.runs.filter((l) => l.to === id),
                from = r.runs.filter((l) => l.from === id)
              expect(to).toHaveLength(Object.keys(step.inputs).length)
              for (const k in step.inputs)
                expect(to.find((l) => l.item === k)?.rate).toBeCloseTo(step.inputs[k] / step.count)
              expect(from).toHaveLength(1)
              expect(from[0].item).toBe(item)
              expect(from[0].rate).toBeCloseTo(step.rate / step.count)
            }
            for (const m of [...r.fittings, ...r.lifts]) {
              const to = r.runs.filter((l) => l.to === m.id),
                from = r.runs.filter((l) => l.from === m.id)
              expect(new Set([...to, ...from].map((l) => l.item)).size).toBe(1)
              const input = to.reduce((s, l) => s + l.rate, 0),
                output = from.reduce((s, l) => s + l.rate, 0)
              expect(input).toBeGreaterThan(0)
              expect(input).toBeCloseTo(output)
              if ('kind' in m && m.kind === 'splitter' && distribution === 'balanced')
                expect(new Set(from.map((l) => l.rate)).size).toBe(1)
              for (const l of to)
                expect(l.points.at(-1)).toEqual([m.x, 'start' in m ? m.start : m.y, m.z])
              for (const l of from) expect(l.points[0]).toEqual([m.x, 'end' in m ? m.end : m.y, m.z])
            }
          })
        }
  it('keeps fractional rates, rejects other topologies and invalid floor pitch', () => {
    const p = plan({ ...INITIAL, rate: 4 })
    expect(ironRoute(p).runs.at(-1)?.rate).toBe(4)
    expect(supportsIronRoute(plan({ ...INITIAL, rate: 15 }))).toBe(false)
    expect(() => readProject({ ...INITIAL, route: { ...ROUTING, height: 8 } })).toThrow()
  })
})
