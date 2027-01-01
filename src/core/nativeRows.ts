import type { Step } from './plan'
import type { Guide } from './guide'
import type { Project } from './project'
import type { Route, Distribution } from './routing'
import type { Amounts } from './catalog'

export type Batch = { recipe: string; clock: number; count: number; boost: number; floor?: number }
export type RowRequest = { tier: number; belt: number; pipe: number; batches: Batch[] }
export type BlueprintRow = Batch & {
  name: string
  repeat: number
  size: number
  roof: boolean
  format: number
  cost: Amounts
  inputs: Amounts
  outputs: Amounts
  links: number
  belts: number
  pipes: number
  description: string
  main: string
  config: string
}
export type TowerMode = Distribution | 'starter' | 'dedicated'
export function towerFacts(mode: TowerMode) {
  const starter = mode === 'starter',
    dedicated = mode === 'dedicated'
  const name = starter ? '13⅓ plates, 20 rods and 80 screws/min' : '5 reinforced iron plates/min'
  const smelting = starter
    ? 'Send 20 ore/min to each branch. Keep all three outputs moving.'
    : dedicated
      ? 'The left and center smelters share 45 ore/min. Allow the right input to back up at 15/min.'
      : mode === 'balanced'
        ? 'The roof splits one 30/min line in half. One half joins the other smelter for 45/min to plates.'
        : 'The roof merges both outputs. Let the rod line fill until it takes only 15/min. Plates then get 45/min.'
  const exits = starter
    ? 'In the F1 drawing, plates leave 5 m left of the input and rods 10 m left. Screws leave the opposite edge, 10 m right of center. Use Mk.2 or faster for screws.'
    : 'Collect 5 reinforced plates/min from the belt 7 m left of the input in the F1 drawing. It comes straight from the assembler.'
  const roof = starter
    ? 'All three smelters at 66.667% each.'
    : dedicated
      ? 'Left and center smelters at 75% each. Right smelter at 50%.'
      : 'Two smelters at 100% each.'
  const machines = starter ? 10 : dedicated ? 9 : 8
  return {
    starter,
    dedicated,
    name,
    smelting,
    exits,
    roof,
    machines,
    smelters: starter || dedicated ? 3 : 2,
  }
}
export type TowerFile = Pick<
  BlueprintRow,
  'name' | 'size' | 'cost' | 'format' | 'description' | 'main' | 'config' | 'belts' | 'links'
> & { distribution: TowerMode; foundations: number; lifts: number; csv: string; drawings: string[] }
export type RowResult = { rows: BlueprintRow[]; skipped: { batch: Batch; reason: string }[] }

export function stepBatches(steps: Step[], route?: Route) {
  return steps
    .filter((s) => !!s.recipe && s.count > 0)
    .map((s): Batch => ({
      recipe: s.recipe!.id,
      count: s.count,
      clock: s.clock,
      boost: s.factor,
      floor: route?.machines.find((m) => m.item === s.item)?.floor,
    }))
}
export function guideBatches(g: Guide) {
  return g.active.blocks.flatMap((b) =>
    stepBatches(b.steps).map((v) => ({ ...v, count: v.count * b.repeat, floor: b.floor })),
  )
}
export function requestRows(
  batches: Batch[],
  tier: number,
  p?: Pick<Project, 'belt' | 'pipe'>,
): RowRequest {
  return { tier, belt: p?.belt ?? 3, pipe: p?.pipe ?? 1, batches }
}
