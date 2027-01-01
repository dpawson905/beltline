import type { Lesson } from '../src/builder/lessons'
import { reroute } from '../src/builder/route'
import { MERGER, SPLITTER, type Board, type Part } from '../src/builder/workshop'

export const smelter = 'Build_SmelterMk1_C',
  constructor = 'Build_ConstructorMk1_C',
  assembler = 'Build_AssemblerMk1_C'
type Row = [
  id: string,
  type: string,
  x: number,
  z: number,
  turn?: number,
  recipe?: string,
  clock?: number,
]
type Wire = [from: string, a: number, to: string, z: number]
const answers: Record<string, [Row[], Wire[]]> = {
  ingots: [
    [['s', smelter, 0, 0, 0, 'Recipe_IngotIron_C']],
    [
      ['in', 0, 's', 0],
      ['s', 1, 'out', 0],
    ],
  ],
  split: [
    [
      ['f', SPLITTER, -11, 0],
      ['a', smelter, 0, -5, 0, 'Recipe_IngotIron_C'],
      ['c', smelter, 0, 5, 0, 'Recipe_IngotIron_C'],
      ['m', MERGER, 11, 0],
    ],
    [
      ['in', 0, 'f', 0],
      ['f', 3, 'a', 0],
      ['f', 2, 'c', 0],
      ['a', 1, 'm', 2],
      ['c', 1, 'm', 1],
      ['m', 3, 'out', 0],
    ],
  ],
  plates: [
    [
      ['s', smelter, -7, 0, 0, 'Recipe_IngotIron_C'],
      ['p', constructor, 6, 0, 0, 'Recipe_IronPlate_C'],
    ],
    [
      ['in', 0, 's', 0],
      ['s', 1, 'p', 0],
      ['p', 1, 'out', 0],
    ],
  ],
  screws: [
    [
      ['s', smelter, -7, -8, 0, 'Recipe_IngotIron_C', 33.333333],
      ['r', constructor, 6, -8, 0, 'Recipe_IronRod_C', 66.666667],
      ['w', constructor, 0, 8, 2, 'Recipe_Screw_C', 100],
    ],
    [
      ['in', 0, 's', 0],
      ['s', 1, 'r', 0],
      ['r', 1, 'w', 0],
      ['w', 1, 'out', 0],
    ],
  ],
  reinforced: [
    [
      ['s', smelter, -17, 0, 0, 'Recipe_IngotIron_C'],
      ['f', SPLITTER, -10, 0],
      ['p', constructor, -2, -6, 0, 'Recipe_IronPlate_C', 75],
      ['r', constructor, -10, 9, 1, 'Recipe_IronRod_C', 50],
      ['w', constructor, -1, 17, 0, 'Recipe_Screw_C', 75],
      ['a', assembler, 14, -4, 0, 'Recipe_IronPlateReinforced_C', 50],
    ],
    [
      ['in', 0, 's', 0],
      ['s', 1, 'f', 0],
      ['f', 3, 'p', 0],
      ['f', 2, 'r', 0],
      ['r', 1, 'w', 0],
      ['p', 1, 'a', 0],
      ['w', 1, 'a', 1],
      ['a', 2, 'out', 0],
    ],
  ],
}
export function solutions({ id, board }: Lesson): Board {
  const [rows, wires] = answers[id]
  return reroute({
    ...board,
    parts: [
      ...board.parts.map((p) => (id === 'reinforced' && p.id === 'out' ? { ...p, z: -4 } : p)),
      ...rows.map(([id, type, x, z, turn = 0, recipe, clock]): Part => ({
        id,
        type,
        x,
        z,
        turn,
        floor: 1,
        ...(recipe ? { recipe } : {}),
        ...(clock ? { clock } : {}),
      })),
    ],
    belts: wires.map(([part, port, to, z], i) => ({
      id: 'b' + i,
      from: { part, port },
      to: { part: to, port: z },
      tier: board.belt,
    })),
  })
}
