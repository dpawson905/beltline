import { belts, byRecipe, DEFAULT_ITEM, items, pipes, primary, products, type Amounts } from './catalog'

import { readArrangement, type Arrangement } from './routing'
import { readGuide, type GuideSettings } from './guideConfig'
export type PlanSettings = {
  product: string
  rate: number
  miner: number
  purity: number
  clock: number
  belt: number
  pipe: number
  power: number | null
  limits: Amounts
  // Keyed by item class. The special value 'external' skips the upstream chain.
  overrides: Record<string, string>
  amplified: string[]
  lanes: Amounts
}
export type Project = PlanSettings & {
  name: string
  checked: string[]
  notes: string
  guide?: GuideSettings
  otherGuide?: GuideSettings
  route?: Arrangement
  lastRoute?: Arrangement
}
export const INITIAL: Project = {
  name: 'Example plan',
  product: DEFAULT_ITEM,
  rate: 5,
  miner: 1,
  purity: 1,
  clock: 100,
  belt: 3,
  pipe: 1,
  power: null,
  limits: {},
  overrides: {},
  amplified: [],
  lanes: {},
  checked: [],
  notes: '',
}
export const storageKey = 'beltline.projects.v1'
export const MAX_RATE = 100000
export const MIN_RATE = 0.01
export function serializeProject(project: Project) {
  return JSON.stringify({ format: 'beltline', version: 1, project }, null, 2)
}
export function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Expected a project object.')
  return value as Record<string, unknown>
}
export function readProject(input: unknown): Project {
  const p = asRecord(input)
  const invalid = () => {
    throw new Error('This plan has invalid settings or uses an unknown item.')
  }
  const numeric = (x: unknown, min: number, max: number, integer = false): number => {
    if (
      typeof x !== 'number' ||
      !Number.isFinite(x) ||
      x < min ||
      x > max ||
      (integer && !Number.isInteger(x))
    )
      return invalid()
    return x
  }
  if (
    typeof p.name !== 'string' ||
    !p.name.trim() ||
    p.name.length > 64 ||
    typeof p.product !== 'string' ||
    !products.includes(p.product)
  )
    return invalid()
  const fields = (source: unknown, lanes = false) => {
    const out: Amounts = {}
    for (const [id, n] of Object.entries(asRecord(source))) {
      if (!Object.hasOwn(items, id)) return invalid()
      out[id] = numeric(n, lanes ? 1 : 0, lanes ? 1e9 : 1e12, lanes)
    }
    return out
  }
  const overrides: Record<string, string> = {}
  for (const [id, value] of Object.entries(asRecord(p.overrides))) {
    if (!Object.hasOwn(items, id) || typeof value !== 'string') return invalid()
    const r = byRecipe.get(value)
    if (value === 'external' ? id === p.product : !r || primary(r) !== id) return invalid()
    overrides[id] = value
  }
  if (![0.5, 1, 2].includes(Number(p.purity))) return invalid()
  const strings = (arr: unknown) => {
    if (
      !Array.isArray(arr) ||
      arr.length > 1000 ||
      arr.some((id) => typeof id !== 'string' || id.length > 256)
    )
      return invalid()
    return Array.from(new Set<string>(arr))
  }
  return {
    name: p.name.trim(),
    product: p.product,
    rate: numeric(p.rate, MIN_RATE, MAX_RATE),
    miner: numeric(p.miner, 1, 3, true),
    purity: numeric(p.purity, 0.5, 2),
    clock: numeric(p.clock, 1, 250),
    belt: numeric(p.belt, 1, belts.length, true),
    pipe: numeric(p.pipe, 1, pipes.length, true),
    power: p.power === null ? null : numeric(p.power, 0, 1e12),
    limits: fields(p.limits),
    overrides,
    amplified: strings(p.amplified).filter((id) => Object.hasOwn(items, id)),
    lanes: fields(p.lanes, true),
    ...(p.otherGuide ? { otherGuide: readGuide(p.otherGuide) } : {}),
    ...(p.route ? { route: readArrangement(p.route) } : {}),
    ...(p.lastRoute ? { lastRoute: readArrangement(p.lastRoute) } : {}),
    ...(p.guide ? { guide: readGuide(p.guide) } : {}),
    checked: strings(p.checked),
    notes: typeof p.notes === 'string' ? p.notes.slice(0, 16000) : '',
  }
}
export function importProject(text: string) {
  const raw = asRecord(JSON.parse(text))
  if (raw.format !== 'beltline' || raw.version !== 1)
    throw new Error('Select a Beltline plan JSON file.')
  return readProject(raw.project)
}
