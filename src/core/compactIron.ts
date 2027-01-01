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
const near = (a: number, b: number) => Math.abs(a - b) < 0.00001

// Inside a four-foundation square, stage the inputs in the outside
// columns. All production equipment stands on the two continuous inner
// columns. The miner remains at its node, with one delivery at the west edge.
export function compactIron(a: LayoutGuide, c: GuideSettings, previous?: Arrangement) {
  if (
    !c.pad ||
    c.pad.width < 4 ||
    c.pad.depth < 4 ||
    c.floorLimit < 3 ||
    c.gap > 1 ||
    c.smoke !== 'vents'
  )
    return
  const { width: w, depth: d } = c.pad
  const width = w * 8,
    depth = d * 8,
    wide = d >= 5
  const source = a.blocks.filter((b) => b.region === 'source')
  if (source.length !== 1 || source[0].item !== IRON_ORE) return
  const split = c.source === 'split'
  const starter =
    split &&
    !c.goals.length &&
    !c.shared &&
    near(a.outputs[plate], 40 / 3) &&
    near(a.outputs[rod], 20) &&
    near(a.outputs[screw], 80)
  const q = starter ? 1 : a.outputs[DEFAULT_ITEM] / 5
  const dedicated = split && !starter && !c.shared
  if (
    !(q > 0) ||
    q > 1 ||
    !near(a.required[IRON_ORE], 60 * q) ||
    Object.keys(a.outputs).length !== (starter ? 3 : 1)
  )
    return
  const top = starter && !wide ? 4 : 3
  if (c.floorLimit < top || w * d * top > 4200) return
  const options = guideRouteSettings(c, previous)
  const decks: Deck[] = Array.from({ length: top }, (_, i) => ({
    floor: i + 1,
    x: 0,
    z: 0,
    width,
    depth,
    y: i * options.height,
    name:
      i + 1 === top
        ? 'Open roof · Smelting'
        : starter
          ? i === 0
            ? 'Plates and screws'
            : wide
              ? 'Rods for both lines'
              : i === 1
                ? 'Rods for screws'
                : 'Rods for storage'
          : i === 0
            ? 'Screws and final assembly'
            : 'Plates and rods',
  }))
  const net = beltNetwork(
    decks,
    starter ? { ...options, distribution: 'balanced', bridge: false } : options,
  )
  const { port, belt, lift, fitting } = net
  const tasks = a.blocks
    .filter((b) => b.region !== 'source')
    .flatMap((b) => b.steps.flatMap((t) => Array.from({ length: t.count * b.repeat }, () => ({ b, t }))))
  const count = (id: string) => tasks.filter((u) => u.t.item === id).length
  if (
    (starter && tasks.length !== 10) ||
    (!starter &&
      (count(DEFAULT_ITEM) !== 1 ||
        count(rod) !== 1 ||
        count(plate) > 2 ||
        count(screw) > 2 ||
        count(ingot) > (dedicated ? 3 : 2)))
  )
    return
  if (tasks.some(({ t }) => t.recipe?.id !== recipes[t.item] || t.factor !== 1)) return
  const selected = new Set<(typeof tasks)[number]>()
  const mid = width / 2,
    west = mid - 7,
    east = mid + 7,
    right = width - 4
  function build(
    id: string,
    item: string,
    rate: number,
    x: number,
    z: number,
    floor: number,
    yaw = 0,
    branch?: string,
  ) {
    const unit = tasks.find(
      (u) =>
        !selected.has(u) &&
        u.t.item === item &&
        near(u.t.rate / u.t.count, rate) &&
        (!branch || u.b.id.includes(branch)),
    )
    if (unit) {
      selected.add(unit)
      net.machines.push({
        id,
        item,
        blockId: unit.b.id,
        type: unit.t.machine!,
        x,
        z,
        floor,
        y: decks[floor - 1].y,
        yaw,
      })
    }
    const dir = yaw === 0 ? 1 : -1
    return {
      input: (offset = 0) => port(id, x - dir * (item === DEFAULT_ITEM ? 5.5 : 3), z + offset, floor),
      output: port(id, x + dir * (item === DEFAULT_ITEM ? 5.5 : item === ingot ? 2 : 3), z, floor),
    }
  }
  const splitAt = (id: string, x: number, z: number, f: number, heading: number) =>
    fitting(port(id, x, z, f), 'splitter', heading)
  const mergeAt = (id: string, x: number, z: number, f: number, heading: number) =>
    fitting(port(id, x, z, f), 'merger', heading)
  function lower(
    from: Port,
    id: string,
    item: string,
    rate: number,
    x: number,
    z: number,
    floor: number,
    input: number,
    output: number,
    ...via: [number, number][]
  ) {
    const inlet = port(id, x, z, from.floor)
    belt(from, inlet, item, rate, ...via)
    return lift(inlet, item, rate, floor, input, output)
  }
  const balanced = options.distribution === 'balanced'
  const divide = dedicated && balanced
  const ore = port('ore-up', divide ? 6 : 4, starter && wide ? 26 : 14, 1)
  belt(port(source[0].id, 0, ore.z, 1), ore, IRON_ORE, 60 * q)
  const feed = lift(ore, IRON_ORE, 60 * q, top, 0, divide ? 270 : 0)
  const notes: string[] = []
  if (starter) {
    const divider = splitAt('ore-split', west, feed.z, top, 0)
    belt(feed, divider, IRON_ORE, 60)
    function smelt(item: string, z: number, floor: number) {
      const smelter = build('smelt-' + item, ingot, 20, mid, z, top, 0, item)
      belt(divider, smelter.input(), IRON_ORE, 20, [west, z])
      return lower(smelter.output, 'feed-' + item, ingot, 20, right, z, floor, 0, 180)
    }
    const plateFeed = smelt(plate, 26, 1)
    const rods = smelt(rod, wide ? 34 : 14, top - 1)
    const screwStock = smelt(screw, wide ? 10 : 5, 2)
    const plates = build('plates', plate, 40 / 3, mid, 26, 1, 180)
    belt(plateFeed, plates.input(), ingot, 20)
    belt(
      plates.output,
      port('plate-output', 0, wide ? 21 : 26, 1),
      plate,
      40 / 3,
      ...(wide
        ? ([
            [west, 26],
            [west, 21],
          ] as [number, number][])
        : []),
    )

    const rodDeck = top - 1,
      rodZ = wide ? 34 : 10
    const stockSplit = splitAt('rod-input', east, rods.z, rodDeck, 180)
    const stockMerge = mergeAt('rods', west, rodZ, rodDeck, 180)
    belt(rods, stockSplit, ingot, 20)
    for (const z of wide ? [24, 34] : [10, 20]) {
      const line = build('rods-' + z, rod, 10, mid, z, rodDeck, 180, rod)
      belt(stockSplit, line.input(), ingot, 10, [east, z])
      belt(line.output, stockMerge, rod, 10, [west, z])
    }
    const stock = lower(stockMerge, 'rod-out', rod, 20, 4, rodZ, 1, 180, 180)
    belt(stock, port('rod-output', 0, rodZ, 1), rod, 20)

    const screwSplit = splitAt('screw-stock', east, screwStock.z, 2, 180)
    belt(screwStock, screwSplit, ingot, 20)
    const screwMerge = mergeAt('screws', east, 9.5, 1, 0)
    for (const [index, z] of (wide ? [5, 14] : [5, 19]).entries()) {
      const line = build('screw-rods-' + z, rod, 10, mid, z, 2, 180, screw)
      belt(screwSplit, line.input(), ingot, 10, [east, z])
      const drop = lower(line.output, 'screw-stock-' + index, rod, 10, 4, z, 1, 180, 0)
      const target = index === 0 ? 5 : 14
      const unit = build('screws-' + index, screw, 40, mid, target, 1)
      belt(
        drop,
        unit.input(),
        rod,
        10,
        ...(target === z
          ? []
          : ([
              [west, z],
              [west, target],
            ] as [number, number][])),
      )
      belt(unit.output, screwMerge, screw, 40, [east, target])
    }
    belt(screwMerge, port('screw-output', width, screwMerge.z, 1), screw, 80)
    notes.push(
      'Lift 60 ore/min to F' +
        top +
        '. Use all three exits of the roof splitter to supply 20/min to each smelter.',
      'Clock the smelters, plate constructor and four rod constructors at 66.667%. Keep the two rod lines for screws separate from the rods for storage.',
      'Collect 13⅓ plates and 20 rods/min on the west edge. Take 80 screws/min east on a Mk.2 belt or faster.',
    )
  } else {
    let plateStock: Port, rodStock: Port
    const plateZ = options.bridge ? 22 : 26
    const stockZ = count(plate) === 1 ? plateZ : 21
    if (dedicated) {
      // Three smelters consume 15, 22.5 and 22.5 ore. For immediate
      // balance split 1/2 twice, merge 3/4, then split the plate feed.
      const x = mid + (divide ? 1.5 : 0),
        sx = x - 7,
        mx = x + 7
      let passage: Port, branch: Port
      if (divide) {
        const half = splitAt('ore-split', feed.x, 5, 3, 270)
        branch = splitAt('quarter', sx, 5, 3, 0)
        const join = mergeAt('three-quarters', sx, 11, 3, 90)
        passage = splitAt('plate-smelters', sx, 17, 3, 90)
        belt(feed, half, IRON_ORE, 60 * q)
        belt(half, branch, IRON_ORE, 30 * q)
        belt(half, join, IRON_ORE, 30 * q, [1.5, 5], [1.5, 11])
        belt(branch, join, IRON_ORE, 15 * q)
        belt(join, passage, IRON_ORE, 45 * q)
      } else {
        passage = branch = splitAt('ore-split', sx, 14, 3, 0)
        belt(feed, passage, IRON_ORE, 60 * q)
      }
      const low = build('smelt-rods', ingot, 15 * q, x, 5, 3)
      belt(branch, low.input(), IRON_ORE, 15 * q, [sx, 5])
      rodStock = lower(low.output, 'rod-feed', ingot, 15 * q, right, 5, 2, 0, 180)
      const last = passage.z + 8
      const high = mergeAt('ingots', mx, last, 3, 90)
      for (const z of [passage.z, last]) {
        const unit = build('smelt-' + z, ingot, 22.5 * q, x, z, 3)
        belt(passage, unit.input(), IRON_ORE, 22.5 * q, [sx, z])
        belt(unit.output, high, ingot, 22.5 * q, [mx, z])
      }
      plateStock = lower(high, 'plate-feed', ingot, 45 * q, 4, stockZ, 2, 270, 0, [mx, 29.5], [4, 29.5])
      notes.push(
        divide
          ? 'Halve the ore, halve one branch again and merge three quarters. Split that feed between the two plate smelters.'
          : 'Let the rod smelter fill first. Its 15/min clock leaves 45/min for the other two smelters.',
      )
    } else if (count(ingot) === 1) {
      const z = balanced ? 5 : 14
      const unit = build('smelt-a', ingot, 60 * q, mid, z, 3)
      const first = splitAt('first', east, z, 3, 0)
      if (balanced) belt(feed, unit.input(), IRON_ORE, 60 * q, [west, 14], [west, z])
      else belt(feed, unit.input(), IRON_ORE, 60 * q)
      belt(unit.output, first, ingot, 60 * q)
      if (balanced) {
        const quarter = splitAt('quarter', east, 14, 3, 90)
        const high = mergeAt('ingots', east, stockZ, 3, 180)
        belt(first, quarter, ingot, 30 * q)
        belt(first, high, ingot, 30 * q, [width - 1.5, z], [width - 1.5, stockZ])
        belt(quarter, high, ingot, 15 * q)
        rodStock = lower(quarter, 'rod-feed', ingot, 15 * q, right, 14, 2, 0, 180)
        plateStock = lower(high, 'plate-feed', ingot, 45 * q, 4, stockZ, 2, 180, 0)
        notes.push(
          'Split the ingots twice. Send one quarter to rods and merge the other three quarters for plates.',
        )
      } else {
        rodStock = lower(first, 'rod-feed', ingot, 15 * q, right, 14, 2, 0, 180)
        plateStock = lower(first, 'plate-feed', ingot, 45 * q, 4, stockZ, 2, 180, 0, [east, stockZ])
        notes.push(
          'Split the smelter output. Once the rod feed fills, three quarters of the ingots flow to plates.',
        )
      }
    } else {
      const intake = splitAt('ore-split', west, 14, 3, 0)
      belt(feed, intake, IRON_ORE, 60 * q)
      const first = build('smelt-a', ingot, 30 * q, mid, 5, 3)
      const second = build('smelt-b', ingot, 30 * q, mid, 14, 3)
      belt(intake, first.input(), IRON_ORE, 30 * q, [west, 5])
      belt(intake, second.input(), IRON_ORE, 30 * q)
      const high = mergeAt('ingots', east, 14, 3, 90)
      belt(second.output, high, ingot, 30 * q)
      if (balanced) {
        const half = splitAt('first', east, 5, 3, 0)
        belt(first.output, half, ingot, 30 * q)
        belt(half, high, ingot, 15 * q)
        rodStock = lower(half, 'rod-feed', ingot, 15 * q, right, 5, 2, 0, 180)
        plateStock = lower(high, 'plate-feed', ingot, 45 * q, 4, stockZ, 2, 180, 0, [east, stockZ])
        notes.push(
          'Split one smelter output in half. Send one half to rods and merge the other half with the second smelter for plates.',
        )
      } else {
        belt(first.output, high, ingot, 30 * q, [east, 5])
        const divider = splitAt('first', east, stockZ, 3, 90)
        belt(high, divider, ingot, 60 * q)
        rodStock = lower(divider, 'rod-feed', ingot, 15 * q, right, 5, 2, 270, 180, [right, stockZ])
        plateStock = lower(divider, 'plate-feed', ingot, 45 * q, 4, stockZ, 2, 180, 0)
        notes.push(
          'Merge both smelter outputs. Let the rod line fill so three quarters of the ingots flow to plates.',
        )
      }
    }
    const rods = build('rods', rod, 15 * q, mid, 5, 2, 180)
    if (rodStock.z !== 5) belt(rodStock, rods.input(), ingot, 15 * q, [east, rodStock.z], [east, 5])
    else belt(rodStock, rods.input(), ingot, 15 * q)
    const screwStock = lower(rods.output, 'rod-out', rod, 15 * q, 4, 5, 1, 180, 0)
    let plateMerge: Port
    if (count(plate) === 1) {
      const unit = build('plate-a', plate, 30 * q, mid, plateZ, 2)
      belt(plateStock, unit.input(), ingot, 45 * q)
      plateMerge = unit.output
    } else {
      const plates = splitAt('plate-split', west, 21, 2, 0)
      plateMerge = mergeAt('plates', east, plateZ, 2, 0)
      belt(plateStock, plates, ingot, 45 * q)
      for (const z of [16, 26]) {
        const unit = build('plate-' + z, plate, 15 * q, mid, z, 2)
        belt(plates, unit.input(), ingot, 22.5 * q, [west, z])
        belt(unit.output, plateMerge, plate, 15 * q, [east, z])
      }
    }
    const supply = lower(plateMerge, 'plate-out', plate, 30 * q, width - 2, plateMerge.z, 1, 0, 180)
    const assembly = build('assemble', DEFAULT_ITEM, 5 * q, mid, 24, 1, 180)
    belt(supply, assembly.input(options.bridge ? -2 : 2), plate, 30 * q)
    let merge: Port
    if (count(screw) === 1) {
      const unit = build('screw-a', screw, 60 * q, mid, 5, 1)
      belt(screwStock, unit.input(), rod, 15 * q)
      merge = unit.output
    } else {
      const screwSplit = splitAt('rod-split', west, 5, 1, 0)
      belt(screwStock, screwSplit, rod, 15 * q)
      merge = mergeAt('screws', east, 9.5, 1, 0)
      for (const z of [5, 14]) {
        const unit = build('screw-' + z, screw, 30 * q, mid, z, 1)
        belt(screwSplit, unit.input(), rod, 7.5 * q, [west, z])
        belt(unit.output, merge, screw, 30 * q, [east, z])
      }
    }
    const x = width - 4.5
    if (options.bridge) {
      const start = port('bridge-up', x, merge.z, 1),
        end = port('bridge-down', x, 26, 1, 4)
      belt(merge, start, screw, 60 * q)
      belt(lift(start, screw, 60 * q, 1, 0, 90, 4), end, screw, 60 * q)
      belt(lift(end, screw, 60 * q, 1, 90, 180), assembly.input(2), screw, 60 * q)
    } else belt(merge, assembly.input(-2), screw, 60 * q, [x, merge.z], [x, 22])
    belt(assembly.output, port('output', 0, 24, 1), DEFAULT_ITEM, 5 * q)
    notes.push(
      'Lift ' +
        fmt(60 * q) +
        ' ore/min from the west edge to F3. Lower ingots to rods and plates on F2. Collect the finished plates on the west edge of F1.',
      options.bridge
        ? 'Lift screws 4 m over the plate feed at the east edge, then drop to the south assembler input.'
        : 'Connect the screw belt directly to the north input and plates to the south input.',
    )
  }
  if (selected.size !== tasks.length) return
  return { mode: starter ? ('three-way' as const) : ('reinforced' as const), route: net.finish(notes) }
}
