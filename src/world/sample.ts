import { byRecipe, items } from '../core/catalog'
import { classify, shape, type World, type XYZ, type Place } from './data'

// Deliberately fictional. Each machine and path doubles as a traceable test case.
export function sampleWorld(): World {
  const world: World = {
    name: 'Sample world',
    source: 'sample',
    places: [],
    paths: [],
    links: [],
    bases: [],
  }
  function add(type: string, x: number, y: number, z: number, extra: Partial<Place> = {}) {
    const id = 'sample-' + String(world.places.length + 1).padStart(3, '0')
    const kind = classify(type)!
    const p: Place = {
      id,
      type,
      kind,
      at: [x, y, z],
      size: shape(type, kind),
      yaw: 0,
      clock: 100,
      boost: 1,
      ...extra,
    }
    world.places.push(p)
    return p
  }
  function machine(recipe: string, x: number, y: number, z: number, settings: Partial<Place> = {}) {
    return add(byRecipe.get(recipe)!.machine, x, y, z, {
      recipe,
      running: true,
      yaw: -Math.PI / 2,
      ...settings,
    })
  }
  function belt(a: Place, b: Place, via: XYZ[] = [], capacity = 120) {
    const id = 'belt-' + (world.paths.length + 1)
    const port = (p: Place, dir: number): XYZ => [p.at[0] + (p.size[1] / 2) * dir, p.at[1], p.at[2] + 1]
    world.paths.push({
      id,
      kind: 'belt',
      type: capacity === 60 ? 'Build_ConveyorBeltMk1_C' : 'Build_ConveyorBeltMk2_C',
      points: [port(a, 1), ...via, port(b, -1)],
      capacity,
    })
    world.links.push([a.id, id], [id, b.id])
  }
  function foundations(x: number, y: number, z: number, cols: number, rows: number) {
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < rows; j++) world.bases.push([x + 8 * i, y + 8 * j, z, 0])
  }
  const deposit = (x: number, y: number, z: number, output: Place['output']) =>
    add('Build_StorageContainerMk1_C', x, y, z, {
      yaw: -Math.PI / 2,
      output,
      slots: 24,
      spare:
        24 -
        Object.entries(output ?? {}).reduce((n, [id, held]) => n + Math.ceil(held / items[id].stack), 0),
    })
  function site(x: number, y: number, z: number, copper = false) {
    foundations(x - 3, y - 11, z, 10, 4)
    for (let row = 0; row < 3; row++) {
      const v = y + row * 10 - 10
      const miner = add('Build_MinerMk1_C', x, v, z, { yaw: -Math.PI / 2 })
      const smelter = machine(copper ? 'Recipe_IngotCopper_C' : 'Recipe_IngotIron_C', x + 19, v, z)
      const c = machine(
        copper ? 'Recipe_Wire_C' : row === 2 ? 'Recipe_IronRod_C' : 'Recipe_IronPlate_C',
        x + 38,
        v,
        z,
      )
      if (x < 0 && row === 1 && z === 0) Object.assign(c, { running: false, input: {}, efficiency: 36 })
      if (x > 0 && row === 0 && copper) Object.assign(smelter, { paused: true, running: false })
      belt(miner, smelter)
      belt(smelter, c)
      const out = copper
        ? machine('Recipe_Cable_C', x + 54, v, z)
        : row === 2
          ? machine('Recipe_Screw_C', x + 54, v, z)
          : deposit(x + 54, v, z, { Desc_IronPlate_C: 1380 })
      // The idle smelter leaves everything after it without copper.
      if (x > 0 && row === 0 && copper)
        for (const p of [c, out]) Object.assign(p, { running: false, input: {}, efficiency: 0 })
      belt(c, out, [], 60)
      if (copper) belt(out, deposit(x + 67, v, z, { Desc_Cable_C: 1725 }))
    }
  }
  site(-105, -29, 0)
  site(6, -40, 0, true)
  site(30, 49, 12)
  const bus = machine('Recipe_IronPlateReinforced_C', -23, -23, 0)
  belt(world.places[3], bus, [
    [-42, -39, 1],
    [-42, -25, 1],
  ])
  belt(world.places[11], bus, [
    [-42, -19, 1],
    [-42, -21, 1],
  ])
  belt(bus, deposit(-5, -23, 0, { Desc_IronPlateReinforced_C: 660 }))
  foundations(-39, -30, 0, 6, 3)
  foundations(-98, 32, 0, 9, 5)
  for (const offset of [0, 14]) {
    const station = add('Build_TrainDockingStation_C', -100, 38 + offset, 0, { yaw: -Math.PI / 2 })
    const iron = machine('Recipe_IngotIron_C', -81, 38 + offset, 0)
    const plates = machine('Recipe_IronPlate_C', -62, 38 + offset, 0, { clock: 225 })
    const storage = deposit(-41, 38 + offset, 0, { Desc_IronPlate_C: 420 })
    belt(station, iron)
    belt(iron, plates, [], 60)
    belt(plates, storage)
  }
  const a = add('Build_TrainStation_C', -96, -65, 0, { label: 'North Factory', yaw: -Math.PI / 2 })
  const b = add('Build_TrainStation_C', 93, 15, 12, { label: 'South Factory', yaw: -Math.PI / 2 })
  const engine = add('BP_Locomotive_C', -72, -65, 0, { yaw: -Math.PI / 2 })
  const wagon = add('BP_FreightWagon_C', -82, -65, 0, { yaw: -Math.PI / 2 })
  world.trains = [
    {
      name: 'Foundry shuttle',
      id: 'train-1',
      auto: true,
      cars: 1,
      engines: 1,
      vehicles: [engine.id, wagon.id],
      complete: true,
      stops: [a, b].map((s) => ({ id: s.id, station: s.label!, rule: 'LoadUnloadOnce', seconds: 30 })),
    },
  ]
  const rail: XYZ[] = []
  function arc(x: number, y: number, r: number, start: number, z: number) {
    for (let i = 0; i <= 12; i++) {
      const v = Math.PI * (start + i / 24)
      rail.push([x + Math.cos(v) * r, y + Math.sin(v) * r, z + 1])
    }
  }
  arc(-112, -46, 19, 1, 0)
  rail.push([a.at[0], a.at[1], 1])
  arc(109, -46, 19, 1.5, 12)
  arc(109, -4, 19, 0, 12)
  rail.push([b.at[0], b.at[1], 13], [12, 15, 13], [-38, 5, 1])
  arc(-112, -14, 19, 0.5, 0)
  rail.push(rail[0])
  world.paths.push({ id: 'rail-1', type: 'Build_RailroadTrack_C', kind: 'rail', points: rail })
  const spur: XYZ[] = []
  for (let i = 0; i <= 12; i++)
    spur.push([-112 - 19 * Math.sin((i * Math.PI) / 24), 24 - 19 * Math.cos((i * Math.PI) / 24), 1])
  spur.push([-131, 54, 1], [-130, 62, 1], [-125, 68, 1], [-117, 70, 1], [-103, 70, 1], [-100, 62, 1])
  world.paths.push({ id: 'rail-2', type: 'Build_RailroadTrack_C', kind: 'rail', points: spur })
  world.paths.push({
    id: 'pipe-1',
    type: 'Build_Pipeline_C',
    kind: 'pipe',
    points: [
      [-25, 32, 2],
      [4, 32, 2],
      [4, 66, 2],
      [25, 66, 14],
    ],
    capacity: 300,
  })
  return world
}
