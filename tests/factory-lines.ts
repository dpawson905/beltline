import { reroute } from '../src/builder/route'
import { emptyBoard, INPUT, OUTPUT, settle, type Board, type Part } from '../src/builder/workshop'
import { constructor, smelter } from './builder-solutions'

const edge = (id: string, type: string, x: number, item?: string, rate?: number): Part => ({
  id,
  type,
  x,
  z: 0,
  turn: 0,
  floor: 1,
  item,
  rate,
})
// One machine between an input and an output.
function line(name: string, type: string, recipe: string, item: string, rate: number): Board {
  const b = emptyBoard(name, 1)
  b.parts = [
    edge('in', INPUT, -16, item, rate),
    { id: 'm', type, x: 0, z: 0, turn: 0, floor: 1, recipe },
    edge('out', OUTPUT, 16),
  ].map((p) => settle(b, p))
  b.belts = [
    { id: 'a', from: { part: 'in', port: 0 }, to: { part: 'm', port: 0 }, tier: 1 },
    { id: 'b', from: { part: 'm', port: 1 }, to: { part: 'out', port: 0 }, tier: 1 },
  ]
  return reroute(b)
}
export const shelf: Record<string, Board> = {
  ingots: line('Ingots', smelter, 'Recipe_IngotIron_C', 'Desc_OreIron_C', 30),
  plates: line('Plates', constructor, 'Recipe_IronPlate_C', 'Desc_IronIngot_C', 30),
  rods: line('Rods', constructor, 'Recipe_IronRod_C', 'Desc_IronIngot_C', 15),
}
