import { z } from 'zod'
import {
  belts,
  byRecipe,
  items,
  machines,
  nameOf,
  pipes,
  primary,
  products,
  recipes,
  type Recipe,
} from '../src/core/catalog'
import { INITIAL, MAX_RATE, MIN_RATE, readProject } from '../src/core/project'
import { decodeProposal, encodeProposal } from '../src/core/share'
import type { Project } from '../src/core/project'
import type { BlueprintOptions } from '../src/core/blueprint'
import { loadProject } from './library'

const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/^alternate:\s*/, '')
    .replace(/[^a-z0-9]/g, '')
export const name = z.string().trim().min(1).max(160)
export const filename = z.string().min(1).max(250)
export const rate = z.number().min(MIN_RATE).max(MAX_RATE)
export const pagination = {
  limit: z.number().int().min(1).max(100).default(20),
  offset: z.number().int().min(0).max(1e7).default(0),
}
const list = z.array(name).max(150)
export const parameters = {
  planFile: filename.optional().describe('Optional .beltline.json filename, listed by list_files.'),
  planLink: z
    .string()
    .max(65000)
    .optional()
    .describe(
      'Beltline #plan= link or code, or #kit= example link. Use guide_factory for split guides. Decoded locally.',
    ),
  product: name
    .optional()
    .describe('Target item name or class ID. Required with rate unless using planFile or planLink.'),
  rate: rate.optional().describe('Net output per minute. Fluids use m³.'),
  miner: z.number().int().min(1).max(3).optional().describe('Miner tier. Default 1.'),
  purity: z.enum(['impure', 'normal', 'pure']).optional(),
  maxClock: z
    .number()
    .min(1)
    .max(250)
    .optional()
    .describe('Maximum clock percentage, default 100. Split work evenly.'),
  belt: z.number().int().min(1).max(belts.length).optional().describe('Belt tier, default 3.'),
  pipe: z.number().int().min(1).max(pipes.length).optional().describe('Pipe tier, default 1.'),
  powerMW: z
    .number()
    .min(0)
    .max(1e12)
    .nullable()
    .optional()
    .describe('Average power budget, null removes it.'),
  recipes: list
    .optional()
    .describe('Lock these primary recipes by name or class. Omit to preserve existing choices.'),
  externalInputs: list.optional().describe('Bring these materials from outside instead of making them.'),
  amplify: list
    .optional()
    .describe('Target items whose producers should be fully amplified with Somersloops.'),
  limits: z
    .array(z.strictObject({ item: name, rate: z.number().min(0).max(1e12) }))
    .max(150)
    .optional()
    .describe('Maximum extraction or external supply of each material per minute.'),
  lines: z
    .array(z.strictObject({ item: name, count: z.number().int().min(1).max(1e9) }))
    .max(150)
    .optional()
    .describe('Parallel belts or pipelines per material, default one each.'),
}
export type Args = z.infer<z.ZodObject<typeof parameters>>
export function resolveItem(query: string) {
  if (Object.hasOwn(items, query)) return query
  const term = normalize(query)
  const found = Object.keys(items).find(
    (key) => normalize(items[key].name) === term || normalize(key) === term,
  )
  if (!found) throw new Error(`Unknown item “${query}”. Use search_catalog for exact names.`)
  return found
}
export function resolveRecipe(query: string) {
  if (byRecipe.has(query)) return byRecipe.get(query)!
  const term = normalize(query)
  const found = recipes.filter((r) => normalize(r.name) === term || normalize(r.id) === term)
  if (found.length > 1)
    throw new Error(`More than one recipe matches “${query}”. Choose an ID from search_catalog.`)
  if (!found.length) throw new Error(`Unknown recipe “${query}”. Use search_catalog to look up recipes.`)
  return found[0]
}
export async function buildProject(args: Args): Promise<Project> {
  if (args.planLink && args.planFile) throw new Error('Provide a plan file or a plan link, not both.')
  if (!args.planFile && !args.planLink && (!args.product || !args.rate))
    throw new Error('Specify product and rate or start with planFile or planLink.')
  let base: Project = INITIAL
  if (args.planFile) base = await loadProject(args.planFile)
  if (args.planLink) {
    try {
      base = decodeProposal(args.planLink).project
    } catch {
      throw new Error('Invalid Beltline plan link. Copy it again from the planner.')
    }
  }
  const product = args.product ? resolveItem(args.product) : base.product
  if (!products.includes(product)) throw new Error('This item is unavailable as an automated target.')
  const overrides = { ...base.overrides }
  if (product !== base.product && overrides[product] === 'external') delete overrides[product]
  if (args.recipes)
    for (const id of Object.keys(overrides)) if (overrides[id] !== 'external') delete overrides[id]
  if (args.externalInputs)
    for (const id of Object.keys(overrides)) if (overrides[id] === 'external') delete overrides[id]
  const locked = new Set<string>()
  for (const recipe of args.recipes ?? []) {
    const r = resolveRecipe(recipe),
      item = primary(r)
    if (locked.has(item)) throw new Error('Choose only one recipe per primary item.')
    overrides[item] = r.id
    locked.add(item)
  }
  for (const raw of args.externalInputs ?? []) {
    const id = resolveItem(raw)
    if (id === product || locked.has(id))
      throw new Error('An external input cannot be the target or have a locked recipe.')
    overrides[id] = 'external'
  }
  return readProject({
    ...base,
    name: args.product ? (nameOf(product) + ' line').slice(0, 64) : base.name,
    product,
    overrides,
    rate: args.rate ?? base.rate,
    miner: args.miner ?? base.miner,
    purity: args.purity ? { impure: 0.5, normal: 1, pure: 2 }[args.purity] : base.purity,
    clock: args.maxClock ?? base.clock,
    belt: args.belt ?? base.belt,
    pipe: args.pipe ?? base.pipe,
    power: args.powerMW === undefined ? base.power : args.powerMW,
    limits: args.limits
      ? Object.fromEntries(args.limits.map((k) => [resolveItem(k.item), k.rate]))
      : base.limits,
    lanes: args.lines
      ? Object.fromEntries(args.lines.map((k) => [resolveItem(k.item), k.count]))
      : base.lanes,
    amplified: args.amplify?.map(resolveItem) ?? base.amplified,
    checked: [],
    notes: '',
  })
}
function appLink(hash: string) {
  const root = new URL(process.env.BELTLINE_APP_URL || 'http://127.0.0.1:5173/')
  if (!['http:', 'https:'].includes(root.protocol) || root.username || root.password)
    throw new Error('Set BELTLINE_APP_URL to the address of the web app.')
  root.hash = hash
  return root.href
}
export function planLink(
  project: Project,
  design?: BlueprintOptions,
  view: 'planner' | 'guide' = 'planner',
) {
  return appLink('plan=' + encodeProposal(project, design, view))
}
export const towerLink = (mode: import('../src/core/nativeRows').TowerMode) => appLink('tower=' + mode)
export const num = (v: number) => Number(v.toFixed(6))
export const named = (amounts: Record<string, number>) =>
  Object.fromEntries(Object.entries(amounts).map(([id, v]) => [nameOf(id), num(v)]))
function describeRecipe(r: Recipe) {
  return {
    kind: 'recipe',
    id: r.id,
    name: r.name,
    machine: nameOf(r.machine),
    seconds: r.seconds,
    inputs: named(r.inputs),
    outputs: named(r.outputs),
  }
}
export function catalogSearch(search: string, kind: string, offset: number, limit: number) {
  const q = normalize(search)
  const matches = (s: string) => normalize(s).includes(q)
  const list = [
    ...Object.entries(items).map(([id, o]) => ({
      kind: 'item',
      id,
      name: o.name,
      automated: products.includes(id),
      unit: o.fluid ? 'm³' : 'items',
      stack: o.stack,
      extractable: !!o.resource,
    })),
    ...Object.entries(machines).map(([id, o]) => ({
      kind: 'machine',
      id,
      name: o.name,
      MW: o.power,
      sizeMeters: o.size,
      materials: named(o.cost),
    })),
    ...recipes.map(describeRecipe),
  ].filter(
    (o) =>
      (kind === 'all' || kind === o.kind) &&
      (matches(o.name) ||
        matches(o.id) ||
        (o.kind === 'recipe' && matches(nameOf(primary(byRecipe.get(o.id)!))))),
  )
  const score = (o: { name: string; id: string; kind: string }) =>
    normalize(o.name) === q || normalize(o.id) === q
      ? 0
      : o.kind === 'recipe' && normalize(nameOf(primary(byRecipe.get(o.id)!))) === q
        ? 1
        : 2
  list.sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name))
  return { total: list.length, offset, results: list.slice(offset, offset + limit) }
}
