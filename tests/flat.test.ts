import { describe, expect, it } from 'vitest'
import { envelope, items, products } from '../src/core/catalog'
import { plan, type Plan } from '../src/core/plan'
import { INITIAL } from '../src/core/project'
import { flatLayout } from '../src/scene/flatLayout'
import type { Layout } from '../src/scene/layout'

type Segment = { line: number; y: number; x0: number; x1: number; z0: number; z1: number }
function segments(scene: Layout) {
  return scene.lines.flatMap((l, line) =>
    l.points.slice(1).flatMap((b, i): Segment[] => {
      const a = l.points[i]
      // Every run is straight along one axis.
      expect(a.filter((v, k) => Math.abs(v - b[k]) > 1e-6)).toHaveLength(1)
      return a[1] !== b[1]
        ? []
        : [
            {
              line,
              y: a[1],
              x0: Math.min(a[0], b[0]),
              x1: Math.max(a[0], b[0]),
              z0: Math.min(a[2], b[2]),
              z1: Math.max(a[2], b[2]),
            },
          ]
    }),
  )
}
function problems(p: Plan) {
  const scene = flatLayout(p)
  const found: string[] = []
  const nodes = new Map<string, { in: number[]; out: number[] }>()
  const node = (id: string) => {
    if (!nodes.has(id)) nodes.set(id, { in: [], out: [] })
    return nodes.get(id)!
  }
  for (const l of scene.lines) {
    node(l.from!).out.push(l.rate)
    node(l.to!).in.push(l.rate)
  }
  const total = (list: number[]) => list.reduce((a, b) => a + b, 0)
  const fittings = new Map(scene.fittings!.map((f) => [f.id, f]))
  for (const [id, n] of nodes) {
    const passes = !scene.machines.some((m) => m.id === id) && !id.startsWith('output-')
    if (passes && Math.abs(total(n.in) - total(n.out)) > 1e-3) found.push('unbalanced ' + id)
    const f = fittings.get(id)
    if (f?.kind === 'splitter' && (n.in.length !== 1 || n.out.length !== 2)) found.push('splitter ' + id)
    if (f?.kind === 'merger' && (n.in.length !== 2 || n.out.length !== 1)) found.push('merger ' + id)
    if (id.startsWith('lift-') && (n.in.length !== 1 || n.out.length !== 1)) found.push('lift ' + id)
  }
  // No two belts leave or reach the same spot without a splitter or merger.
  for (const end of [0, -1]) {
    const seen = new Map<string, string>()
    for (const l of scene.lines) {
      const key = l.points
        .at(end)!
        .map((v) => v.toFixed(2))
        .join()
      const id = end ? l.to! : l.from!
      if (seen.has(key) && !fittings.has(id) && !l.pipe) found.push('bare junction at ' + id)
      seen.set(key, id)
    }
  }
  const all = segments(scene)
  for (const [i, a] of all.entries())
    for (const b of all.slice(i + 1)) {
      if (a.line === b.line || a.y !== b.y) continue
      const x = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0),
        z = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0)
      if (x < -1e-6 || z < -1e-6) continue
      const la = scene.lines[a.line],
        lb = scene.lines[b.line]
      const joined = [la.from, la.to].some((id) => id === lb.from || id === lb.to)
      if (x > 1e-6 || z > 1e-6 || !joined) found.push(`${la.item} meets ${lb.item}`)
    }
  for (const m of scene.machines) {
    const step = p.steps.find((s) => s.item === m.key)!
    const n = nodes.get(m.id) ?? { in: [], out: [] }
    if (n.in.length !== Object.keys(step.inputs).length) found.push('inputs of ' + m.id)
    if (n.out.length !== Object.keys(step.outputs).length) found.push('outputs of ' + m.id)
    for (const o of scene.machines)
      if (o !== m) {
        const size = (v: typeof m) => [v.scale![0], v.scale![2]]
        expect(size(o).every(Number.isFinite)).toBe(true)
        if (Math.hypot(o.x - m.x, o.z - m.z) < 4) found.push('overlap ' + m.id)
      }
    if (Math.abs(m.x) > scene.width / 2 || Math.abs(m.z) > scene.depth / 2) found.push('off deck')
  }
  // Nothing may pass through a machine, a fitting or a lift it is not part of.
  const boxes = [
    ...scene.machines.map((m) => {
      const [w, d] = envelope(m.machine)!.size
      return { id: m.id, x: m.x, z: m.z, dx: d / 2, dz: w / 2, low: true, high: true }
    }),
    ...scene.fittings!.map((f) => ({ id: f.id, x: f.x, z: f.z, dx: 2, dz: 2, low: true, high: false })),
    ...scene.lifts!.map((l) => ({ id: l.id, x: l.x, z: l.z, dx: 1, dz: 1, low: true, high: true })),
  ]
  for (const [i, a] of boxes.entries())
    for (const b of boxes.slice(i + 1))
      if (Math.abs(a.x - b.x) < a.dx + b.dx - 0.01 && Math.abs(a.z - b.z) < a.dz + b.dz - 0.01)
        found.push(`${a.id} is inside ${b.id}`)
  for (const s of all) {
    const l = scene.lines[s.line]
    for (const b of boxes) {
      if (l.from === b.id || l.to === b.id || !(s.y > 3 ? b.high : b.low)) continue
      if (
        s.x0 < b.x + b.dx + 0.5 &&
        s.x1 > b.x - b.dx - 0.5 &&
        s.z0 < b.z + b.dz + 0.5 &&
        s.z1 > b.z - b.dz - 0.5
      )
        found.push(`${l.item} passes through ${b.id}`)
    }
  }
  return [...new Set(found)]
}
describe('flat layout', () => {
  it('feeds two smelters from one miner through a splitter', () => {
    const scene = flatLayout(plan(INITIAL))
    const miner = scene.machines.find((m) => m.machine.includes('Miner'))!
    const leaving = scene.lines.filter((l) => l.from === miner.id)
    expect(leaving).toHaveLength(1)
    const ends = scene.fittings!.filter((f) => f.kind === 'splitter').map((f) => f.id)
    let next = leaving[0].to!
    while (next.startsWith('lift-')) next = scene.lines.find((l) => l.from === next)!.to!
    expect(ends).toContain(next)
    expect(scene.lines.filter((l) => l.from === next)).toHaveLength(2)
  })
  for (const rate of [1, 7.5, 60])
    it(`connects every product at ${rate}/min without bare junctions or flat crossings`, () => {
      const failures: string[] = []
      let count = 0
      for (const product of products) {
        let p: Plan
        try {
          p = plan({ ...INITIAL, product, rate })
        } catch {
          continue
        }
        if (p.count > 400) continue
        count++
        const list = problems(p)
        if (list.length) failures.push(items[product].name + ': ' + list.slice(0, 3).join('; '))
      }
      expect(count).toBeGreaterThan(60)
      expect(failures).toEqual([])
    }, 60000)
})
