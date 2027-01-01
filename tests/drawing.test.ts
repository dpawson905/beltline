import { describe, expect, it } from 'vitest'
import {
  between,
  cellAt,
  extend,
  middle,
  problemWith,
  rowsOf,
  spotKey,
  spotsOf,
  tilesOf,
  workForDrawing,
  type Cell,
  type Drawing,
  type XY,
} from '../src/builder/drawing'

const draw = (kind: Drawing['kind'], width: number, ...clicks: Cell[]) =>
  clicks.reduce(extend, { kind, width, level: false, points: [] } as Drawing)
const land = ({ x, y }: XY) => 12 * Math.sin(x / 50) + 9 * Math.cos(y / 37) + x / 30

describe('drawing on the map', () => {
  it('fills a platform at one height, above all its ground', () => {
    const d = draw('platform', 1, [3, 2], [-1, 4])
    const tiles = tilesOf(d, land)
    expect(tiles).toHaveLength(15)
    expect(new Set(tiles.map((t) => t.top)).size).toBe(1)
    for (const { at, top } of tiles) expect(top - 1).toBeGreaterThanOrEqual(land(at) - 1e-6)
  })

  it('keeps to the grid and moves the end when going straight on', () => {
    expect(cellAt({ x: -0.1, y: 8 })).toEqual([-1, 1])
    expect(draw('road', 1, [0, 0], [6, 2], [9, 1], [8, 7]).points).toEqual([
      [0, 0],
      [9, 0],
      [9, 7],
    ])
    expect(draw('road', 1, [0, 0], [6, 0], [0, 0]).points).toEqual([[0, 0]])
  })

  it.each([1, 2, 3, 4])('joins every piece of a %i wide road', (width) => {
    for (const s of [1, -1])
      for (const t of [1, -1]) {
        const d = draw('road', width, [0, 0], [12 * s, 0], [12 * s, 12 * t], [26 * s, 12 * t])
        expect(problemWith(d)).toBeUndefined()
        const tiles = tilesOf(d, land),
          rows = rowsOf(d)
        expect(rows.flatMap((r) => r.at)).toHaveLength(tiles.length)
        // Where two tiles meet, they have the same height.
        const at = new Map(tiles.map((v) => [cellAt(v.at).join(), v]))
        const side = (v: (typeof tiles)[number], dx: number, dy: number) => {
          const a = (v.heading * Math.PI) / 180
          const along = Math.round(Math.cos(a)) * dx + Math.round(Math.sin(a)) * dy
          return v.top + (v.rise * (along + 1)) / 2
        }
        for (const v of tiles)
          for (const [dx, dy] of [
            [1, 0],
            [0, 1],
          ]) {
            const n = at.get(cellAt({ x: v.at.x + dx * 8, y: v.at.y + dy * 8 }).join())
            if (n) expect(side(v, dx, dy)).toBeCloseTo(side(n, -dx, -dy))
          }
        for (const v of tiles) {
          expect(Math.abs(v.rise)).toBeLessThanOrEqual(2)
          expect(Math.min(v.top, v.top + v.rise) - 1).toBeGreaterThanOrEqual(land(v.at) - 1e-6)
        }
      }
  })

  it('turns ramps the way the game does', () => {
    // Measured in the game: unturned, a ramp is high in the west.
    const climb = (to: Cell, ground: (p: XY) => number) =>
      workForDrawing(tilesOf(draw('road', 1, [0, 0], to), ground)).steps.filter(
        (s) => s.label === 'Ramp',
      )
    const yaws = (steps: ReturnType<typeof climb>) => [...new Set(steps.map((s) => s.input.yaw))]
    const east = (p: XY) => p.x / 4,
      south = (p: XY) => p.y / 4
    expect(yaws(climb([9, 0], east))).toEqual([180])
    expect(yaws(climb([-9, 0], east))).toEqual([180])
    expect(yaws(climb([0, 9], south))).toEqual([270])
    expect(yaws(climb([0, -9], south))).toEqual([270])
  })

  it('refuses a road over itself and a drawing that is too large', () => {
    expect(problemWith(draw('road', 2, [0, 0], [9, 0], [9, 5], [4, 5], [4, -5]))).toMatch(/overlaps/)
    expect(problemWith(draw('road', 4, [0, 0], [9, 0], [9, 2], [20, 2]))).toMatch(/overlaps/)
    expect(problemWith(draw('platform', 1, [0, 0], [20, 20]))).toMatch(/200/)
  })

  // Platforms from x 0 to 16 and from x 80 to 96, with their tops at these heights.
  const platforms = (a: number, b: number) =>
    [0, 1, 10, 11].flatMap((x) =>
      [0, 1].map((y) => ({
        cls: 'Build_Foundation_8x1_01_C',
        ...middle([x, y]),
        z: (x < 5 ? a : b) - 0.5,
      })),
    )
  const lay = (
    d: Drawing,
    floors: ReturnType<typeof platforms>,
    ground: (p: XY) => number = () => 0,
  ) => {
    const plan = between(d, floors)
    const known = spotsOf(plan.rows, floors)
    const on = (p: XY) => (known.has(spotKey(p)) ? ground(p) : undefined)
    return { ...plan, tiles: tilesOf(d, on, plan) }
  }
  const straight = (width: number, ...clicks: Cell[]) => ({
    ...draw('road', width, ...clicks),
    level: true,
  })

  it('fills the gap between two platforms at their height', () => {
    // From the middle of one platform to the middle of the other, or only the gap itself.
    for (const clicks of [
      [
        [1, 0],
        [10, 0],
      ],
      [
        [2, 0],
        [9, 0],
      ],
      [
        [11, 0],
        [0, 0],
      ],
    ] as Cell[][]) {
      const { tiles, start, end } = lay(straight(2, ...clicks), platforms(15.4, 15.4))
      expect([start, end]).toEqual([15.4, 15.4])
      expect(tiles).toHaveLength(16)
      for (const t of tiles) expect([t.top, t.rise]).toEqual([15.4, 0])
    }
  })

  it('ramps between platforms at different heights', () => {
    for (const [a, b] of [
      [15.4, 20.4],
      [20.4, 15.4],
    ]) {
      const { tiles } = lay(straight(1, [1, 0], [10, 0]), platforms(a, b))
      expect(tiles[0].top).toBeCloseTo(a)
      expect(tiles.at(-1)!.top + tiles.at(-1)!.rise).toBeCloseTo(b)
      for (const [i, t] of tiles.entries()) {
        expect(Math.abs(t.rise)).toBeLessThanOrEqual(2)
        if (i) expect(t.top).toBeCloseTo(tiles[i - 1].top + tiles[i - 1].rise)
      }
    }
  })

  it('keeps a level road level, and lets the other follow the ground down', () => {
    const slope = ({ x }: XY) => 12 - x / 10
    const level = lay(straight(1, [2, 0], [8, 0]), platforms(15.4, 15.4).slice(0, 4), slope)
    expect(new Set(level.tiles.map((t) => t.top))).toEqual(new Set([15.4]))
    const free = lay(straight(1, [2, 5], [8, 5]), [], slope)
    expect(new Set(free.tiles.map((t) => t.top + t.rise)).size).toBe(1)
    const down = lay(draw('road', 1, [2, 0], [8, 0]), platforms(15.4, 15.4).slice(0, 4), slope)
    expect(down.tiles[0].top).toBe(15.4)
    expect(down.tiles.at(-1)!.top).toBeLessThan(11)
  })

  it('puts a platform level with the one beside it', () => {
    const at = (c: Cell) =>
      lay(draw('platform', 1, c, [c[0] + 1, c[1]]), platforms(15.4, 20.4)).tiles[0].top
    expect(at([2, 0])).toBe(15.4)
    expect(at([2, 2])).toBe(1)
  })
})
