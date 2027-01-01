import { describe, expect, it } from 'vitest'
import { OrthographicCamera, Vector3 } from 'three'
import { plan } from '../src/core/plan'
import { INITIAL } from '../src/core/project'
import { ROUTING } from '../src/core/routing'
import { plannerRoute } from '../src/core/plannerRoute'
import { flatLayout } from '../src/scene/flatLayout'
import { routeLayout, spreadFloors } from '../src/scene/routeLayout'
import { directShadows, deckContacts } from '../src/scene/shadows'
import { foundationGrid } from '../src/scene/grid'

describe('3D foundation grid and stacked shading', () => {
  it('covers the flat layout with exact 8 m tiles and parallel projected edges', () => {
    const compact = flatLayout(plan(INITIAL))
    const { pitch, x, z, columns, rows } = foundationGrid(compact)
    expect(columns * rows).toBe(compact.slabs!.length)
    expect(pitch).toBe(8)
    expect(compact.width / columns).toBeCloseTo(compact.depth / rows)
    expect(compact.width / columns).toBeCloseTo(pitch)
    const camera = new OrthographicCamera(-27, 27, 21, -21, 0.01, 400)
    for (const angle of [0, 0.4, 0.785, 1.25, 2.6])
      for (const elevation of [0.05, 0.25, 0.615, 1.3, Math.PI / 2]) {
        const h = 100 * Math.cos(elevation)
        camera.position.set(h * Math.sin(angle), 100 * Math.sin(elevation), h * Math.cos(angle))
        camera.lookAt(0, 0, 0)
        camera.updateMatrixWorld()
        const tile = (i: number, j: number) =>
          new Vector3(x + i * pitch, 0, z + j * pitch).project(camera)
        const width = tile(1, 0).sub(tile(0, 0)),
          depth = tile(0, 1).sub(tile(0, 0))
        const same = (a: Vector3, b: Vector3) => expect(a.distanceTo(b)).toBeLessThan(1e-8)
        same(width, tile(columns, rows).sub(tile(columns - 1, rows)))
        same(depth, tile(columns, rows).sub(tile(columns, rows - 1)))
        same(
          tile(columns, rows),
          tile(0, 0).addScaledVector(width, columns).addScaledVector(depth, rows),
        )
      }
  })
  for (const rate of [5, 6])
    it('anchors every slab to the same corner across all ' + rate + '/min decks', () => {
      const project = { ...INITIAL, rate, route: ROUTING }
      const route = plannerRoute(project, plan(project)).route!
      for (let i = 0; i <= route.decks.length; i++) {
        const scene = routeLayout(route, 3, i)
        const grid = foundationGrid(scene)
        expect(grid.pitch).toBe(8)
        expect(grid.y).toBe(0)
        for (const slab of scene.slabs!) {
          expect((slab.x - slab.w / 2 - grid.x) % grid.pitch).toBeCloseTo(0)
          expect((slab.z - slab.d / 2 - grid.z) % grid.pitch).toBeCloseTo(0)
        }
        expect(directShadows(scene)).toBe(false)
      }
    })
  it('does not put shadows on the floor below, outside tiles or into a shaft', () => {
    const scene = routeLayout(plannerRoute(INITIAL, plan(INITIAL), ROUTING).route!, 3)
    scene.slabs = [
      { x: 0, y: 12, z: 0, w: 8, d: 8 },
      { x: 0, y: 0, z: 0, w: 8, d: 8 },
    ]
    scene.fittings = []
    const machine = scene.machines.find((m) => m.machine.includes('Constructor'))!
    scene.machines = [{ ...machine, y: 12, x: 2, z: 1, yaw: Math.PI / 2 }]
    const { corners } = deckContacts(scene)
    expect(corners.length).toBe(12)
    for (let i = 0; i < corners.length; i += 3) {
      expect(Math.abs(corners[i])).toBeLessThanOrEqual(4)
      expect(Math.abs(corners[i + 2])).toBeLessThanOrEqual(4)
      expect(corners[i + 1]).toBeCloseTo(12.034)
    }
    scene.slabs.shift()
    expect(deckContacts(scene).corners).toHaveLength(0)
  })
})

it('spreads only the preview while keeping all lift heads, junctions and contacts attached', () => {
  const p = { ...INITIAL, rate: 6, route: ROUTING }
  const r = plannerRoute(p, plan(p)).route!
  const actual = routeLayout(r, 3)
  const preview = spreadFloors(actual)
  expect(actual.height).toBeLessThan(preview.height)
  expect(foundationGrid(preview)).toEqual(foundationGrid(actual))
  expect(actual).toEqual(routeLayout(r, 3))
  expect(deckContacts(actual).uv).toEqual(deckContacts(preview).uv)
  expect(directShadows(preview)).toBe(false)
  for (const part of [...preview.fittings!, ...preview.lifts!]) {
    const input = 'start' in part ? part.start : part.y,
      output = 'end' in part ? part.end : part.y
    for (const link of preview.lines) {
      if (link.from === part.id) expect(link.points[0]).toEqual([part.x, output, part.z])
      if (link.to === part.id) expect(link.points.at(-1)).toEqual([part.x, input, part.z])
    }
    if ('bridge' in part && part.bridge) expect(Math.abs(input - output)).toEqual(4)
  }
  const single = routeLayout(r, 3, 1)
  expect(spreadFloors(single)).toBe(single)
})
