// A planning preference. Exhaust names were checked in the installed
// buildables, including the Packager vent and Manufacturer chimney.
// Site-bound extractors stay outdoors on their resource.
export type SmokeRule = 'vents' | 'all'
export const DEFAULT_SMOKE: SmokeRule = 'vents'
export function smokeRule(raw: unknown): SmokeRule {
  if (raw === undefined) return DEFAULT_SMOKE
  if (raw !== 'vents' && raw !== 'all') throw new Error('Choose exhaust vents or all smoke effects.')
  return raw
}
const vents = new Set([
  'Build_SmelterMk1_C',
  'Build_FoundryMk1_C',
  'Build_OilRefinery_C',
  'Build_Packager_C',
  'Build_ManufacturerMk1_C',
  'Build_GeneratorCoal_C',
  'Build_GeneratorFuel_C',
  'Build_GeneratorNuclear_C',
  'Build_GeneratorBiomass_C',
  'Build_GeneratorBiomass_Automated_C',
])
const puffs = new Set(['Build_ConstructorMk1_C', 'Build_Converter_C'])
export function roofRequired(machine: string | undefined, rule: SmokeRule = DEFAULT_SMOKE) {
  return !!machine && (vents.has(machine) || (rule === 'all' && puffs.has(machine)))
}
export const smokeOptions = [
  ['vents', 'Stacks and vents'],
  ['all', 'Include brief puffs'],
] as const
