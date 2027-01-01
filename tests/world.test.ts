import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { diagnose, neighborhood, summarize, type World } from '../src/world/data'
import { sampleWorld } from '../src/world/sample'
import { flagValue, parseFile } from '../src/world/parse'
import { compareWorlds } from '../src/world/compare'
import { selectLayer, elevations, bounds } from '../src/world/spatial'
import {
  coverage,
  gridPitch,
  scaleBar,
  elevation,
  explored,
  pointer,
  snap,
  visibleNodes,
  worldIndex,
  type Atlas,
  type ResourceNode,
} from '../src/world/land'
import { ironFeed, initialPin, placeTemplate, rotate, siteTemplate, turnPin } from '../src/world/site'
import { screenSites } from '../src/world/screen'
import { INITIAL } from '../src/core/project'
import { IRON_ORE } from '../src/core/catalog'
import { ROUTING } from '../src/core/routing'

it('keeps map scale bars physically accurate and the grid on 8 meter foundations at every zoom', () => {
  for (let step = -80; step <= 36; step++) {
    const pixels = 1.2 ** step
    const pitch = gridPitch(pixels),
      width = scaleBar(pixels) * pixels
    expect(pitch % 8).toBe(0)
    expect(pitch * pixels).toBeGreaterThanOrEqual(8)
    if (pitch > 8) expect(pitch * pixels).toBeLessThan(80)
    expect(width).toBeGreaterThanOrEqual(52)
    expect(width).toBeLessThanOrEqual(130)
  }
  expect(gridPitch(1)).toBe(8)
  expect(gridPitch(0.99)).toBe(80)
  expect(scaleBar(2.67)).toBe(20)
})

const node: ResourceNode = { id: '1', x: 4.1, y: -5.9, z: 0, kind: 'node', item: IRON_ORE, purity: 1 }
const atlas: Atlas = {
  left: -128,
  top: -128,
  width: 256,
  size: 64,
  peak: 475,
  nodes: [node],
  heights: new Int16Array(64 * 64),
}
const empty: World = {
  source: 'save',
  name: 'QA',
  bases: [],
  places: [],
  paths: [],
  links: [],
  fog: new Uint8Array(64 * 64).fill(255),
}
describe('explored world and grid', () => {
  it('accounts for the actual iron node under a proposed miner, including clock and belt limits', () => {
    const t = siteTemplate(INITIAL)
    expect(ironFeed(t.feed, 0.5)).toMatchObject({
      supply: 30,
      rate: 60,
      shards: 2,
      clock: 200,
      warning: false,
    })
    expect(ironFeed(t.feed, 1)).toMatchObject({ supply: 60, rate: 60, clock: 100, warning: false })
    expect(ironFeed(t.feed, 2)).toMatchObject({ supply: 120, rate: 60, clock: 50, warning: false })
    expect(ironFeed({ ...t.feed!, rate: 90 }, 0.5)?.text).toContain('faster miner')
    expect(ironFeed({ ...t.feed!, rate: 70, belt: 1 }, 1)?.text).toContain('Mk.2')
    expect(ironFeed(undefined, 1)).toBeUndefined()
  })
  it('uses integer and negative world coordinates with 8 m centers', () => {
    expect(snap(12.2)).toBe(16)
    expect(snap(-12.2)).toBe(-16)
    expect(worldIndex(atlas, -128, -128)).toBe(0)
    expect(worldIndex(atlas, 128, 10)).toBe(-1)
    expect(elevation(atlas, -129, 10)).toBeUndefined()
    expect(rotate(3, 5, 1)).toEqual([-5, 3])
    expect(rotate(3, 5, 3)).toEqual([5, -3])
  })
  it('isolates hidden pixels, heights, nodes and survey candidates including when the mask is absent', () => {
    expect(visibleNodes(atlas, IRON_ORE, undefined, true)).toEqual([])
    expect(visibleNodes(atlas, 'all', undefined, false)).toHaveLength(1)
    const fog = new Uint8Array(4).fill(0)
    expect(pointer(4, -6, atlas, fog, true)).toEqual({ x: 4, y: -6, z: undefined, known: false })
    expect(coverage(atlas, fog).coverage).toBe(0)
    fog[1] = 255
    expect(explored(atlas, fog, node.x, node.y)).toBe(true)
    expect(visibleNodes(atlas, IRON_ORE, fog, true)).toHaveLength(1)
    expect(coverage(atlas, fog).coverage).toBe(0.25)
    expect(
      screenSites(siteTemplate(INITIAL), { ...empty, fog: undefined }, atlas, true, { x: 0, y: 0 }),
    ).toHaveLength(0)
  })
  it('snaps each rotated deck to the world while leaving the extractor pivot on the node', () => {
    for (const stack of [true, false]) {
      const shape = siteTemplate({ ...INITIAL, route: { ...ROUTING, stack } })
      let pin = initialPin({ ...node, known: true }, 0, node, shape)
      const first = pin
      for (let turn = 0; turn < 4; turn++) {
        const p = placeTemplate(shape, pin, empty, atlas, true)
        expect(p.tiles.every((t) => t.x % 8 === 0 && t.y % 8 === 0)).toBe(true)
        const slab = p.layout.slabs![0]
        expect(slab).toMatchObject({ x: pin.x, z: pin.y, y: pin.z })
        const m = p.layout.machines.find((m) => m.id === 'mine')!,
          [dx, dy] = rotate(2, 0, turn)
        expect(m.x - dx).toBeCloseTo(node.x)
        expect(m.z - dy).toBeCloseTo(node.y)
        expect(p.layout.lifts).toHaveLength(stack ? 7 : 2)
        expect(p.layout.lines[0].points[0][1]).toBe(1)
        if (stack) expect(p.layout.machines.find((m) => m.id === 'smelt-a')?.y).toBe(pin.z + 24)
        pin = turnPin(pin, shape)
      }
      expect(pin).toEqual(first)
    }
  })
  it('screens collisions with existing routes, other proposals and overhead decks', () => {
    const template = siteTemplate(INITIAL)
    const pin = { x: 0, y: 0, z: 1, turn: 0 }
    const site = placeTemplate(template, pin, empty, atlas, true)
    expect(site.conflicts).toBe(0)
    expect(site.layout.machines.some((m) => m.id === 'mine')).toBe(false)
    expect(placeTemplate(template, pin, empty, atlas, true, [site]).conflicts).toBe(1)
    const line: World = {
      ...empty,
      paths: [
        {
          id: '1',
          kind: 'rail',
          type: 'test',
          points: [
            [-100, 0, 5],
            [100, 0, 5],
          ],
        },
      ],
    }
    expect(placeTemplate(template, pin, line).conflicts).toBe(1)
    const smelt = site.layout.machines.find((m) => m.id === 'smelt-a')!
    const above: World = { ...empty, bases: [[smelt.x, smelt.z, 70, 0, 1]] }
    expect(placeTemplate(template, pin, above).exhaust).toBe(1)
    const saved = sampleWorld().places.find((p) => p.type.includes('Smelter'))!
    const beneath: World = { ...empty, places: [{ ...saved, at: [16, 16, -30] }] }
    expect(placeTemplate(template, pin, beneath).exhaust).toBe(1)
    expect(placeTemplate(template, { ...pin, z: 75 }, empty, atlas, true, [site]).exhaust).toBe(2)
    expect(screenSites(template, beneath, atlas, true, { x: 0, y: 0 }, 0)).toHaveLength(3)
    expect(bounds(empty, [site]).width).toBeGreaterThanOrEqual(48)
  })
  it('compares four rotations over 25 positions without moving a locked miner', () => {
    const t = siteTemplate(INITIAL)
    const candidates = screenSites(t, empty, atlas, true, { x: 1, y: 2 })
    expect(candidates).toHaveLength(100)
    expect(candidates[0]).toMatchObject({ x: 0, y: 0, deckZ: 1, possibleOverlaps: 0 })
    const arm = screenSites(t, empty, atlas, true, { x: 0, y: 0 }, 2, [], node)
    expect(arm).toHaveLength(4)
    expect(new Set(arm.map((s) => s.clockwiseDegrees)).size).toBe(4)
  })
})
describe('snapshot reader', () => {
  it('reads legacy booleans and the complete UE tag bit without treating unrelated flags as true', () => {
    expect(flagValue({ value: true })).toBe(true)
    expect(flagValue({ value: false, flags: 16 })).toBe(true)
    expect(flagValue({ value: false, flags: 17 })).toBe(true)
    expect(flagValue({ value: false, flags: 3 })).toBe(false)
    expect(flagValue()).toBe(false)
  })
  it('ranks physical constraints first and distinguishes instantaneous buffer clues', () => {
    const w = sampleWorld(),
      findings = diagnose(w)
    expect(findings[0]).toMatchObject({ code: 'belt', evidence: 'observed' })
    expect(findings[0].next).toContain('200%')
    expect(findings.some((f) => f.code === 'empty' && f.evidence === 'possible')).toBe(true)
    expect(findings.some((f) => f.code === 'standby' && f.evidence === 'observed')).toBe(true)
    const t = neighborhood(w, findings[0].id, 'upstream')
    expect(t.ids[0].id).toMatch(/^belt-/)
    expect(t.truncated).toBe(false)
    expect(neighborhood(w, findings[0].id, 'upstream', 8, 1).truncated).toBe(true)
    expect(diagnose({ ...w, source: 'blueprint' }).some((f) => f.code === 'empty')).toBe(false)
  })
  it('tracks layer visibility and changes without editing the first world', () => {
    const w = sampleWorld(),
      other = structuredClone(w)
    other.places[0].clock = 85
    other.places.pop()
    const d = compareWorlds(w, other)
    expect(d.modified[0].edits).toEqual(['Clock'])
    expect(d.removed).toBe(1)
    expect(w.places[0].clock).toBe(100)
    expect(elevations(w)).toContain(8)
    const l = selectLayer(w, {
      height: '8',
      machines: true,
      belt: false,
      rail: true,
      pipe: false,
      foundations: false,
    })
    expect(l.paths.every((p) => p.kind === 'rail')).toBe(true)
    expect(l.places.every((p) => p.at[2] >= 8 && p.at[2] < 16)).toBe(true)
  })
  it('rejects unsupported or incomplete files before parsing', () => {
    expect(() => parseFile('example.zip', new ArrayBuffer(100))).toThrow()
    expect(() => parseFile('empty.sav', new ArrayBuffer(0))).toThrow()
  })
  const folder = process.env.BELTLINE_FIXTURES
  for (const [name, n] of [
    ['Release-032.sav', 37],
    ['Another-1-2.sav', 1],
    ['Dunarr-019.sav', 388],
    ['BlueprintWithHeaderV1.sbp', 42],
    ['two-foundations-1-2.sbp', 0],
  ] as const) {
    it.skipIf(!folder)(
      'imports public fixture ' + name,
      () => {
        const bytes = Uint8Array.from(readFileSync(join(folder!, name)))
        const w = parseFile(name, bytes.buffer)
        expect(summarize(w).machines).toBe(n)
        if (name === 'two-foundations-1-2.sbp') expect(w.bases).toHaveLength(2)
        if (name === 'Release-032.sav') expect(w.places.filter((p) => p.label)).toHaveLength(2)
        if (name === 'Another-1-2.sav') expect(w.fog?.length).toBe(512 ** 2)
      },
      30_000,
    )
  }
})
