import { expect, test } from 'vitest'
import {
  addBlock,
  addLink,
  autoLink,
  buildSteps,
  factoryLocks,
  flowIn,
  gatesOf,
  placeBlocks,
  readSite,
  removeBlock,
  refuse,
  review,
  turnBoard,
  type Site,
} from '../src/builder/join'
import { lessons } from '../src/builder/lessons'
import { reroute } from '../src/builder/route'
import { simulate } from '../src/builder/simulate'
import { blockedBy } from '../src/builder/workshop'
import { solutions } from './builder-solutions'
import { shelf } from './factory-lines'

const find = (id: string) => shelf[id]
const build = (...designs: string[]) => {
  let site: Site = { name: 'Test', blocks: [], links: [] }
  for (const d of designs) site = addBlock(site, placeBlocks(site, find), d, shelf[d]).site
  return site
}
const linked = (site: Site) => autoLink(site, placeBlocks(site, find)).site

test('joins an ingot blueprint to a plate blueprint', () => {
  const apart = review(build('ingots', 'plates'), find)
  expect(apart.needs.map((n) => [n.item, n.rate])).toEqual([
    ['Desc_OreIron_C', 30],
    ['Desc_IronIngot_C', 30],
  ])
  const site = linked(build('ingots', 'plates'))
  const f = review(site, find)
  expect(site.links).toHaveLength(1)
  expect(f.notes).toEqual([])
  expect(f.needs.map((n) => n.item)).toEqual(['Desc_OreIron_C'])
  expect(f.makes).toEqual([{ item: 'Desc_IronPlate_C', rate: expect.closeTo(20, 3) as number }])
  expect(f.lanes[site.links[0].id].path).toEqual([
    [32, 16, 0],
    [48, 16, 0],
  ])
  expect(f.cost.Desc_IronPlate_C).toBeGreaterThan(apart.cost.Desc_IronPlate_C)
  expect(flowIn(f.flow, 'k2').use.m).toBeCloseTo(1, 3)
  expect(buildSteps(f).map((s) => s.title)).toEqual([
    'Place Ingots',
    'Place Plates',
    'Connect Ingots to Plates',
    'Join the power',
    'Bring in 30 Iron Ore per minute',
  ])
  expect(buildSteps(f)[1].text).toContain('6 foundations right from the top left corner of Ingots')
})

test('shares one output with a splitter and says who runs short', () => {
  const site = linked(build('ingots', 'plates', 'rods'))
  // The nearest input takes everything, so the second one is left short.
  expect(site.links).toHaveLength(1)
  const placed = placeBlocks(site, find)
  const gates = placed.flatMap(gatesOf)
  const out = gates.find((g) => g.end.block === 'k1' && g.out)!,
    rods = gates.find((g) => g.end.block === 'k3' && !g.out)!
  const f = review(addLink(site, out, rods), find)
  expect(f.notes.filter((n) => n.bad).map((n) => n.text)).toEqual([
    'Plates gets 15 of the 30 Iron Ingot/min it needs.',
  ])
  expect(f.makes.map((m) => m.rate)).toEqual([expect.closeTo(10, 3), expect.closeTo(15, 3)])
  expect(buildSteps(f).some((s) => s.text.includes('put a splitter on it'))).toBe(true)
  // A second ingot blueprint closes the gap through a merger.
  const more = addLink(build('ingots', 'plates', 'rods', 'ingots'), out, rods)
  const full = review(linked(more), find)
  expect(full.notes.filter((n) => n.bad)).toEqual([])
  expect(full.makes.map((m) => m.rate)).toEqual([expect.closeTo(20, 3), expect.closeTo(15, 3)])
})

test('warns about the wrong part, a slow belt, an overlap and surplus', () => {
  const base = build('plates', 'rods', 'ingots')
  const gates = placeBlocks(base, find).flatMap(gatesOf)
  const g = (block: string, out: boolean) => gates.find((v) => v.end.block === block && v.out === out)!
  const wrong = review(addLink(base, g('k1', true), g('k2', false)), find)
  expect(wrong.notes[0].text).toBe('Plates sends Iron Plate, but Rods needs Iron Ingot there.')
  expect(wrong.makes.some((m) => m.item === 'Desc_IronRod_C')).toBe(false)
  const spare = review(addLink(base, g('k3', true), g('k2', false)), find)
  expect(spare.notes).toEqual([
    expect.objectContaining({
      bad: false,
      text: 'Ingots can send 15 more Iron Ingot/min than the next blueprint takes.',
    }),
  ])
  const close = { ...base, blocks: base.blocks.map((k) => ({ ...k, x: 0, z: 0 })) }
  expect(review(close, find).notes[0].text).toBe('Plates overlaps Rods. Move one of them.')
  expect(refuse(base, g('k1', true), g('k1', false))).toMatch(/two different/)
})

test('turned blueprints keep working and their belts go around', () => {
  for (const turn of [0, 1, 2, 3]) {
    for (const lesson of lessons) {
      const b = solutions(lesson),
        t = turnBoard(b, turn)
      for (const p of t.parts) expect(blockedBy(t, p)).toBe('')
      expect(simulate(t).made).toEqual(simulate(b).made)
      // Rerouting a turned board must still accept every socket.
      expect(reroute(t).belts.every((l) => l.path)).toBe(true)
    }
    const site = build('ingots', 'plates')
    site.blocks[1].turn = turn
    const f = review(linked(site), find)
    expect(f.notes, `turn ${turn}`).toEqual([])
    const path = f.lanes.c1.path
    for (const [x, z] of path.slice(1, -1))
      for (const k of f.placed)
        expect(Math.abs(x - k.cx) > 16 || Math.abs(z - k.cz) > 16, `turn ${turn}`).toBe(true)
  }
})

test('lifts one belt over another where they cross', () => {
  let site = build('ingots', 'plates', 'ingots', 'plates')
  // Two rows, with each ingot line feeding the other row.
  site.blocks = site.blocks.map((k, i) => ({ ...k, x: i % 2 ? 7 : 0, z: i < 2 ? 0 : 6 }))
  const gates = placeBlocks(site, find).flatMap(gatesOf)
  const g = (block: string, out: boolean) => gates.find((v) => v.end.block === block && v.out === out)!
  site = addLink(addLink(site, g('k1', true), g('k4', false)), g('k3', true), g('k2', false))
  const f = review(site, find)
  expect(f.notes).toEqual([])
  const raised = Object.values(f.lanes).filter((l) => l.path.some((p) => p[2]))
  expect(raised).toHaveLength(1)
  expect(buildSteps(f).some((s) => s.text.includes('Lift it over'))).toBe(true)
})

test('touching blueprints, missing room, removal and damaged storage', () => {
  const site = linked(build('ingots', 'plates'))
  const touch = { ...site, blocks: site.blocks.map((k, i) => ({ ...k, x: i * 4 })) }
  const f = review(touch, find)
  expect(f.notes).toEqual([])
  expect(f.makes[0].rate).toBeCloseTo(20, 3)
  const shut = { ...site, blocks: site.blocks.map((k, i) => ({ ...k, x: i * 4, z: i })) }
  expect(review(shut, find).notes[0].text).toContain('No room for the belt')
  expect(removeBlock(site, 'k1')).toMatchObject({ links: [], blocks: [{ id: 'k2' }] })
  // A deleted design takes its belts along.
  const gone = review(site, (id) => (id === 'ingots' ? undefined : find(id)))
  expect(gone.placed).toHaveLength(1)
  expect(gone.links).toEqual([])
  expect(readSite(JSON.parse(JSON.stringify(site)))).toEqual(site)
  expect(readSite(null)).toEqual({ name: 'My factory', blocks: [], links: [] })
  expect(
    readSite({ name: 'x', blocks: [{ id: 'a', design: 'b', x: 1e9, z: 0, turn: 0 }], links: [1] }),
  ).toEqual({ name: 'x', blocks: [], links: [] })
  expect(factoryLocks(review(site, find), []).map((l) => l.what)).toContain('Blueprint Designer Mk.1')
})
