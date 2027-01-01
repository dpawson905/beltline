import { DEFAULT_ITEM, IRON_ORE, belts, fmt } from './catalog'
import type { Guide, LayoutGuide } from './guide'
import type { Plan } from './plan'
import type { GuideSettings } from './guideConfig'
import { guideRouteSettings, IRON_BRANCHES } from './guideConfig'
import type { Project } from './project'
import type { Deck } from './routing'
import { beltNetwork, type Port, type Socket } from './beltNetwork'

const [plate, rod, screw] = IRON_BRANCHES
const ingot = 'Desc_IronIngot_C'
const recipes: Record<string, [string, number]> = {
  [ingot]: ['Recipe_IngotIron_C', 4],
  [plate]: ['Recipe_IronPlate_C', 3],
  [rod]: ['Recipe_IronRod_C', 3],
  [screw]: ['Recipe_Screw_C', 2],
  [DEFAULT_ITEM]: ['Recipe_IronPlateReinforced_C', 1],
}

// Parameterized reinforced plate line. The plate and rod rows face in
// opposite directions on F3. Six vertical shafts outside the slab
// edges keep the row manifolds accessible on both ends of the building.
export function canRouteIronRows(p: Plan, a: LayoutGuide, c: GuideSettings) {
  if (
    c.source !== 'plan' ||
    c.goals.length ||
    c.style !== 'micro' ||
    c.pad ||
    a.floors !== 4 ||
    c.smoke !== 'vents' ||
    p.steps.length !== 6 ||
    !p.steps.every(
      (t) => t.factor === 1 && (t.item === IRON_ORE ? !t.recipe : recipes[t.item]?.[0] === t.recipe?.id),
    )
  )
    return
  const steps = new Map(p.steps.map((t) => [t.item, t]))
  if (![IRON_ORE, ...Object.keys(recipes)].every((k) => steps.has(k))) return
  if (
    a.count > 250 ||
    a.blocks.some((b) => b.region !== 'source' && b.steps.some((t) => recipes[t.item]?.[1] !== b.floor))
  )
    return
  return steps.get(IRON_ORE)!.rate <= belts.at(-1)! + 1e-6
}

export function ironRows(project: Project, g: Guide) {
  const { active: a, config: c, combined: p } = g
  if (!canRouteIronRows(p, a, c)) return
  const steps = new Map(p.steps.map((t) => [t.item, t]))
  const count = (item: string) => steps.get(item)!.count
  const rate = (item: string) => steps.get(item)!.rate
  const ore = rate(IRON_ORE)
  const settings = guideRouteSettings(c, project.route)
  const gap = Math.max(2, Math.ceil(c.gap)),
    spacing = 8 + gap
  const smeltPitch = 6 + gap,
    assemblyPitch = 10 + gap
  const depth =
    8 *
    Math.ceil(
      Math.max(
        32,
        count(ingot) * smeltPitch + 14,
        (count(plate) + count(rod)) * spacing,
        count(screw) * spacing,
        count(DEFAULT_ITEM) * assemblyPitch + 2,
      ) / 8,
    )
  const width = 48
  const decks: Deck[] = ['Final assembly', 'Screws', 'Plates and rods', 'Roof · Smelting'].map(
    (name, i) => ({
      floor: i + 1,
      name,
      y: a.floorHeights[i],
      x: 0,
      z: 0,
      width,
      depth,
    }),
  )
  const { machines, port, fitting, lift, belt, row, finish } = beltNetwork(decks, settings)
  function line(item: string, x: number, pitch: number, mid: number, dir: number) {
    const step = steps.get(item)!,
      floor = recipes[item][1]
    const owners = a.blocks.flatMap((b) =>
      b.steps
        .filter((t) => t.item === item)
        .flatMap((t) => Array<string>(t.count * b.repeat).fill(b.id)),
    )
    const positions = Array.from({ length: step.count }, (_, i) => {
      const z = mid + (i - (step.count - 1) / 2) * pitch
      const id = item + '-' + (i + 1)
      machines.push({
        id,
        type: step.machine!,
        blockId: owners[i],
        item,
        x,
        z,
        floor,
        y: decks[floor - 1].y,
        yaw: dir > 0 ? 0 : 180,
      })
      function socket(distance: number, offset: number, amount: number): Socket {
        return { ...port(id, x + distance * dir, z + offset, floor), rate: amount / step.count }
      }
      return socket
    })
    return {
      inputs: (input: string, offset = 0) =>
        positions.map((socket) => socket(item === DEFAULT_ITEM ? -5.5 : -3, offset, step.inputs[input])),
      outputs: positions.map((socket) =>
        socket(item === DEFAULT_ITEM ? 5.5 : item === ingot ? 2 : 3, 0, step.rate),
      ),
    }
  }
  const north = -3,
    south = depth + 3
  const source = a.blocks.find((b) => b.region === 'source' && b.item === IRON_ORE)!
  const inlet = port('ore-up', 4, north, 1)
  belt(port(source.id, -5, north, 1), inlet, IRON_ORE, ore)
  const roof = lift(inlet, IRON_ORE, ore, 4, 0, 90)
  const smelters = line(ingot, 13, smeltPitch, (depth - 10) / 2, 1)
  row('ore-split', IRON_ORE, roof, smelters.inputs(IRON_ORE), true)
  const splitZ = depth - 9
  const balance = settings.distribution === 'balanced'
  const split = fitting(port('first', balance ? 26 : 30, splitZ, 4), 'splitter', 0)
  const lastZ = smelters.outputs.at(-1)!.z
  // Use the downstream merger as a physical turn into the divider.
  if (smelters.outputs.length === 1) {
    belt(smelters.outputs[0], split, ingot, ore, [21, lastZ], [21, splitZ])
  } else {
    const last = smelters.outputs.at(-1)!
    const tail = fitting(port('ingots', 21, lastZ, 4), 'merger', 90)
    row('ingot-merge', ingot, tail, smelters.outputs.slice(0, -1), false)
    belt(last, tail, ingot, last.rate)
    belt(tail, split, ingot, ore, [21, splitZ])
  }
  let high: Port = split,
    low: Port = split
  if (balance) {
    const half = fitting(port('quarter', 36, splitZ, 4), 'splitter', 0)
    const join = fitting(port('three-quarters', 30, splitZ - 9, 4), 'merger', 270)
    belt(split, half, ingot, ore / 2)
    belt(split, join, ingot, ore / 2, [split.x, join.z])
    belt(half, join, ingot, ore / 4, [half.x, join.z])
    high = join
    low = half
  }
  const plateShaft = port('plate-feed', 30, north, 4),
    rodShaft = port('rod-feed', 10, south, 4)
  belt(high, plateShaft, ingot, ore * 0.75)
  belt(low, rodShaft, ingot, ore * 0.25, [low.x, depth - 3], [10, depth - 3])
  const plates = lift(plateShaft, ingot, ore * 0.75, 3, 270, 90)
  const rods = lift(rodShaft, ingot, ore * 0.25, 3, 90, 270)
  const plateRow = line(plate, 22, spacing, (depth - count(rod) * spacing) / 2, -1)
  const rodRow = line(rod, 22, spacing, (depth + count(plate) * spacing) / 2, 1)
  row('plate-split', ingot, plates, plateRow.inputs(ingot), true)
  row('rod-split', ingot, rods, rodRow.inputs(ingot), true)
  const plateExit = port('plate-out', 14, north, 3),
    rodExit = port('rod-out', 36, south, 3)
  row('plates', plate, plateExit, plateRow.outputs, false)
  row('rods', rod, rodExit, rodRow.outputs, false)
  const plateFeed = lift(plateExit, plate, rate(plate), 1, 270, 90)
  const rodFeed = lift(rodExit, rod, rate(rod), 2, 90, 270)
  const screwRow = line(screw, 21, spacing, depth / 2, -1)
  row('screw-split', rod, rodFeed, screwRow.inputs(rod), true)
  const screwExit = port('screw-out', 3, south, 2)
  row('screws', screw, screwExit, screwRow.outputs, false)
  const screwFeed = lift(screwExit, screw, rate(screw), 1, 90, 270)
  const assembly = line(DEFAULT_ITEM, 30, assemblyPitch, depth / 2, 1)
  // From the far side, a screw branch crosses the plate trunk at every
  // assembler except the final one. Keep those crossings 4 m above it.
  const plateOffset = settings.bridge ? 2 : -2
  row('assembly-plates', plate, plateFeed, assembly.inputs(plate, plateOffset), true)
  const screws = assembly.inputs(screw, -plateOffset)
  const raised = screws.map((to, i) => {
    if (i === screws.length - 1 && !settings.bridge) return to
    const start = port('bridge-up-' + (i + 1), 8, to.z, 1)
    const left = lift(start, screw, to.rate, 1, 0, 0, 4)
    const right = port('bridge-down-' + (i + 1), 20, to.z, 1, 4)
    belt(left, right, screw, to.rate)
    belt(lift(right, screw, to.rate, 1, 0, 0), to, screw, to.rate)
    return { ...start, rate: to.rate }
  })
  row('assembly-screws', screw, screwFeed, raised, true)
  row('finished', DEFAULT_ITEM, port('output', 42, depth, 1), assembly.outputs, false)
  const crossing = raised.filter((p, i) => p.id !== screws[i].id).length
  return finish([
    balance
      ? 'Divide the ingots in half, then halve one branch. Merge three quarters for plates. The other quarter feeds rods.'
      : 'Feed the rod row from the roof splitter. Allow the rod manifold to fill so the plate line receives three quarters of the ingots.',
    'Feed ' +
      fmt(ore) +
      ' iron ore/min from the resource sites into the northwest lift on F1. Lower the plate and rod feeds on opposite edges of F3.',
    crossing
      ? 'Raise ' +
        crossing +
        ' screw ' +
        (crossing === 1 ? 'branch' : 'branches') +
        ' 4 m over the plate manifold. Lower each belt into its assembler.'
      : 'Run both inputs at floor level.',
    'Collect ' +
      fmt(rate(DEFAULT_ITEM)) +
      ' reinforced plates/min at the south edge of F1. Check supports and power in game.',
    ...(decks[3].y > 48 ? ['Stage the ore lift in sections of at most 48 m.'] : []),
  ])
}
