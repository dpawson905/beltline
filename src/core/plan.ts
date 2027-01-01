import { solve, type Constraint } from 'yalps'
import {
  items,
  machines,
  belts,
  pipes,
  addAmounts,
  times,
  nameOf,
  fmt,
  unit,
  byRecipe,
  defaultRecipe,
  extractorFor,
  type Amounts,
  type Recipe,
} from './catalog'
import type { PlanSettings } from './project'

export type Step = {
  item: string
  recipe?: Recipe
  machine?: string
  count: number
  clock: number
  factor: number
  power: number
  peak: number
  slots: number
  shards: number
  inputs: Amounts
  outputs: Amounts
  rate: number
  rank: number
}
export type Flow = { from: string; to: string; item: string; rate: number }
export type ConstraintIssue = {
  kind: 'line' | 'source' | 'power' | 'port'
  item: string
  need: number
  have: number
  message: string
}
export type Plan = {
  steps: Step[]
  flows: Flow[]
  required: Amounts
  surplus: Amounts
  totals: Amounts
  counts: Amounts
  costs: Amounts
  count: number
  power: number
  peak: number
  shards: number
  sloops: number
  issues: ConstraintIssue[]
  possible: number
  imports: string[]
}
const epsilon = 1e-7
const ceil = (n: number) => Math.max(1, Math.ceil(n - epsilon))
const clean = (n: number) => Math.round(n * 1e9) / 1e9
export const laneSpeed = (s: PlanSettings, id: string) =>
  items[id].fluid ? pipes[s.pipe - 1] : belts[s.belt - 1]
export const capacity = (s: PlanSettings, id: string) => laneSpeed(s, id) * (s.lanes[id] ?? 1)
export const getRecipe = (s: PlanSettings, item: string) =>
  s.overrides[item] ? byRecipe.get(s.overrides[item]) : defaultRecipe(item)

type Process = {
  item: string
  recipe?: Recipe
  machine?: string
  factor: number
  input: Amounts
  output: Amounts
  perMinute: number
}

// Enumerate the selected chain once. A process variable is cycles per minute.
// Non-manufactured items are represented by extraction or an external source.
function chain(settings: PlanSettings, targets: Amounts) {
  const processes = new Map<string, Process>()
  function add(item: string) {
    if (processes.has(item)) return
    const recipe = getRecipe(settings, item)
    const external = settings.overrides[item] === 'external'
    const machine =
      recipe?.machine ??
      (!external && items[item].resource ? extractorFor(item, settings.miner) : undefined)
    const info = machine ? machines[machine] : undefined
    const factor = recipe && info?.slots && settings.amplified.includes(item) ? 2 : 1
    const purity = item === 'Desc_Water_C' ? 1 : settings.purity
    const perMinute = recipe ? 60 / recipe.seconds : (info?.rate ?? 1) * purity
    processes.set(item, {
      item,
      recipe,
      machine,
      factor,
      perMinute,
      input: recipe?.inputs ?? {},
      output: recipe ? times(recipe.outputs, factor) : { [item]: 1 },
    })
    if (recipe) for (const id of Object.keys(recipe.inputs)) add(id)
  }
  Object.keys(targets).forEach(add)
  return processes
}

// Solve material conservation together. Shared intermediates, returned water
// and useful by-products must enter the balance before rounding any machine.
function balance(settings: PlanSettings, targets: Amounts) {
  const processes = chain(settings, targets)
  const constraints = new Map<string, Constraint>()
  const variables = new Map<string, Amounts>()
  for (const p of processes.values()) {
    constraints.set(p.item, { min: targets[p.item] ?? 0 })
    const v: Amounts = { ...p.output, work: 1 / p.perMinute }
    addAmounts(v, p.input, -1)
    variables.set(p.item, v)
  }
  const solution = solve(
    { direction: 'minimize', objective: 'work', variables, constraints },
    { precision: 1e-10 },
  )
  if (solution.status !== 'optimal')
    throw new Error(
      'These recipes cannot supply the target. Check recycling loops or import one of their inputs.',
    )
  const cycles = new Map(solution.variables)
  const steps: Step[] = []
  for (const p of processes.values()) {
    const amount = cycles.get(p.item) ?? 0
    if (amount <= 1e-10) continue
    const { machine, item, recipe, factor } = p
    const info = machine ? machines[machine] : undefined
    const count = info ? ceil(amount / p.perMinute / (settings.clock / 100)) : 0
    const clock = count ? clean((100 * amount) / p.perMinute / count) : 0
    const inputs = times(p.input, amount)
    const outputs = times(p.output, amount)
    // A clock below 1% is approximated by running at 1% intermittently.
    const load = info
      ? count * (Math.max(1, clock) / 100) ** info.exponent * Math.min(1, clock) * factor ** 2
      : 0
    const [low, high] = recipe?.power ?? [info?.power ?? 0, info?.power ?? 0]
    steps.push({
      item,
      machine,
      recipe,
      inputs,
      outputs,
      clock,
      count,
      factor,
      rate: outputs[item],
      slots: factor === 2 ? count * info!.slots : 0,
      shards: count * Math.max(0, Math.ceil((clock - 100) / 50 - epsilon)),
      power: ((low + high) / 2) * load,
      peak: high * load,
      rank: 0,
    })
  }
  return steps
}
function connect(steps: Step[], targets: Amounts) {
  const flows: Flow[] = []
  const surplus: Amounts = {}
  const totals: Amounts = {}
  for (const s of steps) addAmounts(totals, s.outputs)
  for (const [id, total] of Object.entries(totals)) {
    const sources = steps
      .filter((s) => s.outputs[id])
      .sort((a, b) => Number(a.item === id) - Number(b.item === id))
      .map((step) => ({ from: step.item, left: step.outputs[id] }))
    let consumed = targets[id] ?? 0
    for (const step of steps) {
      let need = step.inputs[id] ?? 0
      consumed += need
      for (const src of sources) {
        const rate = Math.min(need, src.left)
        if (rate > epsilon) flows.push({ from: src.from, to: step.item, item: id, rate })
        need -= rate
        src.left -= rate
        if (need <= epsilon) break
      }
    }
    if (total - consumed > epsilon) surplus[id] = clean(total - consumed)
  }
  // Primary dependencies define layout order. Returned by-products can run
  // backwards. Track active nodes to break cycles in recycling pairs.
  const index = new Map(steps.map((s) => [s.item, s]))
  const done = new Set<string>()
  function rank(s: Step): number {
    if (done.has(s.item)) return s.rank
    done.add(s.item)
    const inputs = flows.filter((f) => f.from === f.item && f.to === s.item)
    s.rank = Math.max(0, ...inputs.map((f) => rank(index.get(f.from)!) + 1))
    return s.rank
  }
  for (const s of steps) rank(s)
  steps.sort((a, b) => a.rank - b.rank)
  return { flows, surplus, totals }
}
export function plan(settings: PlanSettings): Plan {
  return planTargets(settings, { [settings.product]: settings.rate })
}
export function planTargets(settings: PlanSettings, targets: Amounts): Plan {
  if (
    !Object.keys(targets).length ||
    Object.entries(targets).some(([id, n]) => !Object.hasOwn(items, id) || !Number.isFinite(n) || n <= 0)
  )
    throw new Error('Each output needs a positive rate.')
  const steps = balance(settings, targets)
  const { flows, surplus, totals } = connect(steps, targets)
  const counts: Amounts = {},
    costs: Amounts = {},
    required: Amounts = {}
  const imports: string[] = []
  let shards = 0,
    sloops = 0,
    count = 0,
    power = 0,
    peak = 0
  for (const s of steps) {
    if (!s.recipe) required[s.item] = s.rate
    if (!s.machine) {
      imports.push(s.item)
      continue
    }
    counts[s.machine] = (counts[s.machine] ?? 0) + s.count
    addAmounts(costs, machines[s.machine].cost, s.count)
    count += s.count
    shards += s.shards
    sloops += s.slots
    power += s.power
    peak += s.peak
  }
  // A nitrogen well needs a shared pressurizer. Assume one well of up to
  // twelve satellites per group. Individual well geography is save-dependent.
  const wells = counts.Build_FrackingExtractor_C
  if (wells) {
    const n = ceil(wells / 12)
    const id = 'Build_FrackingSmasher_C'
    counts[id] = n
    addAmounts(costs, machines[id].cost, n)
    count += n
    const draw = n * machines[id].power
    power += draw
    peak += draw
  }
  const issues: ConstraintIssue[] = []
  let fraction = 1
  const check = (
    kind: ConstraintIssue['kind'],
    item: string,
    need: number,
    have: number,
    message: string,
  ) => {
    if (need > have + epsilon) {
      issues.push({ kind, item, need, have, message })
      fraction = Math.min(fraction, have / need)
    }
  }
  for (const [item, need] of Object.entries(required)) {
    const have = settings.limits[item]
    if (have !== undefined)
      check(
        'source',
        item,
        need,
        have,
        `Supply ${fmt(need - have)} more ${nameOf(item)} ${unit(item)} or reduce the target.`,
      )
  }
  for (const [item, need] of Object.entries(totals)) {
    const speed = laneSpeed(settings, item)
    const line = items[item].fluid ? 'pipe' : 'belt'
    const tier = items[item].fluid ? settings.pipe : settings.belt
    const lanes = ceil(need / speed)
    check(
      'line',
      item,
      need,
      capacity(settings, item),
      `Use ${lanes} parallel Mk.${tier} ${line}s for ${nameOf(item)} or raise the transport tier.`,
    )
    const port = Math.max(
      0,
      ...steps
        .filter((s) => s.count)
        .map((s) => Math.max(s.inputs[item] ?? 0, s.outputs[item] ?? 0) / s.count),
    )
    check(
      'port',
      item,
      port,
      speed,
      `A single machine needs ${fmt(port)} ${nameOf(item)} ${unit(item)}. Use a faster ${line} or split work across more machines.`,
    )
  }
  if (settings.power !== null)
    check(
      'power',
      '',
      power,
      settings.power,
      `Add ${fmt(power - settings.power, 1)} MW of average power capacity or reduce clock speeds.`,
    )
  issues.sort((a, b) => a.have / a.need - b.have / b.need)
  return {
    steps,
    flows,
    surplus,
    totals,
    counts,
    costs,
    required,
    count,
    power,
    peak,
    shards,
    sloops,
    issues,
    imports,
    possible: clean(settings.rate * fraction),
  }
}
export function safePlan(settings: PlanSettings) {
  try {
    return { plan: plan(settings), error: null }
  } catch (error) {
    return { plan: null, error: error instanceof Error ? error.message : 'Cannot solve this plan.' }
  }
}
export function stepsFor(s: PlanSettings, item: string) {
  return s.overrides[item] === 'external' ? 'External input' : (getRecipe(s, item)?.name ?? 'Extraction')
}
