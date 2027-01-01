import { envelope, items, machines } from '../core/catalog'
import type { Preview } from './site'
import type { MachinePlacement } from '../scene/layout'
import type { XY } from './land'

export function siteLevels(p: Preview) {
  const decks = new Set(p.layout.slabs?.map((b) => Math.round(b.y * 100) / 100))
  return decks.size ? [...decks].sort((a, b) => a - b) : [p.pin.z]
}
export function iconFor(m: MachinePlacement) {
  return m.output && Object.hasOwn(items, m.output)
    ? m.output
    : Object.hasOwn(items, m.key)
      ? m.key
      : Object.hasOwn(machines, m.machine)
        ? m.machine
        : undefined
}

// Keep the full stack for collisions, exhaust checks and 3D. Only the map
// drawing is cut at the next deck.
export function floorPreview(p: Preview, floor: number): Preview {
  const levels = siteLevels(p)
  if (!floor || floor > levels.length) return p
  const bottom = levels[floor - 1],
    top = levels[floor] ?? Infinity
  const here = (z: number) => z >= bottom - 0.05 && z < top - 0.05
  const a = p.layout
  const slabs = a.slabs?.filter((b) => here(b.y))
  return {
    ...p,
    tiles: slabs?.length ? slabs.map((b) => ({ x: b.x, y: b.z })) : p.tiles,
    terminals: p.terminals?.filter((t) => here(t.z)),
    layout: {
      ...a,
      slabs,
      machines: a.machines.filter((m) => here(m.y ?? 0) || (floor === 1 && m.id === 'mine')),
      lifts: a.lifts?.filter(
        (l) => Math.max(l.start, l.end) >= bottom - 0.05 && Math.min(l.start, l.end) < top - 0.05,
      ),
      fittings: a.fittings?.filter((f) => here(f.y)),
      lines: a.lines.filter((l) => !l.wire && l.points.some(([, h]) => here(h))),
    },
  }
}

// Prefer a real foundation near the first tile and keep the viewpoint out
// of machine bodies and lift shafts. The original layout remains visible.
export function landing(p: Preview, floor: number) {
  const cut = floorPreview(p, floor || 1)
  const deck = siteLevels(p)[Math.max(0, floor - 1)] ?? p.pin.z
  const candidates: XY[] = cut.tiles.slice()
  const score = (t: XY) => {
    let distance = Math.hypot(t.x - p.pin.x, t.y - p.pin.y)
    for (const m of cut.layout.machines) {
      const [w, d] = envelope(m.machine)?.size ?? [3, 3]
      const c = Math.cos(m.yaw ?? 0),
        s = Math.sin(m.yaw ?? 0),
        x = t.x - m.x,
        y = t.y - m.z
      if (Math.abs(c * x - s * y) < d / 2 + 1 && Math.abs(s * x + c * y) < w / 2 + 1) distance += 1000
    }
    for (const l of p.layout.lifts ?? []) if (Math.hypot(l.x - t.x, l.z - t.y) < 2.5) distance += 1000
    return distance
  }
  const best = candidates.map((t) => ({ t, n: score(t) })).sort((a, b) => a.n - b.n)[0]
  return { ...(best?.t ?? p.pin), deck }
}
