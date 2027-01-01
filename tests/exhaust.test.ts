import { describe, it, expect } from 'vitest'
import { shape, diagnose, type Place, type World } from '../src/world/data'
import { ceiling, buildingVents, proposalVents, ventReport } from '../src/world/exhaust'
import { sampleWorld } from '../src/world/sample'

const type = 'Build_ManufacturerMk1_C'
const p: Place = {
  type,
  id: 'line',
  at: [0, 0, 3],
  kind: 'machine',
  yaw: 0,
  size: shape(type, 'machine'),
  clock: 100,
  boost: 1,
}
const world: World = {
  name: 'Test',
  source: 'save',
  places: [p],
  paths: [],
  links: [],
  bases: [[-8, 8, 22, 0, 1]],
}

describe('chimney and vent checks', () => {
  it('checks both furnace and funnel on the belt-fed biomass burner', () => {
    const burner = { ...p, type: 'Build_GeneratorBiomass_Automated_C' }
    expect(buildingVents(burner)).toHaveLength(2)
    expect(
      ventReport({ ...world, places: [burner], bases: [[0, -4, 7, 0, 1]] }).get(p.id)?.blocked?.at[1],
    ).toBeCloseTo(-1.12)
  })
  it('flags an offset outlet under a deck while leaving the center free', () => {
    const r = ventReport(world)
    expect(r.get(p.id)?.blocked?.at).toEqual([-5.79, 4.99, 15.77])
    expect(diagnose(world).find((i) => i.code === 'roof')).toMatchObject({
      id: 'line',
      evidence: 'possible',
    })
    expect(ventReport({ ...world, bases: [[0, 0, 22, 0]] }).get(p.id)?.blocked).toBeUndefined()
  })
  it('uses yaw, height, each covering slab and only the nearest overhead floor', () => {
    const at = buildingVents({ ...p, yaw: Math.PI / 2 })[0]
    expect(at[0]).toBeCloseTo(-4.99)
    expect(at[1]).toBeCloseTo(-5.79)
    expect(
      ceiling(
        [
          [-8, -8, 24, 0],
          [-8, -8, 10, 0],
          [-8, -8, 19, 0],
        ],
        at,
      )?.[2],
    ).toBe(19)
    expect(ceiling([[0, 0, 20, Math.PI / 4]], [-5.5, 0, 0])).toBeDefined()
    expect(ceiling([[0, 0, 20, Math.PI / 4]], [-3.9, 3.9, 0])).toBeUndefined()
  })
  it('works with a rotated proposal and the default constructor exception', () => {
    const [v] = proposalVents({ machine: type, key: 'test', id: '1', x: 0, y: 3, z: 0, yaw: 0 })
    expect(v[0]).toBeCloseTo(5.99)
    expect(v[1]).toBeCloseTo(5.79)
    const sample = sampleWorld()
    const c = sample.places.find((p) => p.type.startsWith('Build_Constructor'))!
    const w = {
      ...world,
      places: [c],
      bases: [[c.at[0], c.at[1], c.at[2] + 12, 0] as World['bases'][0]],
    }
    expect(ventReport(w).has(c.id)).toBe(false)
    expect(ventReport(w, 'all').get(c.id)?.blocked).toBeDefined()
    expect(ventReport(sample).size).toBe(11)
  })
})
