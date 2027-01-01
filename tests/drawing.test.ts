import { describe, expect, it } from 'vitest'
import {
  cellAt,
  extend,
  middle,
  problemWith,
  rowsOf,
  tilesOf,
  workForDrawing,
  type Cell,
  type Drawing,
} from '../src/builder/drawing'

const draw = (kind: Drawing['kind'], width: number, ...clicks: Cell[]) =>
  clicks.reduce(extend, { kind, width, points: [] } as Drawing)
const land = (x: number, y: number) => 12 * Math.sin(x / 50) + 9 * Math.cos(y / 37) + x / 30

describe('drawing on the map', () => {
  it('fills a platform at one height, above all its ground', () => {
    const d = draw('platform', 1, [3, 2], [-1, 4])
    const tiles = tilesOf(d, land)
    expect(tiles).toHaveLength(15)
    expect(new Set(tiles.map((t) => t.top)).size).toBe(1)
    for (const { cell, top } of tiles) expect(top - 1).toBeGreaterThanOrEqual(land(...xy(cell)) - 1e-6)
  })
  const xy = (c: Cell): [number, number] => [middle(c).x, middle(c).y]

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
        expect(rows.flatMap((r) => r.cells)).toHaveLength(tiles.length)
        // Where two tiles meet, they have the same height.
        const at = new Map(tiles.map((v) => [v.cell.join(), v]))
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
            const n = at.get([v.cell[0] + dx, v.cell[1] + dy].join())
            if (n) expect(side(v, dx, dy)).toBeCloseTo(side(n, -dx, -dy))
          }
        for (const v of tiles) {
          expect(Math.abs(v.rise)).toBeLessThanOrEqual(2)
          expect(Math.min(v.top, v.top + v.rise) - 1).toBeGreaterThanOrEqual(land(...xy(v.cell)) - 1e-6)
        }
      }
  })

  it('turns ramps the way the game does', () => {
    // Measured in the game: unturned, a ramp is high in the west.
    const climb = (to: Cell, ground: (x: number, y: number) => number) =>
      workForDrawing(tilesOf(draw('road', 1, [0, 0], to), ground)).steps.filter(
        (s) => s.label === 'Ramp',
      )
    const yaws = (steps: ReturnType<typeof climb>) => [...new Set(steps.map((s) => s.input.yaw))]
    const east = (x: number) => x / 4,
      south = (_: number, y: number) => y / 4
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
})
