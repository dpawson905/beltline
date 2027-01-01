import { describe, expect, it } from 'vitest'
import { sampleWorld } from '../src/world/sample'
import { byRecipe } from '../src/core/catalog'
import { causeFinding, findCauses } from '../src/world/causes'
import { stateOf } from '../src/world/network'
import { reviewReader } from '../src/world/checks'
import { classify, type Path, type Place, type World } from '../src/world/data'

function build() {
  const w: World = { name: 'T', source: 'save', places: [], paths: [], links: [], bases: [], nets: [] }
  let x = 0
  const add = (id: string, type: string, extra: Partial<Place> = {}) =>
    w.places.push({
      id,
      type,
      kind: classify(type)!,
      at: [(x += 10), 0, 0],
      size: [1, 1, 1],
      yaw: 0,
      clock: 100,
      boost: 1,
      ...extra,
    })
  return {
    w,
    add,
    // A machine that runs well unless told otherwise.
    make: (id: string, recipe: string, extra: Partial<Place> = {}) =>
      add(id, byRecipe.get(recipe)!.machine, {
        recipe,
        efficiency: 100,
        running: true,
        input: {},
        output: {},
        powerCables: 1,
        ...extra,
      }),
    belt(a: string, b: string, extra: Partial<Path> = {}) {
      const id = a + '>' + b
      w.paths.push({
        id,
        type: 'Build_ConveyorBeltMk1_C',
        kind: 'belt',
        points: [],
        capacity: 60,
        ...extra,
      })
      w.links.push([a, id], [id, b])
    },
  }
}
const idle = { efficiency: 0, running: false }
const SPLIT = 'Build_ConveyorAttachmentSplitter_C',
  BOX = 'Build_StorageContainerMk1_C'

describe('What started it', () => {
  it('explains every machine after a smelter on standby', () => {
    const w = sampleWorld()
    const c = findCauses(w)[0]
    expect(c).toMatchObject({ kind: 'paused', sure: true, calm: false })
    expect(c.affected).toHaveLength(3)
    const f = causeFinding(c)
    expect(f.story!.steps.map((s) => s.title)).toEqual([
      'Constructor (Cable)',
      'Constructor (Wire)',
      'Smelter (Copper Ingot)',
    ])
    expect(f.story!.trail).toHaveLength(2)
    const review = reviewReader(w, new Map())(f)
    expect(review.checks.at(-1)!.focusId).toBe(c.id)
    expect(review.checks.at(-1)!.action).toContain('standby off')
    for (const id of f.story!.trail) expect(review.highlight).toContain(id)
  })
  it('follows splitters back to an empty container', () => {
    const t = build()
    t.add('box', BOX, { output: {} })
    t.add('split', SPLIT)
    t.make('rod', 'Recipe_IronRod_C', idle)
    t.make('screw', 'Recipe_Screw_C', idle)
    t.belt('box', 'split')
    t.belt('split', 'rod')
    t.belt('rod', 'screw')
    const [c, ...rest] = findCauses(t.w)
    expect(rest).toEqual([])
    expect(c).toMatchObject({ kind: 'empty-storage', id: 'box', item: 'Desc_IronIngot_C' })
    expect(c.affected.sort()).toEqual(['rod', 'screw'])
    expect(c.routes.rod.trail).toEqual(['split>rod', 'split', 'box>split'])
  })
  it('compares what is made with what is wanted when everyone works', () => {
    const t = build()
    t.make('rod', 'Recipe_IronRod_C')
    t.add('split', SPLIT)
    t.belt('rod', 'split')
    for (const id of ['a', 'b']) {
      t.make(id, 'Recipe_Screw_C', { efficiency: 75, running: false })
      t.belt('split', id)
    }
    const [c] = findCauses(t.w)
    expect(c).toMatchObject({ kind: 'short-supply', sure: false })
    expect(c.affected).toEqual(['a', 'b'])
    expect(c.text).toContain('makes 15/min')
    expect(c.text).toContain('wants 20/min')
    expect(c.fix).toContain('5/min more')
  })
  it('calls a full container calm until another machine goes without', () => {
    const t = build()
    t.make('rod', 'Recipe_IronRod_C', { ...idle, output: { Desc_IronRod_C: 200 } })
    t.add('box', BOX, { output: { Desc_IronRod_C: 4800 }, full: true })
    t.belt('rod', 'box')
    expect(findCauses(t.w)).toMatchObject([{ kind: 'full-storage', id: 'box', calm: true }])
  })
  it('names a part stuck on the belt', () => {
    const t = build()
    t.make('rod', 'Recipe_IronRod_C')
    t.make('screw', 'Recipe_Screw_C', idle)
    t.belt('rod', 'screw', { items: { Desc_Cement_C: 4 } })
    expect(findCauses(t.w)).toMatchObject([
      { kind: 'wrong-part', id: 'screw', item: 'Desc_Cement_C', sure: true },
    ])
  })
  it('goes down the line when a full output waits for a stopped machine', () => {
    const t = build()
    t.make('rod', 'Recipe_IronRod_C', { ...idle, output: { Desc_IronRod_C: 200 } })
    t.make('screw', 'Recipe_Screw_C', { ...idle, paused: true })
    t.belt('rod', 'screw')
    const [c] = findCauses(t.w)
    expect(c).toMatchObject({ kind: 'paused', id: 'screw', calm: false })
    expect(c.affected).toEqual(['rod', 'screw'])
  })
  it('follows pipes in either direction', () => {
    const t = build()
    t.add('well', 'Build_OilPump_C', { paused: true, efficiency: 0, powerCables: 1 })
    t.make('plastic', 'Recipe_Plastic_C', idle)
    t.w.nets = [{ item: 'Desc_LiquidOil_C', makers: ['well'], users: ['plastic'], pipes: ['p1'] }]
    t.w.paths.push({ id: 'p1', type: 'Build_Pipeline_C', kind: 'pipe', points: [] })
    // The well has nothing in its buffer, so the network itself names the liquid.
    const [c] = findCauses(t.w)
    expect(c).toMatchObject({ kind: 'paused', id: 'well' })
    expect(c.affected.sort()).toEqual(['plastic', 'well'])
  })
  it('ends when machines feed each other', () => {
    const t = build()
    t.make('pack', 'Recipe_PackagedWater_C', idle)
    t.make('open', 'Recipe_UnpackageWater_C', idle)
    t.belt('open', 'pack')
    t.belt('pack', 'open')
    t.w.nets = [{ item: 'Desc_Water_C', makers: ['open'], users: ['pack'], pipes: ['p1'] }]
    const causes = findCauses(t.w)
    expect(causes.flatMap((c) => c.affected).sort()).toEqual(['open', 'pack'])
    expect(causes.some((c) => c.kind === 'loop')).toBe(true)
  })
  it('treats one tripped fuse as one cause and ignores healthy machines', () => {
    const t = build()
    t.make('a', 'Recipe_IronRod_C', { ...idle, tripped: true })
    t.make('b', 'Recipe_IronRod_C', { ...idle, tripped: true })
    t.make('c', 'Recipe_IronRod_C')
    expect(findCauses(t.w)).toMatchObject([{ kind: 'fuse', affected: ['a', 'b'] }])
    expect(stateOf(t.w.places[2]).why).toBe('well')
    expect(findCauses({ ...t.w, source: 'blueprint' })).toEqual([])
  })
})
