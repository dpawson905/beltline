import { describe, it, expect } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import { buildRows } from '../scripts/native'
import { stepBatches, guideBatches, requestRows } from '../src/core/nativeRows'
import { blueprintZip, decodeBytes } from '../src/core/rowArchive'
import { INITIAL } from '../src/core/project'
import { plan } from '../src/core/plan'
import { guide } from '../src/core/guide'
import { START_GUIDE } from '../src/core/guideConfig'
import { worldLayout } from '../src/world/layout'
import { parseFile } from '../src/world/parse'
import { selectLayer } from '../src/world/spatial'
import { nominalRate } from '../src/world/data'
const batches = stepBatches(plan(INITIAL).steps)

describe('experimental .sbp row builder', () => {
  it('reopens all five rows of the default line, with matching sidecars, machine settings and wiring', async () => {
    const result = await buildRows(requestRows(batches, 2))
    expect(result.skipped).toEqual([])
    expect(result.rows).toHaveLength(5)
    const files = unzipSync(blueprintZip(result))
    expect(Object.keys(files)).toHaveLength(11)
    expect(strFromU8(files['Build order.txt'])).toContain('In-game placement is unverified')
    for (const [i, r] of result.rows.entries()) {
      const name = r.name + '.sbp'
      expect(files[name + 'cfg'].length).toBeGreaterThan(28)
      const world = parseFile(name, Uint8Array.from(files[name]).buffer)
      expect(world.version).toBe(r.format)
      expect(world.dimensions).toEqual([r.size, r.size, r.size])
      expect(world.cost).toEqual(r.cost)
      expect(r.links).toBeGreaterThan(0)
      const machines = world.places.filter((p) => p.kind === 'machine')
      expect(machines.length).toBe(batches[i].count)
      expect(machines.every((p) => p.recipe === batches[i].recipe)).toBe(true)
      expect(machines[0].clock).toBeCloseTo(batches[i].clock)
      expect(machines.every((p) => !!p.powerCables)).toBe(true)
      expect(world.wires!.length).toBeGreaterThanOrEqual(machines.length)
      expect(nominalRate(machines[0])! * machines.length).toBeCloseTo(Object.values(r.outputs)[0])
      if (r.recipe === 'Recipe_IronPlateReinforced_C') {
        const scene = worldLayout(world)
        expect(scene.lines.filter((l) => l.wire)).toHaveLength(1)
        expect(scene.lifts).toHaveLength(1)
        expect(scene.lifts![0].start - scene.lifts![0].end).toBeCloseTo(4)
        const filters = {
          machines: false,
          foundations: false,
          belt: false,
          pipe: false,
          rail: false,
          height: 'all',
        }
        expect(selectLayer(world, filters).wires?.length).toBe(0)
        expect(selectLayer(world, { ...filters, power: true }).wires?.length).toBe(1)
      }
    }
  })
  it('reports unplaced steps and leaves out overclocked and amplified rows', async () => {
    const x = await buildRows(
      requestRows([...batches, { ...batches[0], clock: 200 }, { ...batches[2], boost: 2 }], 1),
    )
    expect(x.rows).toHaveLength(4)
    expect(x.skipped).toHaveLength(3)
    expect(x.skipped[0].batch.recipe).toBe('Recipe_IronPlateReinforced_C')
    expect(x.skipped[1].reason).toContain('No shards')
    expect(x.skipped[2].reason).toContain('Somersloops')
    expect(strFromU8(unzipSync(blueprintZip(x))['Build order.txt'])).toContain(
      'Build these steps manually',
    )
  })
  it('preserves the separate iron branches, including clocks and Mk.1 belt splits', async () => {
    const g = guide(INITIAL, { ...START_GUIDE, growth: 'up' })
    const x = await buildRows(requestRows(guideBatches(g), 1, { belt: 1, pipe: 1 }))
    expect(x.skipped).toEqual([])
    expect(x.rows.filter((r) => r.roof && r.floor === 2)).toHaveLength(3)
    expect(x.rows.filter((r) => !r.roof).every((r) => r.floor === 1)).toBe(true)
    expect(x.rows.reduce((n, r) => n + r.count * r.repeat, 0)).toBe(10)
    const screw = x.rows.find((r) => r.recipe === 'Recipe_Screw_C')!
    expect(screw.repeat).toBe(2)
    expect(screw.count).toBe(1)
    for (const r of x.rows) {
      const w = parseFile(r.name + '.sbp', decodeBytes(r.main).buffer)
      expect(w.paths.filter((p) => p.kind === 'belt').every((p) => p.capacity === 60)).toBe(true)
    }
  })
  it('accepts only bounded known recipes, with no filesystem inputs', async () => {
    await expect(buildRows({ ...requestRows(batches, 1), path: 'a.sbp' })).rejects.toThrow()
    await expect(buildRows(requestRows([{ ...batches[0], recipe: 'made-up' }], 1))).rejects.toThrow()
    await expect(buildRows(requestRows([{ ...batches[0], count: -1 }], 1))).rejects.toThrow()
    await expect(buildRows(requestRows(Array(81).fill(batches[0]), 1))).rejects.toThrow()
  })
})
