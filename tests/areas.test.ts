import { describe, it, expect } from 'vitest'
import { areaBalance, areaWorld, rectangle, rebuildArea } from '../src/world/areas'
import { sampleWorld } from '../src/world/sample'
import { DEFAULT_ITEM } from '../src/core/catalog'
import { INITIAL } from '../src/core/project'
import { guideDrawing } from '../src/core/guideRoute'

describe('focused factories', () => {
  const box = rectangle({ x: 0, y: 0 }, { x: -120, y: -60 }, 'Iron factory')
  it('isolates the west factory and preserves net material, not gross totals', () => {
    const world = sampleWorld()
    const copy = structuredClone(world)
    const s = areaWorld(world, box)
    expect(s.places.length).toBeLessThan(world.places.length)
    const report = areaBalance(s)
    expect(report.unrated).toBe(3)
    expect(report.active).toBe(8)
    expect(report.targets[0]).toBe(DEFAULT_ITEM)
    expect(report.outputs.Desc_IronPlate_C).toBe(10)
    expect(report.inputs.Desc_IronScrew_C).toBe(20)
    const { g, project } = rebuildArea(report, INITIAL, box.name, DEFAULT_ITEM, 5)
    expect(g.active.count).toBe(9)
    expect(guideDrawing(project, g).mode).toBe('reinforced')
    expect(project.guide?.growth).toBe('up')
    expect(world).toEqual(copy)
    const all = rebuildArea(report, INITIAL, box.name, DEFAULT_ITEM, 5, true)
    for (const [id, v] of Object.entries(report.outputs))
      expect(all.g.active.outputs[id]).toBeCloseTo(v, 5)
    expect(() => rebuildArea(report, INITIAL, box.name, 'unknown', 1)).toThrow()
  })
  it('clips crossing paths without drawing across sections outside the selected region', () => {
    const world = sampleWorld()
    world.paths = [
      {
        kind: 'belt',
        type: 'belt',
        id: '1',
        points: [
          [-140, -55, 0],
          [20, -55, 16],
          [20, -40, 16],
          [-20, -40, 16],
        ],
      },
    ]
    const cut = areaWorld(world, box).paths
    expect(cut).toHaveLength(2)
    expect(cut[0].points).toEqual([
      [-120, -55, 2],
      [0, -55, 14],
    ])
    expect(cut[1].points).toEqual([
      [0, -40, 16],
      [-20, -40, 16],
    ])
  })
})
