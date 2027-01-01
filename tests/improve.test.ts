import { describe, expect, it } from 'vitest'
import type { Path, Place, World, XYZ } from '../src/world/data'
import { shape } from '../src/world/data'
import { readFlows } from '../src/world/flows'
import {
  beltAdvice,
  beltRuns,
  crossings,
  improve,
  offersFor,
  offerText,
  powerAdvice,
  spareLines,
} from '../src/world/improve'
import { sampleWorld } from '../src/world/sample'

const place = (id: string, type: string, at: XYZ, more: Partial<Place> = {}): Place => {
  const kind = /Splitter|Merger/.test(type)
    ? 'logistics'
    : /Storage|Sink/.test(type)
      ? 'storage'
      : /Station/.test(type)
        ? 'station'
        : /Pole|Tower|Generator/.test(type)
          ? 'power'
          : 'machine'
  return { id, type, kind, at, yaw: 0, size: shape(type, kind), clock: 100, boost: 1, ...more }
}
const belt = (id: string, points: XYZ[], item?: string, capacity = 60): Path => ({
  id,
  kind: 'belt',
  type: 'Build_ConveyorBeltMk1_C',
  capacity,
  points,
  items: item ? { [item]: 4 } : undefined,
})
const world = (w: Partial<World>): World => ({
  name: 'Test',
  source: 'save',
  places: [],
  paths: [],
  links: [],
  bases: [],
  ...w,
})
const ROD = 'Desc_IronRod_C',
  SCREW = 'Desc_IronScrew_C'
// A rod maker that is backed up into a full container.
const rods = (end = 'Build_StorageContainerMk1_C', more: Partial<Place> = {}) =>
  world({
    places: [
      place('rod', 'Build_ConstructorMk1_C', [0, 0, 0], {
        recipe: 'Recipe_IronRod_C',
        efficiency: 20,
        powerCables: 1,
        input: { Desc_IronIngot_C: 50 },
        output: { [ROD]: 200 },
      }),
      place('end', end, [40, 0, 0], { full: true, output: { [ROD]: 4800 }, ...more }),
    ],
    paths: [belt('b', [[4, 0, 1], [36, 0, 1]], ROD)], // prettier-ignore
    links: [
      ['rod', 'b'],
      ['b', 'end'],
    ],
  })

describe('spare parts', () => {
  it('counts what a backed up machine could still make', () => {
    const [line] = spareLines(readFlows(rods()))
    expect(line).toMatchObject({ item: ROD })
    expect(line.rate).toBeGreaterThan(11)
    expect(line.rate).toBeLessThanOrEqual(15.01)
  })
  it('does not call parts spare that leave by train', () => {
    const w = rods('Build_TrainDockingStation_C', { full: false })
    w.places[0] = { ...w.places[0], efficiency: 100, output: {} }
    expect(spareLines(readFlows(w))).toEqual([])
  })
  it('offers to turn spare rods into screws', () => {
    const w = rods()
    const lines = spareLines(readFlows(w))
    const [offer] = offersFor(w, lines, SCREW, [0, 100, 0])
    expect(offer).toMatchObject({
      kind: 'make',
      machine: 'Build_ConstructorMk1_C',
      recipe: 'Recipe_Screw_C',
    })
    expect(offer.rate).toBeCloseTo(lines[0].rate * 4, 1)
    expect(offerText(offer, SCREW)).toContain('would turn it into')
    expect(offersFor(w, lines, SCREW, [5000, 0, 0])).toEqual([])
  })
  it('only offers unlocked recipes', () => {
    const w = { ...rods(), recipes: ['Recipe_IronRod_C'] }
    expect(offersFor(w, spareLines(readFlows(w)), SCREW)).toEqual([])
  })
  it('suggests a train instead of a belt for long distances', () => {
    const w = rods()
    const [far] = offersFor(w, spareLines(readFlows(w)), ROD, [3000, 0, 0], Infinity)
    expect(offerText(far, ROD)).toContain('train or truck')
  })
})
describe('belts', () => {
  const ends = [
    place('a', 'Build_ConveyorAttachmentSplitter_C', [0, 0, 0]),
    place('z', 'Build_ConveyorAttachmentMerger_C', [20, 0, 0]),
  ]
  it('joins pieces to one run and finds a detour', () => {
    const w = world({
      places: ends,
      paths: [belt('1', [[0, 0, 1], [0, 60, 1]]), belt('2', [[0, 60, 1], [20, 60, 1], [20, 0, 1]])], // prettier-ignore
      links: [
        ['a', '1'],
        ['1', '2'],
        ['2', 'z'],
      ],
    })
    expect(beltRuns(w)).toMatchObject([{ ids: ['1', '2'], length: 140, direct: 20 }])
    expect(beltAdvice(w).map((a) => a.key)).toEqual(['detour:1'])
  })
  it('leaves straight and short belts alone, but reports an open end', () => {
    const w = world({ places: ends, paths: [belt('1', [[0, 0, 1], [20, 0, 1]])], links: [['a', '1'], ['1', 'z']] }) // prettier-ignore
    expect(beltAdvice(w)).toEqual([])
    expect(beltAdvice({ ...w, links: [['a', '1']] })[0].title).toBe('A belt leads nowhere')
  })
  it('tells a crossing above from one that clips', () => {
    const cross = (z: number) =>
      crossings(beltRuns(world({ paths: [belt('1', [[-10, 0, 1], [10, 0, 1]]), belt('2', [[0, -10, z], [0, 10, z]])] }))) // prettier-ignore
    expect(cross(1)).toMatchObject([{ clash: true }])
    expect(cross(3)).toMatchObject([{ clash: false }])
    expect(cross(20)).toEqual([])
  })
})
describe('power lines', () => {
  const pole = (id: string, x: number, y = 0) => place(id, 'Build_PowerPoleMk1_C', [x, y, 0])
  const wire = (id: string, a: Place, b: Place, sockets = ['P', 'P']) => ({
    id,
    from: { id: a.id, socket: sockets[0], at: a.at, yaw: 0, type: a.type },
    to: { id: b.id, socket: sockets[1], at: b.at, yaw: 0, type: b.type },
  })
  it('finds the longest line of a loop as not needed', () => {
    const [a, b, c] = [pole('a', 0), pole('b', 10), pole('c', 30)]
    const w = world({ places: [a, b, c], wires: [wire('1', a, b), wire('2', b, c), wire('3', a, c)] })
    expect(powerAdvice(w).find((v) => v.key.startsWith('loop'))?.trail).toContain('3')
  })
  it('does not see a loop through a switch', () => {
    const a = pole('a', 0),
      s = place('s', 'Build_PowerSwitch_C', [10, 0, 0], { kind: 'power' }),
      c = pole('c', 20)
    const w = world({
      places: [a, s, c],
      wires: [wire('1', a, s, ['P', 'A']), wire('2', s, c, ['B', 'P']), wire('3', a, c)],
    })
    expect(powerAdvice(w).some((v) => v.key.startsWith('loop'))).toBe(false)
  })
  it('suggests towers for a long row, and lists bare poles', () => {
    const row = Array.from({ length: 10 }, (_, i) => pole('p' + i, i * 30))
    const w = world({ places: row, wires: row.slice(1).map((p, i) => wire('w' + i, row[i], p)) })
    const keys = powerAdvice(w).map((v) => v.key.split(':')[0])
    expect(keys).toContain('row')
    expect(keys).toContain('pole')
  })
})
it('does not ask for a recipe on a pressurizer', () => {
  const w = world({ places: [place('p', 'Build_FrackingSmasher_C', [0, 0, 0])] })
  expect(improve(w).advice).toEqual([])
})
it('reads the sample world as a whole', () => {
  const w = sampleWorld(),
    r = improve(w)
  const ids = new Set([...w.places, ...w.paths, ...(w.wires ?? [])].map((v) => v.id))
  expect(r.advice.some((a) => a.topic === 'problem')).toBe(true)
  expect(new Set(r.advice.map((a) => a.key)).size).toBe(r.advice.length)
  for (const a of r.advice) expect(a.trail.every((id) => ids.has(id))).toBe(true)
  expect(r.machines.well).toBeLessThanOrEqual(r.machines.all)
})
