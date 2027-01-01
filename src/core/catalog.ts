import data from './catalog.json' with { type: 'json' }

// Short enough to separate neighboring conveyor ends on a drawing.
export function portName(id: string) {
  switch (id) {
    case 'Desc_OreIron_C':
      return 'Ore'
    case 'Desc_IronRod_C':
      return 'Rods'
    case 'Desc_IronPlate_C':
      return 'Plates'
    case 'Desc_IronScrew_C':
      return 'Screws'
    default:
      return nameOf(id)
  }
}
export type Amounts = Record<string, number>
export type Item = { name: string; fluid?: boolean; resource?: boolean; stack: number }
export type Recipe = {
  id: string
  name: string
  machine: string
  seconds: number
  inputs: Amounts
  outputs: Amounts
  power?: number[]
}
export type Machine = {
  name: string
  power: number
  exponent: number
  descriptor: string
  cost: Amounts
  slots: number
  size: number[]
  center: number[]
  rate?: number
}

export const { belts, pipes, designers } = data
export const items: Record<string, Item> = data.items
export const parts: {
  belts: Amounts[]
  lifts: Amounts[]
  pipes: Amounts[]
  splitter: Amounts
  merger: Amounts
  foundation: Amounts
} = data.parts as never
export const machines: Record<string, Machine> = data.machines
export const structures: Record<string, Pick<Machine, 'name' | 'center' | 'size'>> = data.structures
export const envelope = (type: string) => machines[type] ?? structures[type]
export const recipes: Recipe[] = data.recipes as unknown as Recipe[]
export const byRecipe = new Map(recipes.map((r) => [r.id, r]))
export const primary = (r: Recipe) => Object.keys(r.outputs)[0]
export const nameOf = (id: string) =>
  items[id]?.name ?? envelope(id)?.name ?? byRecipe.get(id)?.name ?? humanize(id)
export const unit = (id: string) => (items[id]?.fluid ? 'm³/min' : '/min')
export const fmt = (n: number, decimals = 2) => {
  if (!Number.isFinite(n)) return '—'
  if (n > 0 && n < 0.5 * Math.pow(0.1, decimals)) return '<' + Math.pow(0.1, decimals).toFixed(decimals)
  return n.toLocaleString('en-US', { maximumFractionDigits: decimals })
}
export const byName = (a: string, b: string) => nameOf(a).localeCompare(nameOf(b))
export function humanize(id: string) {
  return (
    id
      .split('.')
      .pop()!
      .replace(/^(Build|Desc|BP|Recipe)_/, '')
      .replace(/_C(_\d+)?$/, '')
      .replaceAll('_', ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/Mk(\d)/g, 'Mk.$1') || 'Unknown'
  )
}
export const recipeOptions = new Map<string, Recipe[]>()
for (const r of recipes) {
  const item = primary(r)
  const list = recipeOptions.get(item) ?? []
  list.push(r)
  recipeOptions.set(item, list)
}
for (const [id, list] of recipeOptions) {
  function score(r: Recipe) {
    if (r.name === nameOf(id)) return 0
    if (r.name.startsWith('Unpackage ')) return 4
    if (r.name.startsWith('Alternate: ')) return 3
    if (r.name.startsWith('Residual ')) return 2
    return 1
  }
  list.sort((a, b) => score(a) - score(b))
}
export const products = Object.keys(items)
  .filter((id) => items[id].resource || recipeOptions.has(id))
  .sort(byName)
export const defaultRecipe = (id: string) =>
  items[id]?.resource ? undefined : recipeOptions.get(id)?.[0]
export const DEFAULT_ITEM = 'Desc_IronPlateReinforced_C'
export const IRON_ORE = 'Desc_OreIron_C'
export function extractorFor(item: string, miner: number) {
  if (item === 'Desc_Water_C') return 'Build_WaterPump_C'
  if (item === 'Desc_LiquidOil_C') return 'Build_OilPump_C'
  if (item === 'Desc_NitrogenGas_C') return 'Build_FrackingExtractor_C'
  return `Build_MinerMk${miner}_C`
}

export const inputId = (id: string) => machines[id]?.descriptor ?? id
export function times(amounts: Amounts, n: number) {
  return Object.fromEntries(Object.entries(amounts).map(([k, v]) => [k, n * v]))
}
export function addAmounts(target: Amounts, amounts: Amounts, factor = 1) {
  for (const [k, v] of Object.entries(amounts)) target[k] = (target[k] ?? 0) + factor * v
}
