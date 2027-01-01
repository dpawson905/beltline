import type { World } from './data'

// Floors stacked above each other look the same from above. Keep one of each.
export function deckOutlines(world: Pick<World, 'bases' | 'ramps'>) {
  const seen = new Set<string>()
  const list: { x: number; y: number; cos: number; sin: number }[] = []
  for (const [x, y, , yaw] of [...world.bases, ...(world.ramps ?? [])]) {
    // A square looks the same after a quarter turn.
    const quarter = Math.PI / 2,
      turn = ((yaw % quarter) + quarter) % quarter
    const angle = quarter - turn < 0.001 ? 0 : turn
    const key = `${Math.round(x * 10)},${Math.round(y * 10)},${Math.round(angle * 100)}`
    if (seen.has(key)) continue
    seen.add(key)
    list.push({ x, y, cos: Math.cos(angle), sin: Math.sin(angle) })
  }
  return list
}
