import { machines } from '../src/core/catalog'
import type { Route, RoutePoint } from '../src/core/routing'
// Test a belt's full horizontal centerline including corners, not only its two ends.
export function checkClearance(r: Route) {
  const size = (m: Route['machines'][number]) => {
    const [w, d] = machines[m.type].size
    return m.yaw % 180 === 0 ? [w, d] : [d, w]
  }
  const segments = r.runs.flatMap((run) =>
    run.points.slice(1).map((b, i) => ({ run, b, a: run.points[i] })),
  )
  const distance = (p: number, q: number, u: number, v: number) =>
    Math.max(0, Math.min(p, q) - Math.max(u, v), Math.min(u, v) - Math.max(p, q))
  const apart = (a: RoutePoint, b: RoutePoint, c: RoutePoint, d: RoutePoint) =>
    Math.hypot(distance(a[0], b[0], c[0], d[0]), distance(a[2], b[2], c[2], d[2]))
  for (const [i, t] of r.fittings.entries()) {
    for (const q of r.fittings.slice(i + 1)) {
      if (t.floor !== q.floor || Math.abs(t.y - q.y) >= 4) continue
      if (Math.abs(t.x - q.x) < 4 && Math.abs(t.z - q.z) < 4)
        throw new Error([t.id, 'overlaps fitting', q.id].join(' '))
    }
    for (const l of r.lifts) {
      if (t.y < Math.min(l.start, l.end) - 0.01 || t.y > Math.max(l.start, l.end) + 0.01) continue
      if (Math.abs(t.x - l.x) < 3.3 && Math.abs(t.z - l.z) < 3.3)
        throw new Error([t.id, 'overlaps shaft', l.id].join(' '))
    }
    for (const m of r.machines) {
      if (m.floor !== t.floor) continue
      const [w, d] = size(m)
      if (Math.abs(t.x - m.x) < d / 2 + 2 && Math.abs(t.z - m.z) < w / 2 + 2)
        throw new Error([t.id, 'overlaps machine', m.id, t.x, t.z, m.x, m.z].join(' '))
    }
  }
  for (const [i, { run: f, a, b }] of segments.entries()) {
    for (const { run: g, a: c, b: d } of segments.slice(i + 1)) {
      if (f === g || f.floor !== g.floor || Math.abs(a[1] - c[1]) >= 4) continue
      if (f.from === g.from || f.from === g.to || f.to === g.from || f.to === g.to) continue
      if (apart(a, b, c, d) < 1.8)
        throw new Error([f.from, f.to, g.from, g.to, 'overlap', a, b, c, d].join(' '))
    }
    for (const l of r.lifts) {
      if (
        f.from === l.id ||
        f.to === l.id ||
        a[1] < Math.min(l.start, l.end) - 0.01 ||
        a[1] > Math.max(l.start, l.end) + 0.01
      )
        continue
      const q: RoutePoint = [l.x, a[1], l.z]
      if (apart(a, b, q, q) < 2)
        throw new Error([f.from, f.to, 'crosses shaft', l.id, a, b, q].join(' '))
    }
    for (const t of r.fittings) {
      if (f.from === t.id || f.to === t.id || t.floor !== f.floor || Math.abs(t.y - a[1]) >= 4) continue
      const q: RoutePoint = [t.x, t.y, t.z]
      if (apart(a, b, q, q) < 2.8)
        throw new Error([f.from, f.to, 'clips fitting', t.id, a, b, q].join(' '))
    }
    for (const m of r.machines) {
      if (f.from === m.id || f.to === m.id || m.floor !== f.floor) continue
      const [w, d] = size(m)
      if (
        distance(a[0], b[0], m.x - d / 2, m.x + d / 2) < 0.89 &&
        distance(a[2], b[2], m.z - w / 2, m.z + w / 2) < 0.89
      )
        throw new Error([f.from, f.to, 'clips machine', m.id, a, b].join(' '))
    }
  }
}
