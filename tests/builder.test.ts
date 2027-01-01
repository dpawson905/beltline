import { describe, expect, test } from 'vitest'
import { lessons } from '../src/builder/lessons'
import { wirePoles } from '../src/builder/power'
import { reroute } from '../src/builder/route'
import { grade, share, simulate } from '../src/builder/simulate'
import {
  beltLength,
  blockedBy,
  emptyBoard,
  freshId,
  INPUT,
  LIFT,
  MERGER,
  OUTPUT,
  portsOf,
  readBoard,
  settle,
  SPLITTER,
  type Board,
  type Part,
} from '../src/builder/workshop'
import { solutions, smelter, constructor } from './builder-solutions'

const part = (id: string, type: string, x: number, z: number, more: Partial<Part> = {}): Part => ({
  id,
  type,
  x,
  z,
  turn: 0,
  floor: 1,
  ...more,
})
export const join = (
  b: Board,
  from: string,
  a: number,
  to: string,
  z: number,
  tier = b.belt,
): Board => ({
  ...b,
  belts: [
    ...b.belts,
    { id: freshId(b, 'b'), from: { part: from, port: a }, to: { part: to, port: z }, tier },
  ],
})
const iron = { recipe: 'Recipe_IngotIron_C' }

describe('Blueprint builder', () => {
  test.each(lessons)('$name can be solved for three stars', (lesson) => {
    const b = solutions(lesson)
    for (const p of b.parts) expect(blockedBy(b, p), p.id).toBe('')
    for (const l of b.belts) expect(l.path, l.id).toBeTruthy()
    const flow = simulate(b)
    expect(flow.issues.filter((i) => i.bad)).toEqual([])
    expect(grade(b, flow)).toMatchObject({ works: true, smooth: true })
    expect(b.belts.reduce((n, l) => n + beltLength(l.path), 0)).toBeLessThanOrEqual(lesson.belt)
    expect(wirePoles(b).missing).toEqual([])
    expect(readBoard(JSON.parse(JSON.stringify(b))).parts).toEqual(b.parts)
  })
  test('shares evenly and passes on what a full branch refuses', () => {
    expect(share(60, [100, 100, 100])).toEqual([20, 20, 20])
    expect(share(60, [10, 100, 100])).toEqual([10, 25, 25])
    expect(share(60, [10, 10])).toEqual([10, 10])
  })
  test('explains starvation, slow belts, wrong items and backups', () => {
    let b: Board = {
      ...emptyBoard(),
      parts: [
        part('i', INPUT, -16, 0, { item: 'Desc_OreIron_C', rate: 15 }),
        part('s', smelter, 0, 0, iron),
        part('o', OUTPUT, 16, 0),
      ],
    }
    b = reroute(join(join(b, 'i', 0, 's', 0), 's', 1, 'o', 0))
    let f = simulate(b)
    expect(f.use.s).toBeCloseTo(0.5)
    expect(f.issues[0].text).toContain('gets 15 of 30')
    b.parts[0].rate = 90
    f = simulate(b)
    expect(f.use.s).toBeCloseTo(1)
    expect(f.rate.b1).toBeCloseTo(30)
    b.parts[0] = { ...b.parts[0], rate: 30, item: 'Desc_OreCopper_C' }
    f = simulate(b)
    expect(f.use.s).toBe(0)
    expect(f.issues.some((i) => i.text.includes('cannot use Copper Ore'))).toBe(true)
    expect(f.made).toEqual({})
  })
  test('a splitter loop settles and conserves items', () => {
    let b: Board = {
      ...emptyBoard(),
      parts: [
        part('i', INPUT, -16, 0, { item: 'Desc_OreIron_C', rate: 20 }),
        part('m', MERGER, -8, 0),
        part('s', SPLITTER, 4, 0),
        part('o', OUTPUT, 16, 0),
      ],
    }
    b = join(join(join(join(b, 'i', 0, 'm', 0), 'm', 3, 's', 0), 's', 1, 'o', 0), 's', 2, 'm', 1)
    b = reroute(b)
    expect(b.belts.every((l) => l.path)).toBe(true)
    const f = simulate(b)
    expect(f.made.Desc_OreIron_C).toBeCloseTo(20, 1)
  })
  test('crosses a belt with lifts and never runs through a machine', () => {
    let b: Board = {
      ...emptyBoard(),
      parts: [
        part('w', INPUT, -16, 0, { item: 'Desc_OreIron_C', rate: 30 }),
        part('e', OUTPUT, 16, 0),
        settle(emptyBoard(), part('n', INPUT, 0, -16, { item: 'Desc_OreCopper_C', rate: 30 })),
        settle(emptyBoard(), part('s', OUTPUT, 0, 16)),
      ],
    }
    b = reroute(join(join(b, 'w', 0, 'e', 0), 'n', 0, 's', 0))
    expect(b.belts.every((l) => l.path)).toBe(true)
    expect(b.belts.filter((l) => l.path!.some((p) => p[2]))).toHaveLength(1)
    expect(simulate(b).made).toEqual({ Desc_OreIron_C: 30, Desc_OreCopper_C: 30 })
    const blocked = reroute({ ...b, parts: [...b.parts, part('c', constructor, 0, 8)] })
    const line = blocked.belts.find((l) => l.from.part === 'n')!
    for (const [i, q] of (line.path ?? []).entries()) {
      if (!i) continue
      const p = line.path![i - 1]
      const hit = Math.max(p[0], q[0]) > -5 && Math.min(p[0], q[0]) < 5
      const deep = Math.max(p[1], q[1]) > 4 && Math.min(p[1], q[1]) < 12
      expect(hit && deep).toBe(false)
    }
  })
  test('floor lifts carry items up, and only fit where a floor exists', () => {
    let b: Board = { ...emptyBoard('Tall', 2), floors: 2, parts: [] }
    const lift = part('l', LIFT, -4, 0, { to: 2, exit: 0 })
    expect(blockedBy({ ...b, floors: 1 }, lift)).not.toBe('')
    b.parts = [
      part('i', INPUT, -20, 0, { item: 'Desc_OreIron_C', rate: 30 }),
      lift,
      part('s', smelter, 6, 0, { ...iron, floor: 2 }),
      part('o', OUTPUT, 20, 0, { floor: 2 }),
    ]
    b = reroute(join(join(join(b, 'i', 0, 'l', 0), 'l', 1, 's', 0), 's', 1, 'o', 0))
    expect(simulate(b).made.Desc_IronIngot_C).toBeCloseTo(30)
  })
  test('parts snap inside, edges face inward, and overlaps are named', () => {
    const b = emptyBoard()
    expect(settle(b, part('x', INPUT, -3, -14))).toMatchObject({ x: -3, z: -16, turn: 1 })
    expect(settle(b, part('x', OUTPUT, 14, 3))).toMatchObject({ x: 16, z: 3, turn: 0 })
    expect(blockedBy(b, part('c', constructor, 13, 0))).toBe('Outside the designer')
    b.parts = [part('a', constructor, 0, 0)]
    expect(blockedBy(b, part('c', constructor, 3, 0))).toMatch(/^Overlaps/)
    for (let turn = 0; turn < 4; turn++) {
      const [into, out] = portsOf(part('c', constructor, 0, 0, { turn }))
      expect(Math.hypot(into.x - out.x, into.z - out.z)).toBe(6)
      expect(into.turn).toBe(turn)
    }
  })
  test('refuses damaged or hostile designs', () => {
    for (const bad of [
      null,
      {},
      { ...emptyBoard(), tier: 9 },
      { ...emptyBoard(), parts: [part('a', '__proto__', 0, 0)] },
      { ...emptyBoard(), parts: [part('a', constructor, 0.5, 0)] },
      { ...emptyBoard(), parts: [part('a', smelter, 0, 0), part('a', smelter, 9, 9)] },
      {
        ...emptyBoard(),
        belts: [{ id: 'b', from: { part: 'x', port: 0 }, to: { part: 'y', port: 0 }, tier: 1 }],
      },
    ])
      expect(() => readBoard(bad)).toThrow()
  })
})
