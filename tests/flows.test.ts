import { describe, expect, it } from 'vitest'
import { byRecipe } from '../src/core/catalog'
import { classify, type Path, type Place, type World } from '../src/world/data'
import { readFlows } from '../src/world/flows'

function build() {
  const w: World = { name: 'T', source: 'save', places: [], paths: [], links: [], bases: [], nets: [] }
  const add = (id: string, type: string, extra: Partial<Place> = {}) =>
    w.places.push({
      id,
      type,
      kind: classify(type)!,
      at: [0, 0, 0],
      size: [1, 1, 1],
      yaw: 0,
      clock: 100,
      boost: 1,
      ...extra,
    })
  return {
    w,
    add,
    make: (id: string, recipe: string, extra: Partial<Place> = {}) =>
      add(id, byRecipe.get(recipe)!.machine, {
        recipe,
        efficiency: 100,
        input: {},
        output: {},
        powerCables: 1,
        ...extra,
      }),
    belt(a: string, b: string, extra: Partial<Path> = {}) {
      const id = a + '>' + b
      w.paths.push({ id, type: 'Build_ConveyorBeltMk1_C', kind: 'belt', points: [], ...extra })
      w.links.push([a, id], [id, b])
    },
    without: (...ids: string[]) => readFlows(w).remove(new Set(ids)),
  }
}
const SPLIT = 'Build_ConveyorAttachmentSplitter_C',
  BOX = 'Build_StorageContainerMk1_C'
const byId = (r: ReturnType<ReturnType<typeof build>['without']>) =>
  Object.fromEntries(r.effects.map((e) => [e.id, e]))

describe('What if I remove it', () => {
  it('changes nothing when nothing is removed', () => {
    const t = build()
    t.make('rod', 'Recipe_IronRod_C')
    t.make('screw', 'Recipe_Screw_C')
    t.belt('rod', 'screw')
    expect(t.without()).toMatchObject({ effects: [], parts: {} })
  })
  it('shares what is left between the machines that want it', () => {
    const t = build()
    for (const id of ['r1', 'r2']) t.make(id, 'Recipe_IronRod_C')
    t.add('mix', SPLIT)
    t.belt('r1', 'mix')
    t.belt('r2', 'mix')
    // Three users want 30 rods, exactly what two makers give.
    for (const id of ['a', 'b', 'c']) {
      t.make(id, 'Recipe_Screw_C')
      t.belt('mix', id)
    }
    const r = t.without('r1')
    expect(r.effects).toHaveLength(3)
    for (const e of r.effects) {
      expect(e).toMatchObject({ why: 'supply', item: 'Desc_IronRod_C' })
      expect(e.to).toBeCloseTo(0.5)
    }
    expect(r.parts.Desc_IronScrew_C).toBeCloseTo(-60)
    // A spare maker on the line covers for the loss.
    t.make('r3', 'Recipe_IronRod_C')
    t.belt('r3', 'mix')
    expect(t.without('r1').effects).toEqual([])
  })
  it('passes the loss down the chain and lets stock delay it', () => {
    const t = build()
    t.make('rod', 'Recipe_IronRod_C')
    t.add('box', BOX, { output: { Desc_IronRod_C: 600 }, slots: 24, spare: 21 })
    t.make('screw', 'Recipe_Screw_C')
    t.belt('rod', 'box')
    t.belt('box', 'screw')
    const e = byId(t.without('rod')).screw
    expect(e.to).toBe(0)
    expect(e.minutes).toBeCloseTo(60)
    expect(byId(t.without('box>screw')).screw.minutes).toBe(0)
  })
  it('stops a refinery when its byproduct has nowhere left to go', () => {
    const t = build()
    t.make('plastic', 'Recipe_Plastic_C')
    t.add('box', BOX, { output: {} })
    t.belt('plastic', 'box')
    t.make('coke', 'Recipe_PetroleumCoke_C')
    t.add('coal', BOX, { output: {} })
    t.belt('coke', 'coal')
    t.w.nets = [
      {
        item: 'Desc_HeavyOilResidue_C',
        makers: ['plastic'],
        users: ['coke'],
        pipes: ['p1', 'p2'],
        joins: [
          ['plastic', 'p1'],
          ['p1', 'p2'],
          ['p2', 'coke'],
        ],
      },
    ]
    for (const cut of ['coke', 'p2'])
      expect(byId(t.without(cut)).plastic).toMatchObject({ why: 'blocked', to: 0 })
    expect(byId(t.without('p1')).coke).toMatchObject({ why: 'supply', to: 0 })
  })
  it('notices a cut power line and a lost generator', () => {
    const t = build()
    t.add('plant', 'Build_GeneratorCoal_C', { efficiency: 100, input: { Desc_Coal_C: 50 } })
    t.add('pole', 'Build_PowerPoleMk1_C')
    t.make('rod', 'Recipe_IronRod_C')
    const end = (id: string) => ({
      id,
      socket: '',
      at: [0, 0, 0] as [number, number, number],
      yaw: 0,
      type: '',
    })
    t.w.wires = [
      { id: 'w1', from: end('plant'), to: end('pole') },
      { id: 'w2', from: end('pole'), to: end('rod') },
    ]
    expect(byId(t.without('pole')).rod).toMatchObject({ why: 'power', to: 0 })
    expect(t.without('plant').power).toMatchObject({ madeBefore: 75, made: 0 })
  })
  it('gives a short machine what another one leaves', () => {
    const t = build()
    t.make('rod', 'Recipe_IronRod_C')
    t.add('mix', SPLIT)
    t.belt('rod', 'mix')
    for (const id of ['a', 'b']) {
      t.make(id, 'Recipe_Screw_C', { efficiency: 75 })
      t.belt('mix', id)
    }
    expect(byId(t.without('a')).b).toMatchObject({ why: 'gain', from: 0.75, to: 1 })
  })
})
describe('Filling up and running out', () => {
  it('times a container from what goes in and out', () => {
    const t = build()
    t.make('rod', 'Recipe_IronRod_C')
    t.add('box', BOX, { output: { Desc_IronRod_C: 250 }, slots: 24, spare: 22 })
    t.belt('rod', 'box')
    const [f] = readFlows(t.w).forecasts()
    expect(f).toMatchObject({ kind: 'fills', room: 22 * 200 + 150 })
    expect(f.minutes).toBeCloseTo(f.room / 15)
    for (const id of ['a', 'b']) {
      t.make(id, 'Recipe_Screw_C')
      t.belt('box', id)
    }
    const [g] = readFlows(t.w).forecasts()
    expect(g.kind).toBe('empties')
    expect(g.minutes).toBeCloseTo(250 / 5)
  })
  it('does not guess when a train is involved', () => {
    const t = build()
    t.add('dock', 'Build_TrainDockingStation_C', { output: { Desc_IronRod_C: 100 } })
    t.add('box', BOX, { output: { Desc_IronRod_C: 250 }, slots: 24, spare: 22 })
    t.belt('dock', 'box')
    expect(readFlows(t.w).forecasts()).toMatchObject([{ kind: 'unknown' }])
  })
})
