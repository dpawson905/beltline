// Platforms and roads drawn on the map, as foundations and ramps on the game's own grid.
import type { Step, Work } from './live.ts'

const TILE = 8,
  SLAB = 1,
  STEEPEST = 2
export const MAX_TILES = 200
export type Cell = [number, number]
export type XY = { x: number; y: number }
// A curve keeps the clicked places in meters. The others keep squares of the game's grid.
export type Drawing = {
  kind: 'platform' | 'road' | 'curve'
  width: number
  level: boolean
  points: Cell[]
}
// One step along a road, or one tile of a platform. A turn stays level.
export type Row = { at: XY[]; probe: XY[]; flat: boolean; heading: number }
export type Tile = { at: XY; top: number; rise: number; heading: number }

export const cellAt = (p: XY): Cell => [Math.floor(p.x / TILE), Math.floor(p.y / TILE)]
export const pointAt = (d: Drawing, p: XY): Cell =>
  d.kind === 'curve' ? [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10] : cellAt(p)
export const middle = ([x, y]: Cell) => ({ x: x * TILE + TILE / 2, y: y * TILE + TILE / 2 })
const onGrid = (cells: Cell[], flat: boolean, heading: number): Row => {
  const at = cells.map(middle)
  const probe = at.flatMap(({ x, y }) => [
    { x, y },
    ...[-4, 4].flatMap((u) => [-4, 4].map((v) => ({ x: x + u, y: y + v }))),
  ])
  return { at, probe, flat, heading }
}
const ahead = ({ x, y }: XY, heading: number, along: number, aside = 0): XY => {
  const a = (heading * Math.PI) / 180
  return {
    x: x + along * Math.cos(a) - aside * Math.sin(a),
    y: y + along * Math.sin(a) + aside * Math.cos(a),
  }
}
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
  if (d.kind === 'curve')
    return Math.hypot(to[0] - last[0], to[1] - last[1]) < TILE ? d : { ...d, points: [...points, to] }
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

export function rowsOf(d: Drawing): Row[] {
  const { kind, width, points } = d
  if (!points.length) return []
  const end = points.at(-1)!
  if (kind === 'platform')
    return range(points[0][1], end[1]).flatMap((y) =>
      range(points[0][0], end[0]).map((x) => onGrid([[x, y]], true, 0)),
    )
  const low = -Math.floor((width - 1) / 2),
    high = Math.floor(width / 2)
  const across = range(low, high)
  const rows: Row[] = []
  if (points.length === 1)
    return [
      onGrid(
        across.map((n): Cell => [end[0], end[1] + n]),
        true,
        0,
      ),
    ]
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
        rows.push(
          onGrid(
            across.map((m): Cell => (axis ? [b[0] + m, n] : [n, b[1] + m])),
            false,
            heading,
          ),
        )
    if (i < points.length - 1)
      rows.push(
        onGrid(
          across.flatMap((m) => across.map((n): Cell => [b[0] + m, b[1] + n])),
          true,
          heading,
        ),
      )
  }
  return rows
}
export function problemWith(d: Drawing) {
  const rows = rowsOf(d),
    all = rows.flatMap((r) => r.at)
  if (all.length > MAX_TILES) return `Keep it to ${MAX_TILES} foundations at a time.`
  if (new Set(all.map((p) => `${p.x},${p.y}`)).size < all.length)
    return 'The road overlaps itself. Leave more room between turns.'
}

// A floor that is already in the world.
export type Floor = { cls: string; x: number; y: number; z: number; yaw?: number }
// How far a place is from the middle of a floor, seen along the floor's own sides.
export const off = (f: XY & { yaw?: number }, p: XY) => {
  const a = ((f.yaw ?? 0) * Math.PI) / 180,
    x = p.x - f.x,
    y = p.y - f.y
  return [
    Math.abs(x * Math.cos(a) + y * Math.sin(a)),
    Math.abs(y * Math.cos(a) - x * Math.sin(a)),
  ] as const
}
export const within = (f: XY & { yaw?: number }, p: XY, n: number) => Math.max(...off(f, p)) < n
export const thick = (f: Floor) => Number(/Foundation\w*?_8x([124])(_|$)/.exec(f.cls)?.[1] ?? 0)
export const topOf = (f: Floor) => f.z + thick(f) / 2
const highestOf = (floors: Floor[]) =>
  floors.length ? Math.round(Math.max(...floors.map(topOf)) * 100) / 100 : undefined

export type Ends = { start?: number; end?: number }
// A road may start and end on a platform. It then only fills the gap, at the platform's height.
export function between(d: Drawing, floors: Floor[]): { rows: Row[] } & Ends {
  let rows = rowsOf(d)
  const solid = floors.filter(thick)
  if (d.kind === 'platform') {
    // Side by side, not just corner to corner.
    const beside = solid.filter((f) =>
      rows.some(({ at: [m] }) => within(f, m, 8.5) && Math.min(...off(f, m)) < 4),
    )
    return { rows, start: highestOf(beside) }
  }
  // Roads and platforms share one grid, so a whole row is on it or not.
  const free = (r: Row) => !r.at.some((p) => solid.some((f) => within(f, p, 4)))
  rows = rows.slice(Math.max(0, rows.findIndex(free)), rows.findLastIndex(free) + 1)
  const beyond = (r: Row | undefined, way: 1 | -1) =>
    r && highestOf(solid.filter((f) => r.at.some((p) => within(f, ahead(p, r.heading, way * 4.4), 4.1))))
  return { rows, start: beyond(rows[0], -1), end: beyond(rows.at(-1), 1) }
}
// Whether something else is in the way. Another floor may touch it.
export const blocked = (rows: Row[], floors: Floor[], things: XY[]) =>
  rows.some((r) =>
    r.at.some((p) => things.some((t) => within(t, p, 6)) || floors.some((f) => within(f, p, 7.5))),
  )

// Where to measure the ground. A place on a floor next to it says nothing about the ground.
export const spotKey = (p: XY) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`
export function spotsOf(rows: Row[], floors: Floor[] = []) {
  const spots = new Map<string, XY>()
  for (const p of rows.flatMap((r) => r.probe))
    if (!floors.some((f) => within(f, p, 4.1))) spots.set(spotKey(p), p)
  return spots
}

// Lays the tiles on the highest ground below them, or level with the platform they join.
// Roads stay level, or follow the land with gentle ramps.
export function tilesOf(
  d: Drawing,
  ground: (p: XY) => number | undefined,
  { rows, start, end }: { rows: Row[] } & Ends = { rows: rowsOf(d) },
): Tile[] {
  // A tile with no ground of its own to measure has to follow the others.
  const highest = ({ probe }: Row) => Math.max(...probe.map(ground).filter((n) => n !== undefined))
  const need = rows.map(highest)
  if (!need.length) return []
  const known = need.filter(Number.isFinite)
  if (!known.length) known.push((start ?? end ?? 0) - SLAB)
  const up = (n: number) => Math.ceil(n * 10 - 1e-6) / 10
  if (d.kind === 'platform') {
    const own = up(Math.max(...known)) + SLAB
    const top = start !== undefined && start > own - SLAB ? start : own
    return rows.map((r) => ({ at: r.at[0], top, rise: 0, heading: 0 }))
  }
  const base = start ?? end ?? up((d.level ? Math.max : Math.min)(...known)) + SLAB
  // Whole meters above the base, because that is how high ramps are.
  const finish = end === undefined ? undefined : Math.round(end - base)
  const least = d.level ? Math.min(0, finish ?? 0) : -Infinity
  // A level road next to a platform may sink into the ground a little, like the platform.
  const sink = d.level && (start ?? end) !== undefined ? SLAB : 0
  const steps = need.map((n) => Math.max(least, Math.ceil(n + SLAB - sink - base - 1e-6)))
  // Bridge a short dip instead of going down and up again.
  const near = (list: number[], i: number, pick: (...n: number[]) => number) =>
    pick(...list.slice(Math.max(0, i - 1), i + 2))
  const wide = steps.map((_, i) => near(steps, i, Math.max))
  const filled = steps.map((n, i) => Math.max(n, near(wide, i, Math.min)))
  // Heights between the rows. Only ever raise the lower side, so this ends.
  const edge = Array.from({ length: rows.length + 1 }, (_, i) =>
    Math.max(filled[i - 1] ?? -Infinity, filled[i] ?? -Infinity),
  )
  if (start !== undefined) edge[0] = Math.max(edge[0], 0)
  if (finish !== undefined) edge[rows.length] = Math.max(edge[rows.length], finish)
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
    r.at.map((at) => ({
      at,
      top: base + edge[i],
      rise: edge[i + 1] - edge[i],
      heading: r.heading,
    })),
  )
}

const tidy = (n: number) => Math.round(n * 100) / 100
export function workForDrawing(tiles: Tile[]): Work {
  const steps = tiles.map(({ at: m, top, rise, heading }): Step => {
    const z = tidy(rise ? top + rise / 2 : top - SLAB / 2)
    const at = { ...m, z }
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
