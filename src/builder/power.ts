import { boxOf, isEdge, isMachine, sizeOf, span, type Board, type Part } from './workshop.ts'

// Mk.1 poles take four wires. Each serves up to two machines and leaves two
// for the chain, so the whole design needs only one outside connection.
export type Pole = { x: number; z: number; floor: number; machines: string[] }
export type Power = { poles: Pole[]; missing: string[] }
export function wirePoles(b: Board): Power {
  const half = sizeOf(b) / 2,
    poles: Pole[] = [],
    missing: string[] = []
  const taken = (x: number, z: number, floor: number) =>
    b.parts.some((p) => {
      const [low, high] = span(p)
      if (floor < low || floor > high) return false
      const [x0, z0, x1, z1] = boxOf(p)
      const m = isEdge(p.type) ? 0.5 : 0.6
      return x > x0 - m && x < x1 + m && z > z0 - m && z < z1 + m
    }) ||
    poles.some((p) => p.floor === floor && Math.abs(p.x - x) < 1.5 && Math.abs(p.z - z) < 1.5) ||
    b.belts.some((l) => {
      if (b.parts.find((p) => p.id === l.from.part)?.floor !== floor) {
        const from = b.parts.find((p) => p.id === l.from.part)
        if ((from?.to ?? from?.floor) !== floor) return false
      }
      return (l.path ?? []).some((q, i, all) => {
        if (!i) return false
        const p = all[i - 1]
        return (
          x > Math.min(p[0], q[0]) - 1.4 &&
          x < Math.max(p[0], q[0]) + 1.4 &&
          z > Math.min(p[1], q[1]) - 1.4 &&
          z < Math.max(p[1], q[1]) + 1.4
        )
      })
    })
  const spot = (group: Part[]) => {
    const cx = group.reduce((n, p) => n + p.x, 0) / group.length,
      cz = group.reduce((n, p) => n + p.z, 0) / group.length
    let best: [number, number] | undefined,
      near = Infinity
    for (let x = 1 - half; x < half; x++)
      for (let z = 1 - half; z < half; z++) {
        const d = Math.hypot(x - cx, z - cz)
        if (d < near && !taken(x, z, group[0].floor)) {
          near = d
          best = [x, z]
        }
      }
    return best
  }
  for (let floor = 1; floor <= b.floors; floor++) {
    const left = b.parts.filter((p) => isMachine(p.type) && p.floor === floor)
    left.sort((a, z) => a.x - z.x || a.z - z.z)
    while (left.length) {
      const first = left.shift()!
      const gap = (p: Part) => Math.hypot(p.x - first.x, p.z - first.z)
      const mate = [...left].sort((a, z) => gap(a) - gap(z))[0]
      const group = mate && gap(mate) < 24 ? [first, mate] : [first]
      if (group.length > 1) left.splice(left.indexOf(mate), 1)
      const at = spot(group)
      if (at) poles.push({ x: at[0], z: at[1], floor, machines: group.map((p) => p.id) })
      else missing.push(...group.map((p) => p.id))
    }
  }
  return { poles, missing }
}
