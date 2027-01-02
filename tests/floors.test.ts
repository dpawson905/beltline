import { describe, expect, it } from 'vitest'
import type { Path, Place, World } from '../src/world/data'
import { directions } from '../src/world/directions'
import { findStacks, onlyFloor, stateOf } from '../src/world/floors'
import { panels } from '../src/world/shell'

const place = (id: string, x: number, y: number, z: number, more: Partial<Place> = {}): Place => ({
  id,
  type: 'Build_ConstructorMk1_C',
  kind: 'machine',
  at: [x, y, z],
  yaw: 0,
  size: [8, 10, 8],
  clock: 100,
  boost: 1,
  ...more,
})
const world = (places: Place[], more: Partial<World> = {}): World => ({
  source: 'save',
  name: 'Test',
  places,
  paths: [],
  bases: [],
  links: [],
  ...more,
})
const belt = (id: string, points: Path['points'], more: Partial<Path> = {}): Path => ({
  id,
  kind: 'belt',
  type: 'Build_ConveyorBeltMk1_C',
  points,
  ...more,
})

describe('floors', () => {
  const lift = belt('lift', [
    [6, 0, 1],
    [6, 0, 17],
  ])
  const w = world(
    [
      place('a', 0, 0, 0),
      place('b', 12, 0, 0.5),
      place('c', 2, 0, 16, { paused: true }),
      place('split', 6, 4, 17, { kind: 'logistics', size: [4, 4, 2] }),
      place('far', 400, 0, 0),
    ],
    { paths: [lift, belt('away', [[300, 0, 0], [310, 0, 0]])] }, // prettier-ignore
  )
  it('splits a stacked building, and leaves single floors alone', () => {
    const [s, ...rest] = findStacks(w)
    expect(rest).toEqual([])
    expect(s.floors.map((f) => f.machines.map((p) => p.id))).toEqual([['a', 'b'], ['c']])
    expect(s.floors[1].world.places.map((p) => p.id)).toEqual(['c', 'split'])
    expect(s.covered.has('a')).toBe(true)
    expect(s.covered.has('c')).toBe(false)
    expect(findStacks(world([place('a', 0, 0, 0), place('b', 40, 0, 16)]))).toEqual([])
  })
  it('shows a lift on every floor it reaches, and keeps the rest of the world', () => {
    const [s] = findStacks(w)
    for (const i of [0, 1]) expect(onlyFloor(w, s, i).paths.map((p) => p.id)).toEqual(['lift', 'away'])
    expect(onlyFloor(w, s, 0).places.map((p) => p.id)).toEqual(['a', 'b', 'far'])
  })
  it('judges by the number it shows', () => {
    expect(stateOf(place('a', 0, 0, 0, { efficiency: 94.6 }))).toBe('works')
    expect(stateOf(place('a', 0, 0, 0, { efficiency: 70 }))).toBe('slow')
    expect(stateOf(place('a', 0, 0, 0, { efficiency: 99, paused: true }))).toBe('held')
    expect(stateOf(place('a', 0, 0, 0))).toBe('unknown')
  })
})

describe('directions', () => {
  it('turns lifts that run backwards', () => {
    const points: Path['points'] = [[0, 0, 0], [0, 0, 8]] // prettier-ignore
    const back = belt('b', points, { lift: { input: 0, output: 0, reversed: true } })
    expect(directions(world([], { paths: [back] }))[0].points).toEqual(points.toReversed())
  })
  it('follows pipes away from the pump, and skips those fed from both ends', () => {
    const pipe = (id: string, a: number, b: number) =>
      belt(id, [[a, 0, 0], [b, 0, 0]], { kind: 'pipe', type: 'Build_Pipeline_C' }) // prettier-ignore
    const pump = place('pump', 0, 0, 0),
      user = place('user', 30, 0, 0)
    const net = (makers: string[], joins: [string, string][]) => [
      { makers, users: ['user'], pipes: [], joins },
    ]
    const one = world([pump, user], {
      paths: [pipe('p', 10, 0), pipe('q', 10, 30)],
      nets: net(['pump'], [['pump', 'p'], ['p', 'q'], ['q', 'user']]), // prettier-ignore
    })
    expect(directions(one).map((d) => d.points[0][0])).toEqual([0, 10])
    const both = world([pump, place('other', 10, 0, 0)], {
      paths: [pipe('p', 0, 10)],
      nets: net(['pump', 'other'], [['pump', 'p'], ['p', 'other']]), // prettier-ignore
    })
    expect(directions(both)).toEqual([])
  })
})

describe('the building around the machines', () => {
  const origin = { x: 100, y: 0, z: 0 }
  const quarter = [0, 0, Math.SQRT1_2, Math.SQRT1_2]
  it('stands walls on their lower edge, and turns beams upright', () => {
    const [wall, beam] = panels(
      world([], {
        shell: [
          { type: 'Build_CCWall4x8_C', parts: [[104, 0, 2, ...quarter, 0, 0, 0]] },
          {
            type: 'Build_Beam_Painted_C',
            parts: [[100, 0, 0, Math.SQRT1_2, 0, Math.SQRT1_2, 0, 6, 0, 0]],
          },
        ],
      }),
      origin,
    )
    expect(wall).toMatchObject({ shape: 'box', size: [0.3, 8, 4] })
    wall.at.forEach((n, i) => expect(n).toBeCloseTo([4, 6, 0][i]))
    beam.at.forEach((n, i) => expect(n).toBeCloseTo([0, 3, 0][i]))
  })
  it('bends curved glass around its own middle', () => {
    const [glass] = panels(
      world([], {
        shell: [{ type: 'Build_GlassCurved', parts: [[100, 0, 0, 0, 0, 0, 1, 12.5664, 8, 8]] }],
      }),
      origin,
    )
    expect(glass).toMatchObject({ shape: 'arc', look: 'glass', radius: 8, at: [-8, 4, 0] })
    expect(glass.sweep).toBeCloseTo(Math.PI / 2, 3)
  })
})
