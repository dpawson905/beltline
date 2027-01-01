import {
  emptyBoard,
  INPUT,
  MERGER,
  OUTPUT,
  settle,
  SPLITTER,
  type Board,
  type Part,
} from './workshop.ts'

export type Lesson = {
  id: string
  name: string
  goal: string
  teach: string[]
  kit: string[]
  recipes: string[]
  board: Board
  // The third star: solve it with no more belt than this, in meters.
  belt: number
}
const smelter = 'Build_SmelterMk1_C',
  constructor = 'Build_ConstructorMk1_C',
  assembler = 'Build_AssemblerMk1_C'
const edge = (id: string, type: string, x: number, z: number, item?: string, rate?: number): Part => ({
  id,
  type,
  x,
  z,
  turn: 0,
  floor: 1,
  ...(item ? { item, rate } : {}),
})
const start = (name: string, item: string, rate: number, parts: Part[], tier = 1, belt = 1): Board => ({
  ...emptyBoard(name, tier),
  belt,
  parts: parts.map((p) => settle(emptyBoard(name, tier), p)),
  goal: { item, rate },
})
const ore = 'Desc_OreIron_C'
export const lessons: Lesson[] = [
  {
    id: 'ingots',
    name: 'First ingots',
    goal: 'Turn 30 iron ore into 30 ingots per minute.',
    teach: [
      'Pick the smelter in the parts tray, then click the middle of the floor.',
      'Orange dots are outputs and blue dots are inputs. Drag from the ore input to the smelter.',
      'Drag from the smelter to the output on the right. Watch the ingots move.',
    ],
    kit: [smelter],
    recipes: ['Recipe_IngotIron_C'],
    board: start('First ingots', 'Desc_IronIngot_C', 30, [
      edge('in', INPUT, -16, 0, ore, 30),
      edge('out', OUTPUT, 16, 0),
    ]),
    belt: 30,
  },
  {
    id: 'split',
    name: 'Share the load',
    goal: 'One smelter handles 30 ore. Turn 60 into ingots with two.',
    teach: [
      'Place a splitter near the ore. It shares what comes in between its outputs.',
      'Place two smelters side by side and feed each from the splitter.',
      'A merger joins both ingot belts into one. Run it to the output.',
    ],
    kit: [smelter, SPLITTER, MERGER],
    recipes: ['Recipe_IngotIron_C'],
    board: start('Share the load', 'Desc_IronIngot_C', 60, [
      edge('in', INPUT, -16, 0, ore, 60),
      edge('out', OUTPUT, 16, 0),
    ]),
    belt: 60,
  },
  {
    id: 'plates',
    name: 'Iron plates',
    goal: 'Chain two machines to make 20 iron plates per minute.',
    teach: [
      'Ore becomes ingots in a smelter, and ingots become plates in a constructor.',
      'Place the smelter, then the constructor after it. Pick “Iron Plate” for the constructor.',
      'Press R to turn a part. Keep belts short and straight for the third star.',
    ],
    kit: [smelter, constructor],
    recipes: ['Recipe_IngotIron_C', 'Recipe_IronPlate_C'],
    board: start('Iron plates', 'Desc_IronPlate_C', 20, [
      edge('in', INPUT, -16, 0, ore, 30),
      edge('out', OUTPUT, 16, 0),
    ]),
    belt: 30,
  },
  {
    id: 'screws',
    name: 'Slow it down',
    goal: 'Make 40 screws per minute from only 10 ore. Every machine should stay busy.',
    teach: [
      'Three steps: ingots, then rods, then screws.',
      'With 10 ore the smelter would wait most of the time. Select it and lower its clock to 33.333%.',
      'Rods need 66.667%. Matching clocks saves power and earns the second star.',
    ],
    kit: [smelter, constructor],
    recipes: ['Recipe_IngotIron_C', 'Recipe_IronRod_C', 'Recipe_Screw_C'],
    board: start('Slow it down', 'Desc_IronScrew_C', 40, [
      edge('in', INPUT, -16, -8, ore, 10),
      edge('out', OUTPUT, -16, 8),
    ]),
    belt: 58,
  },
  {
    id: 'reinforced',
    name: 'Reinforced plates',
    goal: 'Bring plates and screws together: 2.5 reinforced plates per minute.',
    teach: [
      'Split the ingots. One branch makes plates, the other makes rods and then screws.',
      'Clocks: plates 75%, rods 50%, screws 75%, assembler 50%.',
      'Uneven splits are fine. When the rod branch is full, the rest goes to plates.',
    ],
    kit: [smelter, constructor, assembler, SPLITTER, MERGER],
    recipes: [
      'Recipe_IngotIron_C',
      'Recipe_IronPlate_C',
      'Recipe_IronRod_C',
      'Recipe_Screw_C',
      'Recipe_IronPlateReinforced_C',
    ],
    board: start(
      'Reinforced plates',
      'Desc_IronPlateReinforced_C',
      2.5,
      [edge('in', INPUT, -24, 0, ore, 30), edge('out', OUTPUT, 24, 0)],
      3,
    ),
    belt: 80,
  },
]
