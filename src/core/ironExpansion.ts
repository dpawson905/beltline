import { DEFAULT_ITEM, IRON_ORE, fmt } from './catalog'
import { beltNetwork, type Port } from './beltNetwork'
import type { LayoutGuide } from './guide'
import { IRON_BRANCHES, guideRouteSettings, type GuideSettings } from './guideConfig'
import type { Arrangement, Deck } from './routing'

const [plate, rod, screw] = IRON_BRANCHES
const ingot = 'Desc_IronIngot_C'
const recipes: Record<string, string> = {
  [ingot]: 'Recipe_IngotIron_C',
  [plate]: 'Recipe_IronPlate_C',
  [rod]: 'Recipe_IronRod_C',
  [screw]: 'Recipe_Screw_C',
  [DEFAULT_ITEM]: 'Recipe_IronPlateReinforced_C',
}

// Two assembly lines on a single four-by-four base. Reserve the outer
// columns for shafts, including a full-height ore riser in the NW corner.
// The plate feed bypasses the rod constructors on the fourth floor.
export function ironExpansion(a: LayoutGuide, c: GuideSettings, previous?: Arrangement) {
  if (
    !c.pad ||
    c.pad.width < 4 ||
    c.pad.depth < 4 ||
    c.floorLimit < 5 ||
    c.gap > 1 ||
    c.smoke !== 'vents'
  )
    return
  const q = a.outputs[DEFAULT_ITEM] / 5
  if (
    !(q > 1 && q <= 2) ||
    Object.keys(a.outputs).length !== 1 ||
    Math.abs(a.required[IRON_ORE] - 60 * q) > 0.00001
  )
    return
  const source = a.blocks.filter((b) => b.region === 'source')
  if (source.length !== 1 || source[0].item !== IRON_ORE) return
  const width = 8 * c.pad.width,
    depth = 8 * c.pad.depth
  if (width * depth * 5 > 4200 * 64) return
  const settings = guideRouteSettings(c, previous)
  const decks: Deck[] = [
    'Final assembly',
    'Screws',
    'Plates',
    'Rods and ingot split',
    'Open roof · Smelting',
  ].map((name, i) => ({ floor: i + 1, name, x: 0, z: 0, width, depth, y: i * settings.height }))
  const net = beltNetwork(decks, settings)
  const { belt, port, lift, fitting } = net
  const tasks = a.blocks
    .filter((b) => b.region !== 'source')
    .flatMap((b) => b.steps.flatMap((t) => Array.from({ length: t.count * b.repeat }, () => ({ b, t }))))
  if (tasks.some(({ t }) => t.recipe?.id !== recipes[t.item] || t.factor !== 1)) return
  const count = (item: string) => tasks.filter((u) => u.t.item === item).length
  const smelters = count(ingot),
    lines = count(plate)
  if (
    ![3, 4].includes(smelters) ||
    ![2, 3].includes(lines) ||
    count(screw) !== lines ||
    count(rod) !== 2 ||
    count(DEFAULT_ITEM) !== 2
  )
    return
  const used = new Set<(typeof tasks)[number]>()
  const production = (id: string, item: string, rate: number, z: number, floor: number) => {
    const unit = tasks.find(
      (u) => !used.has(u) && u.t.item === item && Math.abs(u.t.rate / u.t.count - rate) < 0.00001,
    )
    const reverse = item === DEFAULT_ITEM || item === rod
    if (unit) {
      used.add(unit)
      net.machines.push({
        id,
        item,
        type: unit.t.machine!,
        blockId: unit.b.id,
        x: 16,
        z,
        y: decks[floor - 1].y,
        floor,
        yaw: reverse ? 180 : 0,
      })
    }
    return {
      inlet: (offset = 0) =>
        port(id, reverse ? (item === DEFAULT_ITEM ? 21.5 : 19) : 13, z + offset, floor),
      outlet: port(
        id,
        reverse ? (item === DEFAULT_ITEM ? 10.5 : 13) : item === ingot ? 18 : 19,
        z,
        floor,
      ),
    }
  }
  const split = (id: string, x: number, z: number, floor: number, heading: number) =>
    fitting(port(id, x, z, floor), 'splitter', heading)
  const merge = (id: string, x: number, z: number, floor: number, heading: number) =>
    fitting(port(id, x, z, floor), 'merger', heading)
  const balanced = settings.distribution === 'balanced'
  const bridge = settings.bridge
  const ore = port('ore-up', 4, 5, 1)
  belt(port(source[0].id, 0, 5, 1), ore, IRON_ORE, 60 * q)
  const feed = lift(ore, IRON_ORE, 60 * q, 5, 0, balanced ? 90 : 0)
  const levels = smelters === 3 ? [5, 16, 27] : [5, 12, 20, 27]
  const units = levels.map((z, i) => production('smelt-' + i, ingot, (60 * q) / smelters, z, 5))
  if (balanced) {
    const divider = split('ore-split', 9, 16, 5, 0)
    belt(feed, divider, IRON_ORE, 60 * q, [4, 16])
    if (smelters === 3) {
      units.forEach((unit, i) => belt(divider, unit.inlet(), IRON_ORE, 20 * q, [9, levels[i]]))
    } else {
      for (const [i, z] of [12, 20].entries()) {
        const branch = split('half-' + i, 9, z, 5, i ? 90 : 270)
        belt(divider, branch, IRON_ORE, 30 * q)
        for (const j of [2 * i, 2 * i + 1])
          belt(branch, units[j].inlet(), IRON_ORE, 15 * q, [9, levels[j]])
      }
    }
  } else {
    let from = feed
    for (let i = 0; i < smelters - 1; i++) {
      const divider = split('ore-' + i, 9, levels[i], 5, i === 0 ? 0 : 90)
      belt(from, divider, IRON_ORE, ((smelters - i) * 60 * q) / smelters)
      belt(divider, units[i].inlet(), IRON_ORE, (60 * q) / smelters)
      from = divider
    }
    belt(from, units.at(-1)!.inlet(), IRON_ORE, (60 * q) / smelters, [9, 27])
  }
  const head = merge('ingots-1', 23, levels[1], 5, 90)
  belt(units[0].outlet, head, ingot, (60 * q) / smelters, [23, 5])
  belt(units[1].outlet, head, ingot, (60 * q) / smelters)
  const joined = merge('ingots-out', 23, 27, 5, 0)
  if (smelters === 4) {
    const tail = merge('ingots-2', 23, 20, 5, 90)
    belt(head, tail, ingot, 30 * q)
    belt(units[2].outlet, tail, ingot, 15 * q)
    belt(tail, joined, ingot, 45 * q)
  } else belt(head, joined, ingot, 40 * q)
  belt(units.at(-1)!.outlet, joined, ingot, (60 * q) / smelters)
  const down = port('ingot-feed', 27.5, 22, 5)
  belt(joined, down, ingot, 60 * q, [27.5, 27])
  const all = lift(down, ingot, 60 * q, 4, 270, 180)
  const first = split('first', 23, 22, 4, 180)
  belt(all, first, ingot, 60 * q)
  let toPlates: Port, rods: Port
  if (balanced) {
    const quarter = split('quarter', 23, 28, 4, 90)
    toPlates = merge('three-quarters', 16, 22, 4, 180)
    belt(first, quarter, ingot, 30 * q)
    belt(first, toPlates, ingot, 30 * q)
    belt(quarter, toPlates, ingot, 15 * q, [16, 28])
    rods = split('rod-input', 23, 11, 4, 180)
    belt(quarter, rods, ingot, 15 * q, [30.5, 28], [30.5, 11])
  } else {
    rods = split('rod-input', 23, 16, 4, 270)
    belt(first, rods, ingot, 15 * q)
    toPlates = first
  }
  const rodOut = merge('rod-merge', 9, 16, 4, 180)
  for (const z of [6, 16]) {
    const unit = production('rod-' + z, rod, 7.5 * q, z, 4)
    belt(rods, unit.inlet(), ingot, 7.5 * q, [23, z])
    belt(unit.outlet, rodOut, rod, 7.5 * q, [9, z])
  }
  const rodShaft = port('rod-down', 2, 16, 4)
  belt(rodOut, rodShaft, rod, 15 * q)
  const rodSupply = lift(rodShaft, rod, 15 * q, 2, 180, 0)
  const plateShaft = port('plate-stock', 5.5, 22, 4)
  belt(toPlates, plateShaft, ingot, 45 * q)
  const stock = lift(plateShaft, ingot, 45 * q, 3, 180, 270)
  const plates = split('plate-input', 9, 16, 3, 0)
  belt(stock, plates, ingot, 45 * q, [5.5, 16])
  const outer = bridge ? [10, 22] : [6, 26]
  const lanes = lines === 2 ? outer : bridge ? [5, 16, 27] : [6, 16, 26]
  const plateMachines = lanes.map((z, i) => production('plate-' + i, plate, (30 * q) / lines, z, 3))
  plateMachines.forEach((unit, i) => belt(plates, unit.inlet(), ingot, (45 * q) / lines, [9, lanes[i]]))
  const plateOut = lines === 3 ? split('plate-dispatch', 23, 16, 3, 0) : undefined
  if (plateOut) belt(plateMachines[1].outlet, plateOut, plate, 10 * q)
  const supplies = outer.map((z, i) => {
    const end = port('plate-out-' + i, 29, z, 3)
    if (plateOut) {
      const join = merge('plates-' + i, 23, z, 3, 0)
      belt(plateMachines[i * 2].outlet, join, plate, 10 * q, [23, lanes[i * 2]])
      belt(plateOut, join, plate, 5 * q)
      belt(join, end, plate, 15 * q)
    } else belt(plateMachines[i].outlet, end, plate, 15 * q)
    return lift(end, plate, 15 * q, 1, 0, 180)
  })
  const screws = split('screw-input', 9, 16, 2, 0)
  belt(rodSupply, screws, rod, 15 * q)
  const combined = merge('screws', 23, 16, 2, 0)
  for (const z of lines === 2 ? [9, 23] : [5, 16, 27]) {
    const unit = production('screw-' + z, screw, (60 * q) / lines, z, 2)
    belt(screws, unit.inlet(), rod, (15 * q) / lines, [9, z])
    belt(unit.outlet, combined, screw, (60 * q) / lines, [23, z])
  }
  const chute = port('screw-out', 30, 16, 2)
  belt(combined, chute, screw, 60 * q)
  const supply = lift(chute, screw, 60 * q, 1, 0, 180)
  const dispatch = split('dispatch', 26, 16, 1, 180)
  belt(supply, dispatch, screw, 60 * q)
  const output = merge('finished', 6, 16, 1, 180)
  for (const [i, sign] of [-1, 1].entries()) {
    const z = 16 + sign * 8
    const unit = production('assemble-' + i, DEFAULT_ITEM, 2.5 * q, z, 1)
    const offset = sign * (bridge ? 2 : -2)
    belt(supplies[i], unit.inlet(-offset), plate, 15 * q)
    if (bridge) {
      const heading = i ? 90 : 270
      const start = port('bridge-up-' + i, 26, 16 + 4 * sign, 1)
      const end = port('bridge-down-' + i, 26, z + offset, 1, 4)
      belt(dispatch, start, screw, 30 * q)
      belt(lift(start, screw, 30 * q, 1, heading, heading, 4), end, screw, 30 * q)
      belt(lift(end, screw, 30 * q, 1, heading, 180), unit.inlet(offset), screw, 30 * q)
    } else belt(dispatch, unit.inlet(offset), screw, 30 * q, [26, z + offset])
    belt(unit.outlet, output, DEFAULT_ITEM, 2.5 * q, [6, z])
  }
  belt(output, port('output', 0, 16, 1), DEFAULT_ITEM, 5 * q)
  if (used.size !== tasks.length) return
  const notes = [
    'Bring ' +
      fmt(60 * q) +
      ' ore/min to L1 on the west edge. Smelt on the open roof. Lower the ingots one floor to F4.',
    balanced
      ? 'On F4 split the ingots twice. Send ' +
        fmt(15 * q) +
        ' ingots/min to rods and merge the remaining ' +
        fmt(45 * q) +
        '/min for plates.'
      : 'Let the rods fill on F4. The remaining ' + fmt(45 * q) + ' ingots/min go to plates on F3.',
    bridge
      ? 'Feed plates to the inner ports of the two assemblers. Raise each screw feed 4 m to the outside port.'
      : 'Feed screws to the inner ports and plates to the outer ports. No raised crossings.',
    'Use separate plate lifts from F3 and one screw lift from F2. Collect ' +
      fmt(5 * q) +
      ' reinforced plates/min on the west edge of F1.',
  ]
  if (settings.height > 12)
    notes.push('L1 spans ' + settings.height * 4 + ' m. Use lift floor holes or staged lifts.')
  return { mode: 'reinforced' as const, route: net.finish(notes) }
}
