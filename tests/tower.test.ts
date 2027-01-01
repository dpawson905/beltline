import { describe, it, expect } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import { buildTower } from '../scripts/native'
import { towerZip } from '../src/core/rowArchive'
import { plan } from '../src/core/plan'
import { stepBatches, guideBatches } from '../src/core/nativeRows'
import { DEFAULT_ITEM, IRON_ORE } from '../src/core/catalog'
import { towerRoute, checkTower, supportsTower, supportsStarter, towerOption } from '../src/core/tower'
import { INITIAL } from '../src/core/project'
import { examplePlan } from '../src/core/examples'
import { guide } from '../src/core/guide'
import { parseFile } from '../src/world/parse'
import { blueprintTemplate, siteGeometry } from '../src/world/blueprintSite'
import { towerLayout } from '../src/world/towerLayout'
import { placeTemplate, rotate } from '../src/world/site'
import { landing, floorPreview, siteLevels, iconFor } from '../src/world/siteFloor'
import { ventReport } from '../src/world/exhaust'
import type { World } from '../src/world/data'

const empty: World = { name: 'Test', source: 'sample', places: [], links: [], bases: [], paths: [] }

describe('Single-blueprint iron towers', () => {
  it('opens the exact three-output starter, follows six lifts and checks all four external belt ends', async () => {
    const batches = guideBatches(guide(examplePlan('split')))
    expect(supportsStarter(batches)).toBe(true)
    expect(towerOption(batches, 'manifold')).toBe('starter')
    const file = await buildTower('starter')
    const files = unzipSync(towerZip(file))
    const { full, flows } = towerLayout(file, 0)
    expect(full.places.filter((p) => p.kind === 'machine')).toHaveLength(10)
    expect(full.wires).toHaveLength(17)
    expect(full.bases).toHaveLength(65)
    const t = blueprintTemplate(JSON.parse(JSON.stringify(siteGeometry(full))), 'vents')
    expect(t.internal).toBe(0)
    expect(t.terminals?.map((p) => [p.item, p.rate])).toEqual([
      [IRON_ORE, 60],
      ['Desc_IronPlate_C', 13.333],
      ['Desc_IronRod_C', 20],
      ['Desc_IronScrew_C', 80],
    ])
    expect(towerLayout(file, 2).layout.lifts?.filter((l) => l.clipStart && l.clipEnd)).toHaveLength(2)
    expect(
      towerLayout(file, 3)
        .world.places.filter((p) => p.recipe)
        .map((p) => p.type),
    ).toEqual(Array(3).fill('Build_SmelterMk1_C'))
    expect(full.paths.filter((p) => p.lift).map((p) => Math.round(flows.get(p.id)!.rate))).toEqual([
      60, 20, 20, 20, 20, 20,
    ])
    const fast = full.paths.find((p) => p.capacity === 120)
    expect(fast && flows.get(fast.id)!.rate).toBeCloseTo(80)
    const plan = strFromU8(files['F1.svg'])
    for (const label of ['Screws', 'Plates', 'Rods', 'Ore']) expect(plan).toContain('>' + label + '<')
    expect(strFromU8(files['Connect the tower.txt'])).toContain('80 screws/min')
    const cable = structuredClone(full)
    cable.bases[55] = [16, 0, 24.5, 0, 1]
    expect(() => checkTower(cable, 'starter')).toThrow('validation failed')
    fast!.capacity = 60
    expect(() => checkTower(full, 'starter')).toThrow('under-capacity belt')
  })
  it('keeps three dedicated smelters for the first upgrade', async () => {
    expect(towerOption(guideBatches(guide(examplePlan('upgrade'))), 'balanced')).toBe('dedicated')
    const file = await buildTower('dedicated')
    const roof = towerLayout(file, 3)
    expect(
      roof.world.places
        .filter((p) => p.recipe)
        .map((p) => p.clock)
        .sort(),
    ).toEqual([50, 75, 75])
    const { route } = towerRoute(roof.full, 'dedicated')
    expect(route.lifts.map((p) => p.rate)).toEqual([60, 45, 15, 30, 15])
    expect(route.machines).toHaveLength(9)
    expect(route.runs.find((l) => l.to === 'output')?.rate).toBe(5)
    expect(strFromU8(unzipSync(towerZip(file))['Connect the tower.txt'])).toContain(
      'Right smelter at 50%',
    )
  })
  it('offers an alternative when the whole recipe chain matches', () => {
    expect(supportsTower(stepBatches(plan(INITIAL).steps))).toBe(true)
    expect(supportsTower(stepBatches(plan({ ...INITIAL, rate: 4.5 }).steps))).toBe(false)
    expect(
      supportsTower(
        stepBatches(plan({ ...INITIAL, overrides: { Desc_IronPlate_C: 'external' } }).steps),
      ),
    ).toBe(false)
    for (const id of ['compact', 'upgrade', 'split'])
      expect(supportsTower(guideBatches(guide(examplePlan(id))))).toBe(id !== 'split')
  })
  for (const distribution of ['balanced', 'manifold'] as const) {
    it(
      'traces the ' +
        distribution +
        ' .sbp, reopens every floor and exposes the external power connection',
      async () => {
        const t = await buildTower(distribution)
        const files = unzipSync(towerZip(t))
        expect(files[t.name + '.sbpcfg'].length).toBeGreaterThan(28)
        expect(strFromU8(files['Connect the tower.txt'])).toContain('In-game placement is unverified')
        const w = parseFile(t.name + '.sbp', Uint8Array.from(files[t.name + '.sbp']).buffer)
        const flows = checkTower(w, distribution)
        const { route } = towerRoute(w, distribution)
        expect(route.decks.map((d) => d.holes?.length)).toEqual([0, 6, 4])
        expect(route.runs.find((l) => l.from === 'input')?.points).toEqual([
          [0, 1, -20],
          [0, 1, -16],
        ])
        expect(route.runs.find((l) => l.to === 'output')?.points).toEqual([
          [-7, 1, -5],
          [-7, 1, -20],
        ])
        expect(route.decks[0].poles?.filter((p) => p.feed)).toHaveLength(1)
        expect(strFromU8(files['F3.svg'])).toContain('Open · no foundation')
        expect(strFromU8(files['Coordinates.csv'])).toContain('Connect external power here')
        expect(w.links).toHaveLength(t.links)
        expect(w.paths.filter((p) => p.lift)).toHaveLength(5)
        expect(w.bases).toHaveLength(65)
        expect(w.wires).toHaveLength(15)
        expect(w.cost).toEqual(t.cost)
        expect([...ventReport(w).values()].map((v) => !!v.blocked)).toEqual([false, false])
        const through = w.paths.filter((p) => p.lift).map((p) => flows.get(p.id))
        expect(through).toEqual([
          { item: IRON_ORE, rate: 60 },
          { item: 'Desc_IronIngot_C', rate: 45 },
          { item: 'Desc_IronIngot_C', rate: 15 },
          { item: 'Desc_IronPlate_C', rate: 30 },
          { item: 'Desc_IronRod_C', rate: 15 },
        ])
        expect(flows.get(w.paths.at(-1)!.id)).toEqual({ item: DEFAULT_ITEM, rate: 5 })
        const model = towerLayout(t, 0)
        expect(model.layout.lines.filter((l) => !l.wire).every((l) => l.rate > 0 && !l.still)).toBe(true)
        expect(model.pole.powerCables).toBe(3)
        for (const j of route.fittings) {
          const part = model.layout.machines.find((m) => m.id === j.id)!
          expect(Math.cos(part.yaw! + Math.PI / 2 + (j.heading * Math.PI) / 180)).toBeCloseTo(1)
        }
        for (const [f, n] of [
          [1, 3],
          [2, 3],
          [3, 2],
        ]) {
          const view = towerLayout(t, f)
          expect(view.world.places.filter((p) => p.recipe)).toHaveLength(n)
          expect(view.layout.lifts).toHaveLength(f === 2 ? 5 : 3)
          expect(view.layout.slabs?.every((s) => s.y === 1)).toBe(true)
        }
        const obstructed = structuredClone(w)
        obstructed.bases[0] = [0, -16, 12.5, 0, 1]
        expect(() => checkTower(obstructed, distribution)).toThrow('shaft')
        w.links.shift()
        expect(() => checkTower(w, distribution)).toThrow('validation failed')
      },
    )
  }
  it('places the same saved geometry in all rotations and warns about roof conflicts', async () => {
    const { full } = towerLayout(await buildTower('balanced'), 0)
    const bp = siteGeometry(full)
    expect(bp.cost).toEqual(full.cost)
    expect(
      siteGeometry({ ...full, cost: { Desc_IronPlate_C: 2, extra: 1, Desc_Invalid_C: -3 } }).cost,
    ).toEqual({ Desc_IronPlate_C: 2 })
    expect(bp.places.some((m) => m.recipe)).toBe(true)
    expect(bp.places.every((m) => !m.input && !m.output && !m.label)).toBe(true)
    expect(() => siteGeometry({ ...full, source: 'save' })).toThrow('blueprint')
    const template = blueprintTemplate(JSON.parse(JSON.stringify(bp)), 'vents')
    for (let turn = 0; turn < 4; turn++) {
      const pin = { x: -200, y: 160, z: 39, turn }
      const p = placeTemplate(template, pin, empty)
      const [a, b] = rotate(16, -4, turn),
        [c, d] = rotate(9, -4, turn)
      expect(p.terminals).toEqual([
        { x: pin.x + a, y: pin.y + b, z: 40, entry: true, item: IRON_ORE, rate: 60 },
        { x: pin.x + c, y: pin.y + d, z: 40, entry: false, item: DEFAULT_ITEM, rate: 5 },
      ])
      expect(p.tiles).toHaveLength(25)
      expect(p.floorCount).toBe(3)
      expect(p.layout.slabs).toHaveLength(65)
      expect(p.layout.lifts).toHaveLength(5)
      expect(p.exhaust).toBe(0)
      expect(siteLevels(p)).toEqual([39, 51, 63])
      const top = floorPreview(p, 3)
      expect(top.terminals).toHaveLength(0)
      expect(top.layout.lifts).toHaveLength(3)
      expect(top.layout.machines.map(iconFor).filter(Boolean)).toEqual([
        'Desc_IronIngot_C',
        'Desc_IronIngot_C',
      ])
      const at = landing(p, 3)
      expect(at.deck).toBe(63)
      expect(top.tiles).toContainEqual({ x: at.x, y: at.y })
      const roof = p.layout.machines.find((m) => m.machine.includes('Smelter'))!
      expect(
        placeTemplate(template, pin, { ...empty, bases: [[roof.x, roof.z, 94, 0, 1]] }).exhaust,
      ).toBe(1)
    }
    expect(blueprintTemplate(bp, 'all').internal).toBeGreaterThan(0)
  })
})
