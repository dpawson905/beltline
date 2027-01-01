import { describe, expect, it } from 'vitest'
import { DEFAULT_ITEM, IRON_ORE } from '../src/core/catalog'
import { INITIAL, readProject } from '../src/core/project'
import { encodeProposal, decodeProposal } from '../src/core/share'
import { examplePlan } from '../src/core/examples'
import { guide } from '../src/core/guide'
import { type World, type Place } from '../src/world/data'
import { type ResourceNode } from '../src/world/land'
import { initialPin, rotate, siteTemplate, turnPin, placeTemplate } from '../src/world/site'
import { projectAtNode, resourceTotals, surveyNodes } from '../src/world/resources'

const n: ResourceNode = {
  id: 'test-iron',
  kind: 'node',
  item: IRON_ORE,
  purity: 1,
  x: 3.95,
  y: 0.12,
  z: 2.15,
}
const w: World = { name: 'Sample', source: 'save', bases: [], places: [], paths: [], links: [] }

describe('resource survey', () => {
  it('counts a near miner once, ignores different types and compares clocks and tiers', () => {
    const miner: Place = {
      id: 'mine',
      kind: 'machine',
      type: 'Build_MinerMk2_C',
      clock: 150,
      yaw: 0,
      at: [4, 0, 3],
      boost: 1,
      size: [6, 14, 18],
    }
    const nodes = [n, { ...n, id: 'other', x: 8, purity: 2 }, { ...n, id: 'other2', y: 18, purity: 0.5 }]
    const rows = surveyNodes(
      { ...w, places: [miner, { ...miner, id: 'oil', type: 'Build_OilPump_C', at: [8, 0, 0] }] },
      nodes,
      1,
      { x: 8, y: 0 },
    )
    expect(rows[0].node.id).toBe('other')
    expect(rows[1].extractor?.id).toBe('mine')
    expect(resourceTotals(rows)).toMatchObject([
      { item: IRON_ORE, nominal: 210, spare: 150, installed: 180, tapped: 1, count: 3 },
    ])
    expect(
      resourceTotals(surveyNodes({ ...w, places: [{ ...miner, paused: true }] }, nodes, 2))[0],
    ).toMatchObject({ nominal: 420, spare: 300, installed: 0 })
    expect(
      resourceTotals(surveyNodes({ ...w, places: [{ ...miner, at: [4, 0, 100] }] }, nodes))[0].tapped,
    ).toBe(0)
  })
  it('preserves a node locally but excludes its ID from a shared plan', () => {
    const p = projectAtNode(n)
    expect(readProject(p).guide?.nodeId).toBe(n.id)
    expect(guide(p).branches.map((b) => b.raw)).toEqual([20, 20, 20])
    expect(decodeProposal(encodeProposal(p)).project.guide?.nodeId).toBeUndefined()
    expect(() => projectAtNode({ ...n, item: 'Desc_Water_C', kind: 'well' })).toThrow()
    const copper = projectAtNode({ ...n, purity: 2, item: 'Desc_OreCopper_C' }, 2, INITIAL)
    expect(copper.product).toBe('Desc_Wire_C')
    expect(guide(copper).branches.map((b) => b.raw)).toEqual([80, 80, 80])
  })
  for (const key of ['plates4', 'split4', 'upgrade4'])
    it('anchors ' + key + ' on an iron node without adding a miner to the pad', () => {
      const p = examplePlan(key)
      const shape = siteTemplate(p, 0, undefined, key !== 'plates4')
      expect(shape.feed).toEqual({ miner: 'Build_MinerMk1_C', rate: 60, belt: 2 })
      expect([shape.nx, shape.ny]).toEqual([4, 4])
      const loose = placeTemplate(shape, { x: 4, y: 4, z: 1, turn: 0 }, w)
      expect(loose.layout.machines.some((m) => m.id === 'mine')).toBe(false)
      expect(loose.terminals!.find((t) => t.entry)).toMatchObject({
        item: IRON_ORE,
        x: 0,
        y: 14,
        z: 2,
        rate: 60,
      })
      expect(loose.terminals!.filter((t) => !t.entry)).toHaveLength(key === 'split4' ? 3 : 1)
      expect(loose.layout.lines.find((l) => l.to === 'ore-up')?.points[0]).toEqual([0, 2, 14])
      let pin = initialPin({ ...n, known: true }, 0, n, shape)
      for (let turn = 0; turn < 4; turn++) {
        const anchored = placeTemplate(shape, { ...pin, z: 28 }, w)
        expect(anchored.locked).toBe(true)
        expect(anchored.tiles).toHaveLength(16)
        expect(anchored.terminals!.some((t) => t.entry)).toBe(false)
        if (key === 'split4') {
          const [dx, dy] = rotate(28, 5.5, turn)
          expect(anchored.terminals!.find((t) => t.item === 'Desc_IronScrew_C')).toEqual({
            entry: false,
            item: 'Desc_IronScrew_C',
            rate: 80,
            x: pin.x + dx,
            y: pin.y + dy,
            z: 29,
          })
        }
        expect(anchored.layout.machines.filter((m) => m.id === 'mine')).toHaveLength(1)
        const step = anchored.layout.lifts?.find((l) => l.id === 'mine-grade')!
        const incoming = anchored.layout.lines.find((l) => l.from === 'mine')!
        const outgoing = anchored.layout.lines.find((l) => l.from === step.id)!
        expect(incoming.to).toBe(step.id)
        expect(outgoing.to).toBe('ore-up')
        const shaft = anchored.layout.lifts!.find((l) => l.id === 'ore-up')!
        expect(outgoing.points.at(-1)).toEqual([shaft.x, shaft.start, shaft.z])
        expect(outgoing.points[0]).toEqual([step.x, step.end, step.z])
        const [forward] = rotate(shaft.x - step.x, shaft.z - step.z, (4 - turn) % 4)
        expect(forward).toBeGreaterThanOrEqual(6)
        pin = turnPin(pin, shape)
      }
    })
  for (const kind of ['standard', 'three-way', 'upgraded'] as const)
    it(
      'leaves the ' + kind + ' miner at grade, on all turns, including an additional input lift',
      () => {
        const p = projectAtNode(n)
        if (kind === 'upgraded')
          p.guide = {
            ...p.guide!,
            goals: [{ item: DEFAULT_ITEM, rate: 5 }],
            reserve: { Desc_IronRod_C: 0 },
          }
        const shape = siteTemplate(p, 0, undefined, kind !== 'standard')
        let pin = initialPin({ ...n, known: true }, 0, n, shape)
        for (let turn = 0; turn < 4; turn++) {
          const high = placeTemplate(shape, { ...pin, z: 17 }, w)
          expect(high.feedLiftMeters).toBe(15)
          const lift = high.layout.lifts!.find((l) => l.id === 'mine-grade')!
          expect(lift.end).toBe(18)
          expect(lift.start).toBe(3)
          const [dx, dy] = rotate(8, 0, turn)
          const feed = high.layout.lines.find((l) => l.from === 'mine')!
          expect(feed.item).toBe(IRON_ORE)
          expect(feed.points[0]).toEqual([n.x + dx, n.z + 1, n.y + dy])
          expect(feed.points.at(-1)).toEqual([lift.x, lift.start, lift.z])
          expect(high.layout.lines.find((l) => l.from === lift.id)!.points[0]).toEqual([
            lift.x,
            lift.end,
            lift.z,
          ])
          expect(
            high.layout.lines
              .filter((l) => l.item !== IRON_ORE)
              .every((l) => l.points.every((pt) => pt[1] >= 18)),
          ).toBe(true)
          expect(placeTemplate(shape, { ...pin, z: 4 }, w).feedLiftMeters).toBeUndefined()
          pin = turnPin(pin, shape)
        }
      },
    )
})
