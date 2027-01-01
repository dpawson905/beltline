import { checkClearance } from './clearance'
import { it, describe, expect } from 'vitest'
import { INITIAL } from '../src/core/project'
import { DEFAULT_ITEM, IRON_ORE } from '../src/core/catalog'
import { plan, type Plan } from '../src/core/plan'
import { junctions } from '../src/core/connections'
import { plannerRoute } from '../src/core/plannerRoute'
import { ROUTING, type Route } from '../src/core/routing'
import { routeLayout } from '../src/scene/routeLayout'

function checkPorts(r: Route, p: Plan) {
  const net = junctions(r)
  expect(net.filter((j) => j.issues.length).map((j) => [j.id, j.issues])).toEqual([])
  const actors = new Set([...r.machines, ...r.fittings, ...r.lifts].map((a) => a.id))
  expect(actors.size).toBe(r.machines.length + net.length)
  for (const l of r.runs) {
    if (!actors.has(l.from)) expect(l.from).toBe('source-' + IRON_ORE)
    if (!actors.has(l.to)) expect(l.to).toBe('output')
    for (const [i, v] of l.points.slice(1).entries()) {
      const u = l.points[i]
      expect(v[1]).toBe(u[1])
      expect((u[0] === v[0]) !== (u[2] === v[2])).toBe(true)
    }
  }
  const reached = new Set(['source-' + IRON_ORE, 'mine'])
  for (const id of reached) for (const l of r.runs) if (l.from === id) reached.add(l.to)
  expect([...actors].filter((id) => !reached.has(id))).toEqual([])
  for (const m of r.machines) {
    const d = m.yaw === 180 ? -1 : 1
    const step = p.steps.find((t) => t.item === m.item)!
    const incoming = r.runs.filter((l) => l.to === m.id)
    const outgoing = r.runs.filter((l) => l.from === m.id)
    const assembly = m.item === DEFAULT_ITEM
    expect(incoming).toHaveLength(Object.keys(step.inputs).length)
    for (const link of incoming) {
      expect(link.rate).toBeCloseTo(step.inputs[link.item] / step.count)
      const [x, y, z] = link.points.at(-1)!
      expect(x).toBeCloseTo(m.x - (assembly ? 5.5 : 3) * d)
      expect(y).toBe(m.y + 1)
      expect(Math.abs(z - m.z)).toBe(assembly ? 2 : 0)
    }
    if (assembly) expect(new Set(incoming.map((l) => l.points.at(-1)![2])).size).toBe(2)
    expect(outgoing).toHaveLength(1)
    expect(outgoing[0].item).toBe(m.item)
    expect(outgoing[0].rate).toBeCloseTo(step.rate / step.count)
    expect(outgoing[0].points[0]).toEqual([
      m.x + (assembly ? 5.5 : m.id === 'mine' ? 6 : m.type.includes('Smelter') ? 2 : 3) * d,
      m.y + 1,
      m.z,
    ])
  }
  const out = r.runs.filter((l) => l.to === 'output')
  expect(out).toHaveLength(1)
  expect(out[0].rate).toBeCloseTo(p.totals[DEFAULT_ITEM])
  const scene = routeLayout(r, 3)
  expect(scene.lines).toHaveLength(r.runs.length)
  for (const part of scene.fittings!) {
    const ends = scene.lines.flatMap((l) =>
      l.from === part.id ? [l.points[0]] : l.to === part.id ? [l.points.at(-1)!] : [],
    )
    expect(ends.length).toBeGreaterThanOrEqual(3)
    expect(ends.every(([x, y, z]) => x === part.x && y === part.y && z === part.z)).toBe(true)
  }
}
describe('connected reinforced plate stacks', () => {
  for (const rate of [1, 2.501, 3, 3.6, 5, 5.0001, 6, 8, 10, 12, 15, 20, 30, 40]) {
    it(
      'routes ' + rate + ' per minute with every machine port fed and no belt running through a shaft',
      () => {
        for (const distribution of ['manifold', 'balanced'] as const)
          for (const bridge of [false, true]) {
            const p = { ...INITIAL, rate, route: { ...ROUTING, distribution, bridge } }
            const result = plan(p)
            const { route: r, general, error } = plannerRoute(p, result)
            expect(error).toBeUndefined()
            expect(general).toBeUndefined()
            expect(r!.settings.distribution).toBe(distribution)
            expect(r!.settings.bridge).toBe(bridge)
            expect(r).toBeDefined()
            checkPorts(r!, result)
            checkClearance(r!)
          }
      },
    )
  }
  it('reports open, reversed and overloaded junctions', () => {
    const r = plannerRoute(INITIAL, plan(INITIAL), ROUTING).route!
    const { id } = r.fittings[0]
    const end = r.runs.find((l) => l.to === id)!
    end.points.at(-1)![0] -= 0.5
    end.rate -= 1
    r.fittings[0].heading = 180
    expect(junctions(r)[0].issues).toEqual(
      expect.arrayContaining(['Wrong port direction', 'Unmatched rates', 'Belt misses the input']),
    )
    r.runs = r.runs.filter((t) => t.to !== id)
    expect(junctions(r)[0].issues).toContain('Open connection')
  })
})
