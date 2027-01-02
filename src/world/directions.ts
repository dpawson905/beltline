import type { Path, World, XYZ } from './data'

const near = (a: XYZ, b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** Belts and lifts in the order things move, and pipes wherever the way is clear. */
export function directions(world: World): { path: Path; points: XYZ[] }[] {
  const list: { path: Path; points: XYZ[] }[] = []
  const spots = new Map<string, readonly number[][]>()
  for (const p of world.places) spots.set(p.id, [p.at])
  for (const p of world.paths) spots.set(p.id, [p.points[0], p.points.at(-1)!])
  // Steps through the pipes from the nearest pump, well or machine that gives.
  const steps = new Map<string, number>(),
    beside = new Map<string, Set<string>>()
  for (const net of world.nets ?? []) {
    for (const [a, b] of net.joins ?? []) {
      if (!beside.has(a)) beside.set(a, new Set())
      if (!beside.has(b)) beside.set(b, new Set())
      beside.get(a)!.add(b)
      beside.get(b)!.add(a)
    }
    let edge = net.makers.filter((id) => beside.has(id))
    for (const id of edge) steps.set(id, 0)
    const users = new Set(net.users)
    for (let n = 1; edge.length; n++) {
      const next: string[] = []
      for (const a of edge) {
        // Nothing flows on through a machine that uses it up.
        if (n > 1 && users.has(a)) continue
        for (const b of beside.get(a) ?? [])
          if (!steps.has(b)) {
            steps.set(b, n)
            next.push(b)
          }
      }
      edge = next
    }
  }
  for (const path of world.paths) {
    if (path.points.length < 2) continue
    if (path.kind === 'belt')
      list.push({ path, points: path.lift?.reversed ? path.points.toReversed() : path.points })
    if (path.kind !== 'pipe') continue
    const own = steps.get(path.id)
    if (own === undefined) continue
    const from = [...(beside.get(path.id) ?? [])].filter((id) => (steps.get(id) ?? Infinity) < own)
    const first = path.points[0],
      last = path.points.at(-1)!
    const ends = new Set(
      from.flatMap((id) => {
        const at = spots.get(id)
        if (!at) return []
        const a = Math.min(...at.map((p) => near(first, p))),
          b = Math.min(...at.map((p) => near(last, p)))
        return [a <= b]
      }),
    )
    // Fed from both sides, it can go either way.
    if (ends.size === 1)
      list.push({ path, points: ends.has(true) ? path.points : path.points.toReversed() })
  }
  return list
}
