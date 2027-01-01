import { byRecipe, nameOf } from '../core/catalog.ts'
import { milestones } from '../core/milestones.ts'
import { crossings, isMachine, LIFT, MERGER, SPLITTER, type Board } from './workshop.ts'

// What a design needs unlocked before the game lets you place it.
export type Lock = { what: string; milestone?: string; recipe?: string; label: string }
const short = (path: string) => path.split('.').at(-1)!
const source = new Map<string, string>()
for (const [id, m] of Object.entries(milestones)) for (const r of m.recipes) source.set(short(r), id)
// The Foundry keeps the name it had when it was the only advanced smelter.
const builds: Record<string, string> = {
  Build_FoundryMk1_C: 'Recipe_SmelterMk1_C',
  Build_AssemblerMk1_C: 'Recipe_AssemblerMk1_C',
  Build_ManufacturerMk1_C: 'Recipe_ManufacturerMk1_C',
  [SPLITTER]: 'Recipe_ConveyorAttachmentSplitter_C',
  [MERGER]: 'Recipe_ConveyorAttachmentMerger_C',
}
export const designerRecipe = (tier: number) =>
  tier === 1 ? 'Recipe_BlueprintDesigner_C' : `Recipe_BlueprintDesigner_Mk${tier}_C`
const labelFor = (id: string) => `Tier ${milestones[id].tier} · ${milestones[id].name}`

export function needsOf(b: Board): Lock[] {
  const list = new Map<string, Lock>()
  const need = (what: string, recipe: string) => {
    const id = source.get(recipe)
    if (id) list.set(what, { what, milestone: id, label: labelFor(id) })
  }
  need(`Blueprint Designer Mk.${b.tier}`, designerRecipe(b.tier))
  for (const p of b.parts) {
    if (builds[p.type]) need(nameOf(p.type), builds[p.type])
    if (p.type === LIFT) need(`Conveyor Lift Mk.${b.belt}`, `Recipe_ConveyorLiftMk${b.belt}_C`)
    if (!isMachine(p.type) || !p.recipe) continue
    const recipe = byRecipe.get(p.recipe)!
    if (source.has(p.recipe)) need(recipe.name + ' recipe', p.recipe)
    else if (p.recipe.includes('Alternate'))
      list.set(p.recipe, {
        what: recipe.name + ' (alternate)',
        recipe: p.recipe,
        label: 'Hard drive research',
      })
  }
  for (const l of b.belts) {
    need(`Conveyor Belt Mk.${l.tier}`, `Recipe_ConveyorBeltMk${l.tier}_C`)
    if (crossings(l)) need(`Conveyor Lift Mk.${l.tier}`, `Recipe_ConveyorLiftMk${l.tier}_C`)
  }
  return [...list.values()]
}
// Alternates come from hard drives, which milestones do not cover.
export const locksOf = (b: Board, done: string[], recipes: string[] = []) =>
  needsOf(b).filter((n) => !(n.milestone ? done.includes(n.milestone) : recipes.includes(n.recipe!)))
export function hasUnlocked(recipe: string, done: string[]) {
  const id = source.get(recipe)
  return !id || done.includes(id)
}
export const partRecipe = (type: string, belt = 1) =>
  type === LIFT ? `Recipe_ConveyorLiftMk${belt}_C` : (builds[type] ?? '')
export const unlockLabel = (recipe: string) => {
  const id = source.get(recipe)
  return id ? labelFor(id) : ''
}
