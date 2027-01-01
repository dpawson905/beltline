import type { Layout } from './layout'
import { footprint } from './dimensions'

export function differentDecks(layout: Layout) {
  const slabs = layout.slabs
  return !!slabs?.some((t) => Math.abs(t.y - slabs[0].y) > 0.1)
}

// A shared directional shadow map has no concept of floors. Use local
// contact shading on stacks, including multi-level map proposals.
export function directShadows(layout: Layout) {
  return (
    (!layout.world || layout.machines.length < 90) &&
    (layout.deckCount ?? 1) === 1 &&
    !differentDecks(layout) &&
    !layout.proposals?.some(differentDecks)
  )
}

// Clip each soft contact patch to the actual tiles under that object.
// Gaps for shafts, edges, and the air under exterior lifts stay clear.
export function deckContacts(layout: Layout) {
  const corners: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  const decks = new Map<number, NonNullable<Layout['slabs']>>()
  for (const t of layout.slabs ?? []) {
    const y = Math.round(t.y * 100)
    if (!decks.has(y)) decks.set(y, [])
    decks.get(y)!.push(t)
  }
  function patch(x: number, y: number, z: number, w: number, d: number) {
    const x0 = x - w / 2,
      z0 = z - d / 2
    for (const t of decks.get(Math.round(y * 100)) ?? []) {
      const l = Math.max(t.x - t.w / 2, x0),
        r = Math.min(t.x + t.w / 2, x0 + w)
      const b = Math.max(t.z - t.d / 2, z0),
        f = Math.min(t.z + t.d / 2, z0 + d)
      if (l >= r || b >= f) continue
      const i = corners.length / 3
      for (const [a, c] of [
        [l, b],
        [l, f],
        [r, f],
        [r, b],
      ]) {
        corners.push(a, t.y + 0.034, c)
        uv.push((a - x0) / w, (c - z0) / d)
      }
      indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
    }
  }
  for (const p of layout.machines) {
    const [w, d] = footprint(p.machine)
    const a = w * (p.scale?.[0] ?? 1),
      b = d * (p.scale?.[2] ?? 1)
    const turn = Math.abs(Math.sin(p.yaw ?? 0)) > 0.707
    patch(p.x, p.y ?? 0, p.z, (turn ? b : a) * 1.31, (turn ? a : b) * 1.31)
  }
  for (const p of layout.fittings ?? []) patch(p.x, p.y - 1, p.z, 5.2, 5.2)
  return { corners, uv, indices }
}
