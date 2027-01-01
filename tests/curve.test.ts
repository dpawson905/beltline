import { describe, expect, it } from 'vitest'
import {
  courseOf,
  curveBlocked,
  curveProblem,
  heightsOf,
  probesOf,
  trackOf,
  workForCurve,
  type Road,
} from '../src/builder/curve'
import { extend, middle, pointAt, type Cell, type Drawing, type XY } from '../src/builder/drawing'

const draw = (width: number, ...clicks: Cell[]) =>
  clicks.reduce((d, [x, y]) => extend(d, pointAt(d, { x, y })), {
    kind: 'curve',
    width,
    level: true,
    points: [],
  } as Drawing)
const coast = draw(2, [0, 0], [50, 10], [90, 50], [150, 60], [200, 20])
type Point = { x: number; y: number; z: number; tx: number; ty: number; tz: number }
const lay = (
  d: Drawing,
  floors: Parameters<typeof courseOf>[1] = [],
  land: (p: XY) => number = () => 0,
) => {
  const course = courseOf(d, floors)
  const ground = probesOf(d, course, floors).map((list) => Math.max(...list.map(land)))
  const heights = heightsOf(d, course, ground)
  const pieces = workForCurve(d, course, heights).steps.map((s) => s.input.points as Point[])
  return { ...course, ground, heights, pieces }
}

describe('a curved road', () => {
  it('passes through the clicked places and starts square to the grid', () => {
    const track = trackOf(coast)
    for (const [x, y] of coast.points.slice(1, -1))
      expect(Math.min(...track.map((p) => Math.hypot(p.x - x, p.y - y)))).toBeLessThan(2.1)
    for (const p of [track[0], track.at(-1)!]) {
      expect(p.heading % 90).toBeCloseTo(0)
      // Two lanes have a grid line between them.
      for (const n of [p.x, p.y]) expect(n / 8).toBeCloseTo(Math.round(n / 8))
    }
    expect(curveProblem(coast)).toBeUndefined()
  })

  it('has pieces that share their ends and their direction', () => {
    const { pieces } = lay(coast)
    expect(pieces.length).toBeGreaterThan(2)
    for (let i = 1; i < pieces.length; i++) {
      const a = pieces[i - 1].at(-1)!,
        b = pieces[i][0]
      expect([a.x, a.y, a.z]).toEqual([b.x, b.y, b.z])
      expect(Math.atan2(a.ty, a.tx)).toBeCloseTo(Math.atan2(b.ty, b.tx), 2)
    }
  })

  it('refuses tight turns, crossings and very long roads', () => {
    expect(curveProblem(draw(4, [0, 0], [20, 0], [20, 15], [0, 15]))).toMatch(/tight/)
    expect(curveProblem(draw(1, [0, 0], [100, 0], [100, 80], [50, 80], [50, -60]))).toMatch(/overlaps/)
    expect(curveProblem(draw(1, [0, 0], [700, 0]))).toMatch(/600/)
  })

  const deck = (x: number, top: number) =>
    [0, 1, 2].flatMap((i) =>
      [-1, 0, 1].map((j) => ({
        cls: 'Build_Foundation_8x1_01_C',
        ...middle([x + i, j]),
        z: top - 0.5,
      })),
    )
  const close = (p: XY & { heading: number }, x: number, y: number, heading: number) => {
    expect(p.x).toBeCloseTo(x)
    expect(p.y).toBeCloseTo(y)
    expect(p.heading).toBeCloseTo(heading)
  }
  it('runs level between two platforms, flush and square with both', () => {
    for (const [click, y] of [
      [3, 0],
      [5, 8],
    ]) {
      const d = draw(2, [12, click], [60, 40], [112, click])
      const { track, heights, start, end } = lay(d, [...deck(0, 15.4), ...deck(12, 15.4)])
      expect([start, end]).toEqual([15.4, 15.4])
      expect(new Set(heights)).toEqual(new Set([15.4]))
      close(track[0], 24, y, 0)
      close(track.at(-1)!, 96, y, 0)
    }
  })

  it('keeps all its lanes on the platform, and accepts a click just outside', () => {
    const at = (w: number, x: number, y: number) => lay(draw(w, [x, y], [90, y]), deck(0, 15.4)).track[0]
    close(at(2, 12, 15), 24, 8, 0)
    close(at(3, 12, 15), 24, 4, 0)
    close(at(1, 29, 4), 24, 4, 0)
  })

  it('lines up with a turned platform', () => {
    const c = Math.cos(Math.PI / 6),
      s = 0.5
    const turned = deck(0, 15.4).map((f) => ({
      ...f,
      x: f.x * c - f.y * s,
      y: f.x * s + f.y * c,
      yaw: 30,
    }))
    const { track, start } = lay(draw(1, [8, 10], [100, 62]), turned)
    expect(start).toBe(15.4)
    // The edge is 24 m out along the platform's own direction, in its middle row.
    close(track[0], 24 * c - 4 * s, 24 * s + 4 * c, 30)
  })

  it('goes on from another road at its height and in its direction', () => {
    const road: Road = {
      points: [
        [-60, 0, 7.25, 8, 0, 0],
        [0, 3, 7.25, 6, 6, 0],
      ],
    }
    const d = draw(2, [4, 1], [60, 60])
    const course = courseOf(d, [], [road])
    expect(course.start).toBe(7.25)
    close(course.track[0], 0, 3, 45)
    // The old road is not ground to stay above.
    const ground = course.track.map((_, i) => (i ? 0 : 7.25))
    expect(heightsOf({ ...d, level: false }, course, ground)[0]).toBe(7.25)
    // Going the other way, that end is of no use.
    expect(courseOf(draw(2, [4, 1], [-60, -60]), [], [road]).start).toBeUndefined()
    expect(curveBlocked(d, course, [], [], [road])).toBe(false)
    const other: Road = { points: course.track.slice(5, 7).map((p) => [p.x, p.y, 7, 8, 0, 0]) }
    expect(curveBlocked(d, course, [], [], [other])).toBe(true)
  })

  it('minds what is in its path, not what stands behind its start', () => {
    const d = draw(2, [12, 4], [60, 40], [112, 4])
    const floors = [...deck(0, 15.4), ...deck(12, 15.4)]
    const blocked = (at: XY) => curveBlocked(d, courseOf(d, floors), floors, [at])
    expect(blocked({ x: 10, y: 4 })).toBe(false)
    expect(blocked({ x: 60, y: 46 })).toBe(true)
  })

  it('climbs gently between platforms at different heights', () => {
    const { heights, track } = lay(draw(1, [20, 4], [100, 4]), [...deck(0, 15.4), ...deck(12, 20.4)])
    expect(heights[0]).toBeCloseTo(15.4)
    expect(heights.at(-1)).toBeCloseTo(20.4)
    for (let i = 1; i < heights.length; i++)
      expect(Math.abs(heights[i] - heights[i - 1]) / (track[i].x - track[i - 1].x)).toBeLessThan(0.21)
  })

  it('leaves what it joins without a step or a kink, then goes down', () => {
    for (const slope of [0, -0.1]) {
      const road: Road = {
        points: [
          [-60, 0, 15, 8, 0, 8 * slope],
          [0, 0, 15, 8, 0, 8 * slope],
        ],
      }
      const d = { ...draw(2, [2, 0], [60, 20], [140, 20]), level: false }
      const course = courseOf(d, [], [road])
      const heights = heightsOf(
        d,
        course,
        course.track.map(() => 0),
      )
      const step = course.length / (heights.length - 1)
      const slopes = heights.slice(1).map((h, i) => (h - heights[i]) / step)
      expect(heights[0]).toBe(15)
      expect(heights.at(-1)).toBeLessThan(5)
      expect(Math.abs(slopes[0] - slope)).toBeLessThan(0.08)
      for (let i = 1; i < slopes.length; i++)
        expect(Math.abs(slopes[i] - slopes[i - 1])).toBeLessThan(0.13)
      const [first] = workForCurve(d, course, heights).steps[0].input.points as Point[]
      expect(first.tz / Math.hypot(first.tx, first.ty)).toBeCloseTo(slope, 2)
    }
  })

  it('comes down onto a low platform, level and without a step', () => {
    for (const level of [true, false])
      for (const turn of [false, true]) {
        const ends: Cell[] = [
          [20, 4],
          [70, 20],
          [130, 4],
        ]
        const d = { ...draw(2, ...(turn ? ends.reverse() : ends)), level }
        const { heights, pieces, track, length } = lay(
          d,
          [...deck(0, 15.4), ...deck(15, -3.9)],
          () => -4.9,
        )
        expect(heights[0]).toBe(turn ? -3.9 : 15.4)
        expect(heights.at(-1)).toBe(turn ? 15.4 : -3.9)
        expect(track.at(-1)!.x).toBeCloseTo(turn ? 24 : 120)
        const points = pieces.flat()
        expect([points[0].tz, points.at(-1)!.tz].map(Math.abs)).toEqual([0, 0])
        const slopes = heights.slice(1).map((h, i) => ((h - heights[i]) * (heights.length - 1)) / length)
        expect(Math.abs(slopes[0])).toBeLessThan(0.1)
        expect(Math.abs(slopes.at(-1)!)).toBeLessThan(0.1)
        for (let i = 1; i < slopes.length; i++)
          expect(Math.abs(slopes[i] - slopes[i - 1])).toBeLessThan(0.1)
      }
    expect(() => lay(draw(1, [20, 4], [44, 4]), [...deck(0, 35), ...deck(5, 0)])).toThrow(/steep/)
  })

  it('follows the ground without going under it', () => {
    const land = ({ x, y }: XY) => 5 * Math.sin(x / 40) + y / 20
    const { heights, ground } = lay({ ...coast, level: false }, [], land)
    for (const [i, h] of heights.entries()) expect(h).toBeGreaterThanOrEqual(ground[i] + 0.29)
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(3)
  })
})
