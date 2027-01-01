// Platforms and roads drawn on the map, as foundations and ramps on the game's own grid.
import type { Step, Work } from './live.ts'

const TILE = 8,
  SLAB = 1,
  STEEPEST = 2
export const MAX_TILES = 200
export type Cell = [number, number]
export type Drawing = { kind: 'platform' | 'road'; width: number; points: Cell[] }
// One step along a road, or one tile of a platform. A turn stays level.
type Row = { cells: Cell[]; flat: boolean; heading: number }
export type Tile = { cell: Cell; top: number; rise: number; heading: number }

export const cellAt = (p: { x: number; y: number }): Cell => [
  Math.floor(p.x / TILE),
  Math.floor(p.y / TILE),
]
export const middle = ([x, y]: Cell) => ({ x: x * TILE + TILE / 2, y: y * TILE + TILE / 2 })
const keyOf = (c: Cell) => c.join()
const range = (from: number, to: number) => {
  const step = Math.sign(to - from) || 1
  return Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => from + i * step)
}

// What a click does. Roads run along the grid, so a click goes to the nearest straight line.
export function extend(d: Drawing, to: Cell): Drawing {
  const { points } = d,
    last = points.at(-1)
  if (!last) return { ...d, points: [to] }
  if (d.kind === 'platform') return { ...d, points: points.length > 1 ? [to] : [last, to] }
  const along = Math.abs(to[0] - last[0]) >= Math.abs(to[1] - last[1]) ? 0 : 1
  const next: Cell = along ? [last[0], to[1]] : [to[0], last[1]]
  if (keyOf(next) === keyOf(last)) return d
  const before = points.at(-2)
  // Going on in the same line, or back along it, moves the end instead.
  const straight = before && before[1 - along] === last[1 - along]
  const kept = straight ? points.slice(0, -1) : points
  return { ...d, points: straight && keyOf(before) === keyOf(next) ? kept : [...kept, next] }
}

export function rowsOf({ kind, width, points }: Drawing): Row[] {
  if (!points.length) return []
  const end = points.at(-1)!
  if (kind === 'platform')
    return range(points[0][1], end[1]).flatMap((y) =>
      range(points[0][0], end[0]).map((x) => ({ cells: [[x, y] as Cell], flat: true, heading: 0 })),
    )
  const low = -Math.floor((width - 1) / 2),
    high = Math.floor(width / 2)
  const across = range(low, high)
  const rows: Row[] = []
  if (points.length === 1)
    return [{ cells: across.map((n) => [end[0], end[1] + n]), flat: true, heading: 0 }]
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    const axis = a[1] === b[1] ? 0 : 1,
      way = Math.sign(b[axis] - a[axis])
    const heading = axis * 90 + (way < 0 ? 180 : 0)
    // A turn takes a whole square, which the straight parts leave free.
    const from = a[axis] + (i > 1 ? (way > 0 ? high + 1 : low - 1) : 0)
    const to = b[axis] + (i < points.length - 1 ? (way > 0 ? low - 1 : high + 1) : 0)
    if ((to - from) * way >= 0)
      for (const n of range(from, to))
        rows.push({
          cells: across.map((m) => (axis ? [b[0] + m, n] : [n, b[1] + m])),
          flat: false,
          heading,
        })
    if (i < points.length - 1)
      rows.push({
        cells: across.flatMap((m) => across.map((n): Cell => [b[0] + m, b[1] + n])),
        flat: true,
        heading,
      })
  }
  return rows
}
export function problemWith(d: Drawing) {
  const cells = rowsOf(d).flatMap((r) => r.cells)
  if (cells.length > MAX_TILES) return `Keep it to ${MAX_TILES} foundations at a time.`
  if (new Set(cells.map(keyOf)).size < cells.length)
    return 'The road overlaps itself. Leave more room between turns.'
}

// The corners and middle of every tile.
export function spotsOf(d: Drawing) {
  const spots = new Map<string, { x: number; y: number }>()
  for (const r of rowsOf(d))
    for (const c of r.cells) {
      const { x, y } = middle(c)
      for (const [u, v] of [
        [0, 0],
        [-4, -4],
        [4, -4],
        [-4, 4],
        [4, 4],
      ])
        spots.set(`${x + u},${y + v}`, { x: x + u, y: y + v })
    }
  return [...spots.values()]
}

// Lays the tiles on the highest ground below them. Roads follow the land with gentle ramps.
export function tilesOf(d: Drawing, ground: (x: number, y: number) => number): Tile[] {
  const rows = rowsOf(d)
  const highest = ({ cells }: Row) =>
    Math.max(
      ...cells.flatMap((c) => {
        const { x, y } = middle(c)
        return [ground(x, y), ...[-4, 4].flatMap((u) => [-4, 4].map((v) => ground(x + u, y + v)))]
      }),
    )
  const need = rows.map(highest)
  if (!need.length) return []
  const up = (n: number) => Math.ceil(n * 10 - 1e-6) / 10
  if (d.kind === 'platform') {
    const top = up(Math.max(...need)) + SLAB
    return rows.map((r) => ({ cell: r.cells[0], top, rise: 0, heading: 0 }))
  }
  const base = up(Math.min(...need)) + SLAB
  const steps = need.map((n) => Math.max(0, Math.ceil(n + SLAB - base - 1e-6)))
  // Bridge a short dip instead of going down and up again.
  const near = (list: number[], i: number, pick: (...n: number[]) => number) =>
    pick(...list.slice(Math.max(0, i - 1), i + 2))
  const wide = steps.map((_, i) => near(steps, i, Math.max))
  const filled = steps.map((n, i) => Math.max(n, near(wide, i, Math.min)))
  // Heights between the rows. Only ever raise the lower side, so this ends.
  const edge = Array.from({ length: rows.length + 1 }, (_, i) =>
    Math.max(filled[i - 1] ?? 0, filled[i] ?? 0),
  )
  for (let moved = true; moved;) {
    moved = false
    for (let i = 0; i < rows.length; i++) {
      const limit = rows[i].flat ? 0 : STEEPEST
      const floor = Math.max(edge[i], edge[i + 1]) - limit
      for (const j of [i, i + 1])
        if (edge[j] < floor) {
          edge[j] = floor
          moved = true
        }
    }
  }
  return rows.flatMap((r, i) =>
    r.cells.map((cell) => ({
      cell,
      top: base + edge[i],
      rise: edge[i + 1] - edge[i],
      heading: r.heading,
    })),
  )
}

const tidy = (n: number) => Math.round(n * 100) / 100
export function workForDrawing(tiles: Tile[]): Work {
  const steps = tiles.map(({ cell, top, rise, heading }): Step => {
    const z = tidy(rise ? top + rise / 2 : top - SLAB / 2)
    const at = { ...middle(cell), z }
    const type = rise ? `Build_Ramp_8x${Math.abs(rise)}_01_C` : 'Build_Foundation_8x1_01_C'
    // The game's ramps go down in the direction they are turned.
    const yaw = rise > 0 ? (heading + 180) % 360 : rise ? heading : 0
    return {
      tool: 'build',
      label: rise ? 'Ramp' : 'Foundation',
      input: { query: type.replace('Build_', 'Desc_'), ...at, yaw, flat_z: z },
      vital: true,
      at,
      type,
    }
  })
  return { steps, byHand: [], speeds: [] }
}
