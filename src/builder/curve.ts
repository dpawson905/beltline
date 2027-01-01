// Curved roads drawn on the map. The Road Maker mod builds them as one smooth surface.
import type { Step, Work } from './live.ts'
import { off, thick, topOf, within, type Drawing, type Floor, type XY } from './drawing.ts'

export type Pose = XY & { heading: number }
const TILE = 8,
  // How often to look along the road, in meters.
  PACE = 4,
  // The longest road to draw at once, and the longest single piece of it.
  LONGEST = 600,
  PIECE = 64,
  // The tightest turn at the inside of the road that Road Maker allows.
  INNER = 2,
  STEEP = 0.2,
  // The steepest it may get to reach another platform, like a 4 m ramp.
  STEEPEST = 0.5,
  // Over how many meters it eases into a slope.
  BEND = 12,
  // Where a platform has an uneven edge, the road tucks in just below it.
  TUCK = 0.02,
  // How far the surface stays above the ground.
  ABOVE = 0.3

const mix = (a: XY, b: XY, f: number) => ({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f })
const apart = (a: XY, b: XY) => Math.hypot(b.x - a.x, b.y - a.y)
export const turnOf = (a: number, b: number) => ((b - a + 540) % 360) - 180
const facing = (heading: number) => {
  const a = (heading * Math.PI) / 180
  return { x: Math.cos(a), y: Math.sin(a) }
}
// How far along and how far beside a pose another place is.
const seen = (from: Pose, p: XY) => {
  const f = facing(from.heading),
    x = p.x - from.x,
    y = p.y - from.y
  return { along: x * f.x + y * f.y, aside: y * f.x - x * f.y }
}
const from = (pose: Pose, along: number, aside = 0): XY => {
  const f = facing(pose.heading)
  return { x: pose.x + along * f.x - aside * f.y, y: pose.y + along * f.y + aside * f.x }
}

// A road of Road Maker that is already there, as places along its middle with their direction.
export type Road = { points: [number, number, number, number, number, number][] }
// An end of the road, looking along the road. With a height if it joins something.
// The slope is the one it has to leave with.
type End = Pose & { z?: number; slope?: number }

// Turns a click into an end that is square to a road, a platform or the grid.
function snap(click: XY, next: XY, width: number, floors: Floor[], roads: Road[]): End {
  // Another road goes on from its end, unless that end points away from where this one goes.
  const ends = roads.flatMap(({ points }) =>
    [points[0], points.at(-1)!].map(([x, y, z, tx, ty, tz], i): End => {
      const way = i ? 1 : -1
      const heading = (Math.atan2(ty * way, tx * way) * 180) / Math.PI
      return { x, y, z, heading, slope: (tz * way) / (Math.hypot(tx, ty) || 1) }
    }),
  )
  const near = ends
    .filter((e) => seen(e, next).along > 0)
    .sort((a, b) => apart(a, click) - apart(b, click))[0]
  if (near && apart(near, click) < TILE + 2) return near

  const solid = floors.filter(thick)
  const gap = (f: Floor) => Math.max(...off(f, click)) - TILE / 2
  const floor = solid.sort((a, b) => gap(a) - gap(b))[0]
  const joins = floor && gap(floor) < TILE
  // The platform's own tiles are the grid to use, or else the game's.
  const grid = joins ? { ...floor, heading: floor.yaw ?? 0 } : { x: 4, y: 4, heading: 0 }
  const a = seen(grid, click),
    b = seen(grid, next)
  const dx = b.along - a.along,
    dy = b.aside - a.aside
  const turn = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 180 : 0) : dy < 0 ? 270 : 90
  const view = { ...grid, heading: (grid.heading + turn) % 360 }
  const { along, aside } = seen(view, click)
  const has = (row: number, side: number) =>
    joins &&
    solid.some(
      (f) => within(f, from(view, row * TILE, side), 1) && Math.abs(topOf(f) - topOf(floor)) < 0.1,
    )
  const lanes = (middle: number) =>
    Array.from({ length: width }, (_, i) => middle + (i - (width - 1) / 2) * TILE)
  let row = Math.round(along / TILE)
  const count = (n: number, middle: number) => lanes(middle).filter((m) => has(n, m)).length
  const half = width % 2 ? 0 : TILE / 2
  const nearest = Math.round((aside - half) / TILE) * TILE + half
  const best = (n: number) =>
    [0, -1, 1, -2, 2]
      .map((i) => nearest + i * TILE)
      .sort((m, o) => count(n, o) - count(n, m) || Math.abs(m - aside) - Math.abs(o - aside))[0]
  // A click just outside the edge counts as well.
  if (count(row, best(row)) === 0 && count(row - 1, best(row - 1)) > 0) row--
  const middle = best(row)
  if (!joins || !count(row, middle))
    return { ...from(view, (row - 0.5) * TILE, middle), heading: view.heading }
  while (count(row + 1, middle) === width) row++
  const uneven = count(row + 1, middle) > 0
  return {
    ...from(view, (row + 0.5) * TILE, middle),
    heading: view.heading,
    z: Math.round((topOf(floor) - (uneven ? TUCK : 0)) * 100) / 100,
  }
}

// A smooth line through every clicked place, as points about 25 cm apart. It leaves and
// arrives in the direction of its ends.
function smooth(start: Pose, middle: XY[], end: Pose) {
  const p: XY[] = [start, ...middle, end]
  // Spacing the places by the root of the distance avoids loops and bulges.
  const t = p.slice(1).map((q, i) => Math.sqrt(apart(p[i], q)) || 1)
  const speed = p.map((q, i) => {
    if (!i || i === p.length - 1) {
      const f = facing(i ? end.heading : start.heading),
        v = i ? t[i - 1] : t[0]
      return { x: f.x * v, y: f.y * v }
    }
    const [a, b] = [p[i - 1], p[i + 1]],
      [s, u] = [t[i - 1], t[i]]
    const way = (k: 'x' | 'y') => (q[k] - a[k]) / s - (b[k] - a[k]) / (s + u) + (b[k] - q[k]) / u
    return { x: way('x'), y: way('y') }
  })
  const line: XY[] = [p[0]]
  for (const [i, u] of t.entries()) {
    const parts = Math.max(1, Math.ceil(apart(p[i], p[i + 1]) * 4))
    for (let n = 1; n <= parts; n++) {
      const f = n / parts
      const at = (k: 'x' | 'y') =>
        (2 * f ** 3 - 3 * f ** 2 + 1) * p[i][k] +
        (f ** 3 - 2 * f ** 2 + f) * u * speed[i][k] +
        (3 * f ** 2 - 2 * f ** 3) * p[i + 1][k] +
        (f ** 3 - f ** 2) * u * speed[i + 1][k]
      line.push({ x: at('x'), y: at('y') })
    }
  }
  return line
}

// The line of the road, and a way to ask for a place by its distance from the start.
function ruler(d: Drawing, floors: Floor[] = [], roads: Road[] = []) {
  const clicks = d.points.map(([x, y]) => ({ x, y })),
    last = clicks.length - 1
  const start = snap(clicks[0], clicks[1], d.width, floors, roads)
  const back = snap(clicks[last], clicks[last - 1], d.width, floors, roads)
  const end: End = { ...back, heading: (back.heading + 180) % 360 }
  // Clicks on the platform itself, or right at its edge, only say where the road leaves it.
  const middle = clicks
    .slice(1, -1)
    .filter((p) => [start, back].every((e) => apart(e, p) > TILE && seen(e, p).along > 0))
  const line = smooth(start, middle, end),
    far = [0]
  for (let i = 1; i < line.length; i++) far.push(far[i - 1] + apart(line[i - 1], line[i]))
  const length = far.at(-1)!
  const place = (u: number) => {
    let low = 0,
      high = far.length - 1
    while (high - low > 1) {
      const m = (low + high) >> 1
      if (far[m] <= u) low = m
      else high = m
    }
    return mix(line[low], line[high], (u - far[low]) / (far[high] - far[low] || 1))
  }
  const pose = (u: number): Pose => {
    if (u <= 0) return { x: start.x, y: start.y, heading: start.heading }
    if (u >= length) return { x: end.x, y: end.y, heading: end.heading }
    const a = place(Math.max(0, u - 0.5)),
      b = place(Math.min(length, u + 0.5))
    const heading = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
    return { ...place(u), heading: (heading + 360) % 360 }
  }
  return { length, pose, start, end }
}
const split = (a: number, b: number, step: number) => {
  const n = Math.max(1, Math.round((b - a) / step))
  return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n)
}

export function trackOf(d: Drawing): Pose[] {
  if (d.points.length < 2) return []
  const { length, pose } = ruler(d)
  return split(0, length, PACE).map(pose)
}
export const lengthOf = (d: Drawing) => (d.points.length < 2 ? 0 : ruler(d).length)

export function curveProblem(d: Drawing) {
  if (d.points.length < 2) return
  if (lengthOf(d) > LONGEST) return `Keep it to ${LONGEST} m at a time.`
  const track = trackOf(d),
    wide = d.width * TILE
  const tight = track.some((p, i) => {
    const q = track[i + 1]
    if (!q) return false
    const bend = (Math.abs(turnOf(p.heading, q.heading)) * Math.PI) / 180
    return apart(p, q) < bend * (wide / 2 + INNER)
  })
  if (tight) return 'That turn is too tight for this width. Make the curve wider.'
  const gap = Math.ceil((wide * 1.6) / PACE)
  if (track.some((p, i) => track.slice(i + gap).some((q) => apart(p, q) < wide)))
    return 'The road overlaps itself. Leave more room between turns.'
}

// Places across the road, from its left edge to its right edge.
const across = (p: Pose, width: number) =>
  Array.from({ length: width + 1 }, (_, i) => from(p, 0, (i - width / 2) * (TILE - 0.1)))

// The road in the world, once it is known what is there to join.
export type Course = ReturnType<typeof courseOf>
export function courseOf(d: Drawing, floors: Floor[], roads: Road[] = []) {
  const { length, pose, start, end } = ruler(d, floors, roads)
  return {
    length,
    pose,
    track: split(0, length, PACE).map(pose),
    start: start.z,
    end: end.z,
    // Both seen from the end itself, going away from what it joins.
    slopes: [start.slope ?? 0, end.slope ?? 0] as const,
  }
}

export const probesOf = (d: Drawing, { track }: Course, floors: Floor[]) =>
  track.map((p) =>
    [p, ...across(p, d.width)].filter((q) => !floors.some((f) => within(f, q, TILE / 2 + 0.1))),
  )

// The height of the surface along the road. It bends like a stiff beam that lies on the
// ground, and is held at the height and the slope of whatever it joins.
export function heightsOf(d: Drawing, { track, start, end, slopes }: Course, ground: number[]) {
  const n = track.length - 1,
    step = apart(track[0], track[1])
  // What an end joins is at its edge, and would count as ground there.
  const joined = (i: number) => (i === 0 && start !== undefined) || (i === n && end !== undefined)
  const a = start ?? end,
    b = end ?? start
  // A level road next to a platform may touch the ground, like the platform does.
  const above = d.level && a !== undefined ? 0 : ABOVE
  const least = ground.map((g, i) => (joined(i) ? -Infinity : g + above))
  const line = least.map((h, i) => {
    if (i === 0 && start !== undefined) return start
    if (i === n && end !== undefined) return end
    if (!d.level) return h
    return Math.max(h, a === undefined || b === undefined ? Math.max(...least) : a + ((b - a) * i) / n)
  })
  const fall = start !== undefined && end !== undefined ? Math.abs(end - start) : 0
  const steep = Math.max(STEEP, (1.3 * fall) / (n * step))
  const aim = line.map((_, i) => Math.max(...line.map((h, j) => h - steep * step * Math.abs(i - j))))
  const h = [...aim],
    stiff = (BEND / step) ** 4
  // Places past an end: in line with the road there, or with what it joins.
  const at = (i: number): number => {
    if (i < 0) return start === undefined ? h[0] + i * (h[1] - h[0]) : h[-i] + 2 * i * step * slopes[0]
    if (i > n) {
      const k = i - n
      return end === undefined ? h[n] + k * (h[n] - h[n - 1]) : h[n - k] - 2 * k * step * slopes[1]
    }
    return h[i]
  }
  for (let t = 0; t < 1500; t++)
    for (let i = 0; i <= n; i++) {
      if (joined(i)) continue
      const pull = 4 * (at(i - 1) + at(i + 1)) - at(i - 2) - at(i + 2)
      h[i] = Math.max(least[i], (aim[i] + stiff * pull) / (1 + 6 * stiff))
    }
  if (h.some((v, i) => i && Math.abs(v - h[i - 1]) > STEEPEST * step))
    throw new Error('That is too steep. Make the road longer, or keep to flatter ground.')
  return h.map((v) => Math.round(v * 100) / 100)
}

export function curveBlocked(
  d: Drawing,
  { track, start, end }: Course,
  floors: Floor[],
  things: XY[],
  roads: Road[] = [],
) {
  const joined = (f: Floor) => [start, end].some((h) => h !== undefined && Math.abs(topOf(f) - h) < 0.1)
  const other = floors.filter((f) => !joined(f))
  // Only the road's own path counts, not what stands behind its ends.
  const inWay = (p: Pose, t: XY) => {
    const { along, aside } = seen(p, t)
    return Math.abs(along) < PACE && Math.abs(aside) < (d.width * TILE) / 2 + 2
  }
  // The road that this one goes on from is right at its end.
  const tips = [track[0], track.at(-1)!]
  const paths = roads
    .flatMap((r) => r.points.map(([x, y]) => ({ x, y })))
    .filter((p) => tips.every((t) => apart(t, p) > TILE + 2))
  return track.some(
    (p) =>
      [...things, ...paths].some((t) => inWay(p, t)) ||
      across(p, d.width).some((q) => other.some((f) => within(f, q, TILE / 2))),
  )
}

const tidy = (n: number) => Math.round(n * 1000) / 1000
// Long roads are built in pieces that share their ends, each with its exact curve.
export function workForCurve(
  d: Drawing,
  { length, pose, track, start, end, slopes }: Course,
  heights: number[],
): Work {
  const n = track.length - 1
  const height = (u: number) => {
    const at = (u / length) * n,
      i = Math.min(n - 1, Math.floor(at))
    return heights[i] + (heights[i + 1] - heights[i]) * (at - i)
  }
  const cuts = split(0, 1, 1 / Math.ceil(length / PIECE)).map((f) => f * length)
  const steps = cuts.slice(1).map((stop, i): Step => {
    const knots = split(cuts[i], stop, TILE),
      stride = knots[1] - knots[0]
    const points = knots.map((u) => {
      const p = pose(u),
        t = facing(p.heading)
      const lean =
        u === 0 && start !== undefined
          ? slopes[0]
          : u === length && end !== undefined
            ? -slopes[1]
            : undefined
      const rise = height(Math.min(length, u + 2)) - height(Math.max(0, u - 2))
      const run = Math.min(length, u + 2) - Math.max(0, u - 2)
      return {
        x: tidy(p.x),
        y: tidy(p.y),
        z: tidy(height(u)),
        tx: tidy(t.x * stride),
        ty: tidy(t.y * stride),
        tz: tidy((lean ?? rise / run) * stride),
      }
    })
    return {
      tool: 'build_road',
      label: 'Road',
      input: { width: d.width, points },
      vital: true,
      type: `Build_Road_${d.width}x_C`,
    }
  })
  return { steps, byHand: [], speeds: [] }
}
