import {
  addAmounts,
  belts,
  extractorFor,
  fmt,
  items,
  machines,
  nameOf,
  products,
  times,
  unit,
  type Amounts,
} from './catalog'
import { designBlueprint, type Blueprint } from './blueprint'
import { balanceRows } from './materialRows'
import { canRouteIronRows } from './ironRows'
import { fitStack, type StackFit, type Cell } from './stackFit'
import { connectedPad } from './connectedPad'
import { roofRequired } from './roof'
import { ironRoute, supportsIronRoute, type Route } from './routing'
import { plan, planTargets, laneSpeed, type Plan, type Step } from './plan'
import { INITIAL, type Project, type PlanSettings } from './project'
import { guideRouteSettings, START_GUIDE, type GuideSettings, type Goal } from './guideConfig'

export type Region = 'source' | 'line' | 'next'
export type Block = {
  id: string
  item: string
  name: string
  region: Region
  steps: Step[]
  count: number
  power: number
  repeat: number
  inputs: Amounts
  outputs: Amounts
  materials: Amounts
  floor: number
  roof: boolean
  site: number
  rank: number
  tiles: number
  nx: number
  ny: number
  headroom: number
  blueprint?: Blueprint
}
export type Shipment = {
  from: string
  to: string
  item: string
  rate: number
  via: 'belt' | 'truck' | 'pipe' | 'lift' | 'vertical pipe'
  lanes: number
  distance?: number
  stacks?: number
  rise?: number
  viaFloor?: number
  liftKeys?: string[]
  stagedLifts?: boolean
  sharedLift?: boolean
}
export type LayoutGuide = {
  fit?: StackFit
  fitProblem?: string
  remedy?: Pick<GuideSettings, 'pad'> & { floorLimit?: number }
  blocks: Block[]
  flows: Shipment[]
  count: number
  counts: Amounts
  area: number
  tiles: number
  power: number
  floors: number
  sites: number
  materials: Amounts
  floorHeights: number[]
  outputs: Amounts
  required: Amounts
  issues: string[]
}
export type Branch = {
  item: string
  raw: number
  perUnit: number
  original: number
  consumed: number
  keep: number
  make: number
  needed: number
  available: number
}
export type Guide = {
  config: GuideSettings
  capacity: number
  allocated: number
  request: number
  shortage: number
  branches: Branch[]
  fraction: number
  limiting?: string
  targets: Amounts
  reserved: Amounts
  micro: LayoutGuide
  mega: LayoutGuide
  active: LayoutGuide
  canShare: boolean
  linkItem?: string
  notes: string[]
  combined: Plan
  single?: Project
}
const eps = 0.000001
const clean = (n: number) => Number(n.toFixed(7))
const positive = (a: Amounts): Amounts =>
  Object.fromEntries(Object.entries(a).filter(([, n]) => n > eps))
const asAmounts = (goals: Goal[]) => positive(Object.fromEntries(goals.map((g) => [g.item, g.rate])))
export const mines = products.filter((k) => items[k].resource && !items[k].fluid)
const stats = new Map<string, Plan>()
function unitPlan(item: string) {
  let p = stats.get(item)
  if (!p) {
    p = plan({ ...INITIAL, product: item, rate: 1 })
    stats.set(item, p)
  }
  return p
}
const choices = new Map<string, string[]>()
export function splitProducts(resource: string) {
  let list = choices.get(resource)
  if (list) return list
  list = products
    .filter((id) => {
      if (items[id].resource) return false
      try {
        return unitPlan(id).required[resource] > eps
      } catch {
        return false
      }
    })
    .sort((a, b) => {
      const pa = unitPlan(a),
        pb = unitPlan(b)
      return (
        Object.keys(pa.required).length - Object.keys(pb.required).length ||
        pa.steps.length - pb.steps.length ||
        nameOf(a).localeCompare(nameOf(b))
      )
    })
  choices.set(resource, list)
  return list
}
export const nodeRate = (s: GuideSettings) =>
  s.purity * (machines[extractorFor(s.resource, s.miner)].rate ?? 0)
export function equalSplit(list: Goal[], capacity: number) {
  const portion = Math.floor((capacity * 10000) / list.length) / 10000
  return list.map((g, i) => ({
    ...g,
    rate: i === list.length - 1 ? clean(capacity - portion * i) : portion,
  }))
}
export function preset(s: GuideSettings, resource: string) {
  const ids =
    resource === START_GUIDE.resource
      ? START_GUIDE.branches.map((g) => g.item)
      : resource === 'Desc_OreCopper_C'
        ? ['Desc_Wire_C', 'Desc_Cable_C', 'Desc_CopperSheet_C']
        : splitProducts(resource)
            .filter((id) => Object.keys(unitPlan(id).required).length === 1)
            .slice(0, 3)
  if (!ids.length) ids.push(...splitProducts(resource).slice(0, 1))
  if (!ids.length)
    throw new Error(
      'No default recipes consume this resource. Use Current plan to select alternate recipes.',
    )
  const next = { ...s, resource, nodeId: undefined, reserve: {}, goals: [], shared: false }
  return {
    ...next,
    branches: equalSplit(
      ids.map((item) => ({ item, rate: 1 })),
      nodeRate(next),
    ),
  }
}

function handoff(settings: PlanSettings, items: string[]): PlanSettings {
  return {
    ...settings,
    overrides: { ...settings.overrides, ...Object.fromEntries(items.map((id) => [id, 'external'])) },
  }
}
function scaleStep(step: Step, n: number): Step {
  const k = n / step.count
  return {
    ...step,
    count: n,
    inputs: times(step.inputs, k),
    outputs: times(step.outputs, k),
    rate: step.rate * k,
    power: step.power * k,
    peak: step.peak * k,
    slots: step.slots * k,
    shards: step.shards * k,
  }
}
function block(
  id: string,
  item: string,
  name: string,
  region: Region,
  steps: Step[],
  cfg: GuideSettings,
  repeat = 1,
): Block {
  const delta: Amounts = {},
    materials: Amounts = {}
  let count = 0,
    power = 0,
    height = 0
  for (const step of steps) {
    count += step.count
    power += step.power
    addAmounts(delta, step.outputs)
    addAmounts(delta, step.inputs, -1)
    if (step.machine) {
      addAmounts(materials, machines[step.machine].cost, step.count)
      height = Math.max(height, machines[step.machine].size[2])
    }
  }
  const inputs = positive(times(delta, -1)),
    outputs = positive(delta)
  const headroom = Math.max(4, Math.ceil((height + 1) / 4) * 4)
  let nx = 0,
    ny = 0,
    tiles = 0,
    blueprint: Blueprint | undefined
  if (region !== 'source' && count) {
    if (count <= 42) {
      blueprint = designBlueprint(
        { steps, required: inputs, counts: {} },
        { tier: cfg.tier, gap: cfg.gap },
      )
      for (const m of blueprint.modules) {
        const w = Math.ceil(
          (Math.max(...m.placements.map((b) => b.x + b.width / 2)) + cfg.gap / 2) / 8 - eps,
        )
        const d = Math.ceil(
          (Math.max(...m.placements.map((b) => b.y + b.depth / 2)) + cfg.gap / 2) / 8 - eps,
        )
        nx += w
        ny = Math.max(ny, d)
        tiles += w * d
      }
    }
    // Standalone production and large runs use clearance rows instead of
    // enumerating thousands of placements just to count their foundations.
    for (const s of steps)
      if (s.machine && (!blueprint || blueprint.excluded.some((e) => e.item === s.item))) {
        const [w, d] = machines[s.machine].size
        const columns = Math.max(1, Math.ceil(Math.sqrt((s.count * d) / w)))
        const a = Math.ceil(((w + cfg.gap) * columns) / 8),
          b = Math.ceil(((d + cfg.gap) * Math.ceil(s.count / columns)) / 8)
        nx += a
        ny = Math.max(ny, b)
        tiles += a * b
      }
  }
  const roof =
    cfg.growth === 'up' && region !== 'source' && steps.some((t) => roofRequired(t.machine, cfg.smoke))
  return {
    id,
    item,
    name,
    steps,
    region,
    count,
    power,
    inputs,
    roof,
    outputs,
    materials,
    repeat,
    floor: 1,
    site: 1,
    rank: 0,
    headroom,
    tiles,
    nx,
    ny,
    blueprint,
  }
}
type Group = { id: string; item: string; steps: Step[]; region: Region; name?: string }
function makeBlocks(groups: Group[], s: GuideSettings, micro: boolean) {
  const blocks: Block[] = []
  const byDeck: Group[] = []
  for (const group of groups) {
    if (s.growth !== 'up' || group.region === 'source') {
      byDeck.push(group)
      continue
    }
    const outside = group.steps.filter((t) => roofRequired(t.machine, s.smoke))
    const inside = group.steps.filter((t) => !roofRequired(t.machine, s.smoke))
    if (!outside.length || !inside.length) {
      byDeck.push(group)
      continue
    }
    // No block can hide an exhaust under a later floor. Preserve the
    // branch quantities and recalculate transfers between the two groups.
    for (const [suffix, steps] of [
      ['roof', outside],
      ['indoor', inside],
    ] as const) {
      const item = steps.at(-1)!.item
      byDeck.push({
        ...group,
        id: group.id + '-' + suffix,
        steps,
        item,
        name: micro
          ? suffix === 'roof' && group.item !== item
            ? nameOf(item) + ' for ' + nameOf(group.item)
            : nameOf(item)
          : suffix === 'roof'
            ? 'Roof production'
            : 'Indoor production',
      })
    }
  }
  for (const g of byDeck) {
    const { id, item, steps, region } = g
    if (!steps.length) continue
    const push = (key: string, part: string, group: Step[], repeat = 1, name?: string) => {
      blocks.push(block(key, part, name ?? nameOf(part), region, group, s, repeat))
    }
    if (!micro || steps.reduce((sum, t) => sum + t.count, 0) <= s.maxMachines || region === 'source') {
      push(id, item, steps, 1, g.name)
      continue
    }
    for (const [i, t] of steps.entries()) {
      if (t.count <= s.maxMachines) {
        push(id + '-' + i, t.item, [t])
        continue
      }
      // Identical builds share a single set of instructions. Distribute
      // work as evenly as possible, e.g. 25 machines become five sets of 5.
      const copies = Math.ceil(t.count / s.maxMachines)
      const n = Math.floor(t.count / copies),
        larger = t.count - n * copies
      if (larger) push(id + '-' + i + 'a', t.item, [scaleStep(t, n + 1)], larger)
      push(id + '-' + i + 'b', t.item, [scaleStep(t, n)], copies - larger)
    }
  }
  return blocks
}

function assemble(
  blocks: Block[],
  s: GuideSettings,
  settings: PlanSettings,
  micro: boolean,
  routed?: Route,
  placed = false,
): LayoutGuide {
  const counts: Amounts = {},
    materials: Amounts = {},
    required: Amounts = {},
    left = new Map<string, Amounts>()
  let count = 0,
    power = 0,
    tiles = 0
  for (const b of blocks) {
    left.set(b.id, times(b.outputs, b.repeat))
    if (b.region === 'source') addAmounts(required, b.outputs, b.repeat)
    for (const step of b.steps)
      if (step.machine) counts[step.machine] = (counts[step.machine] ?? 0) + step.count * b.repeat
    count += b.count * b.repeat
    power += b.power * b.repeat
    addAmounts(materials, b.materials, b.repeat)
    tiles += b.tiles * b.repeat
  }
  const wells = counts.Build_FrackingExtractor_C
  if (wells) {
    const id = 'Build_FrackingSmasher_C',
      n = Math.ceil(wells / 12)
    counts[id] = n
    count += n
    power += n * machines[id].power
    addAmounts(materials, machines[id].cost, n)
  }
  const flows: Shipment[] = []
  const issues: string[] = []
  for (const b of blocks) {
    for (const [item, amount] of Object.entries(b.inputs)) {
      let demand = amount * b.repeat
      const supply = placed
        ? blocks.toSorted((a, c) => Math.abs(a.floor - b.floor) - Math.abs(c.floor - b.floor))
        : blocks
      for (const upstream of supply) {
        if (upstream === b) continue
        const available = left.get(upstream.id)!
        if (!(available[item] > eps)) continue
        const rate = Math.min(available[item], demand)
        const via = items[item].fluid ? 'pipe' : 'belt'
        const lanes = Math.ceil(rate / laneSpeed(settings, item) - eps)
        flows.push({ from: upstream.id, to: b.id, item, rate, via, lanes })
        available[item] -= rate
        demand -= rate
        if (demand <= eps) break
      }
      if (demand > eps)
        issues.push(
          'Supply ' + fmt(demand) + ' ' + nameOf(item) + ' ' + unit(item) + ' to ' + b.name + '.',
        )
    }
  }
  const outputs: Amounts = {}
  for (const v of left.values()) addAmounts(outputs, positive(v))
  const index = new Map(blocks.map((b) => [b.id, b]))
  const incoming = (b: Block) => flows.filter((l) => l.to === b.id)
  const sorted = new Set<string>()
  function rank(b: Block): number {
    if (sorted.has(b.id)) return b.rank
    sorted.add(b.id)
    b.rank = Math.max(
      0,
      ...incoming(b)
        .filter((l) => index.get(l.from)?.item === l.item || index.get(l.from)?.region === 'source')
        .map((l) => rank(index.get(l.from)!) + 1),
    )
    return b.rank
  }
  for (const b of blocks) rank(b)
  blocks.sort((a, b) => a.rank - b.rank)
  const highest = Math.max(0, ...blocks.map((b) => b.rank))
  const next = blocks.some((b) => b.region === 'next')
  const indoorRanks = [
    ...new Set(blocks.filter((b) => !b.roof && b.region !== 'source').map((b) => b.rank)),
  ].sort((a, b) => b - a)
  const hasRoof = blocks.some((b) => b.roof)
  const available = s.floorLimit - Number(hasRoof)
  const roofFloor = Math.min(available, indoorRanks.length) + 1
  const floors: number[] = [0],
    sizes: number[] = [0]
  for (const b of blocks) {
    if (
      micro &&
      s.growth === 'remote' &&
      (next ? b.region === 'next' : b.rank === highest && b.region !== 'source')
    )
      b.site = 2
    if (s.growth === 'up' && b.region !== 'source') {
      const assigned = b.roof ? roofFloor : Math.min(available, 1 + indoorRanks.indexOf(b.rank))
      if (!placed) b.floor = routed?.machines.find((m) => m.item === b.item)?.floor ?? assigned
      const i = b.floor - 1
      floors[i] = Math.max(floors[i] ?? 0, b.headroom, s.floorHeight ?? 0)
      sizes[i] = (sizes[i] ?? 0) + b.tiles * b.repeat
    }
  }
  const height =
    routed?.decks.map((d) => d.y) ??
    Array.from({ length: floors.length }, (_, i) =>
      floors.slice(0, i).reduce((sum, n) => sum + (n || 0), 0),
    )
  for (const l of flows) {
    const from = index.get(l.from)!,
      to = index.get(l.to)!
    if (from.site !== to.site) {
      l.distance = s.distance
      if (
        !items[l.item].fluid &&
        (s.transfer === 'truck' || (s.transfer === 'auto' && s.distance >= s.threshold))
      ) {
        l.stacks = Math.ceil((l.rate * s.roundTrip) / items[l.item].stack - eps)
        l.lanes = Math.max(1, Math.ceil(l.stacks / 48))
        l.via = 'truck'
      }
    } else if (routed?.settings.smoke === 'all' && l.item === 'Desc_IronIngot_C') {
      l.via = 'lift'
      l.viaFloor = 2
    } else if (from.floor !== to.floor) {
      l.rise = height[to.floor - 1] - height[from.floor - 1]
      l.via = items[l.item].fluid ? 'vertical pipe' : 'lift'
    }
  }
  const area = 64 * (s.growth === 'up' ? Math.max(...sizes.filter(Number.isFinite)) : tiles)
  const sites = Math.max(1, ...blocks.map((b) => b.site))
  if (settings.power !== null && power > settings.power + eps)
    issues.push('Allow ' + fmt(power - settings.power, 1) + ' MW more average power.')
  for (const [item, rate] of Object.entries(required)) {
    const limit = settings.limits[item]
    if (limit !== undefined && rate > limit + eps)
      issues.push('Supply ' + fmt(rate - limit) + ' more ' + nameOf(item) + ' ' + unit(item) + '.')
  }
  for (const b of blocks)
    for (const step of b.steps)
      if (step.count)
        for (const [item, n] of [...Object.entries(step.inputs), ...Object.entries(step.outputs)]) {
          if (n / step.count > laneSpeed(settings, item) + eps)
            issues.push(nameOf(step.item) + ' needs faster transport at its ' + nameOf(item) + ' port.')
        }
  return {
    blocks,
    flows,
    count,
    counts,
    power,
    outputs,
    required,
    materials,
    tiles,
    area,
    floors: floors.length,
    sites,
    floorHeights: height,
    issues: [...new Set(issues)],
  }
}

// A footprint can put copies of the same step on different floors. Split
// totals by machine count at the original clock, then match material flows
// again so each lift has exactly one source floor and one destination.
function fitted(
  layout: LayoutGuide,
  cfg: GuideSettings,
  s: PlanSettings & Pick<Project, 'route'>,
  micro: boolean,
) {
  if (cfg.growth !== 'up' || !cfg.pad) return layout
  const rebuild = (cells: Cell[]) => {
    const blocks: Block[] = []
    for (const b of layout.blocks) {
      const group = cells.filter((c) => c.owner === b)
      const floors = [...new Set(group.map((c) => c.floor))].sort((a, v) => a - v)
      if (floors.length <= 1) {
        blocks.push({ ...b, floor: floors[0] ?? 1, rank: 0 })
        continue
      }
      for (const floor of floors) {
        const batch = group.filter((c) => c.floor === floor)
        const id = b.id + '-f' + floor
        const add = (key: string, steps: Step[], repeat = 1) => {
          const item = steps.at(-1)!.item
          const name = micro ? nameOf(item) : 'Production · F' + floor
          const part = block(key, item, name, b.region, steps, cfg, repeat)
          blocks.push({ ...part, floor })
        }
        if (b.repeat === 1) {
          add(
            id,
            b.steps.flatMap((t, i) => {
              const n = batch.filter((c) => c.step === i).length
              return n ? [scaleStep(t, n)] : []
            }),
          )
          for (const c of batch) c.blockId = id
        } else {
          // Repeated blocks always contain a single production step.
          const size = b.steps[0].count,
            full = Math.floor(batch.length / size),
            tail = batch.length % size
          if (full) add(id, b.steps, full)
          if (tail) add(id + '-tail', [scaleStep(b.steps[0], tail)])
          batch.forEach((c, i) => (c.blockId = i < full * size ? id : id + '-tail'))
        }
      }
    }
    return assemble(blocks, cfg, s, micro, undefined, true)
  }
  const connected = connectedPad(layout, cfg, s.route, rebuild)
  if (connected) return connected
  const fallback = fitStack(layout, cfg, rebuild)
  if (fallback.fit && cfg.localBelts !== false && cfg.floorLimit < 5 && layout.count <= 24) {
    const taller = connectedPad(layout, { ...cfg, floorLimit: 5 }, s.route, rebuild)
    if (taller && taller.floors > cfg.floorLimit) fallback.remedy = { floorLimit: taller.floors }
  }
  return fallback
}

function sourceGroups(steps: Step[]): Group[] {
  return steps
    .filter((t) => !t.recipe)
    .map((t) => ({ id: 'source-' + t.item, item: t.item, region: 'source', steps: [t] }))
}

export function guide(project: Project, cfg = project.guide ?? START_GUIDE): Guide {
  const split = cfg.source === 'split'
  const settings: PlanSettings = split ? { ...INITIAL, belt: project.belt, pipe: project.pipe } : project
  const rawSettings = { ...settings, miner: cfg.miner, purity: cfg.purity }
  const s = split ? rawSettings : settings
  if (split && !mines.includes(cfg.resource))
    throw new Error('Select a solid node or switch to Current plan for fluids.')
  const capacity = split ? nodeRate(cfg) : project.rate
  const allocated = split ? cfg.branches.reduce((sum, b) => sum + b.rate, 0) : project.rate
  const seeds = split ? cfg.branches : [{ item: project.product, rate: project.rate }]
  const ids = seeds.map((g) => g.item)
  const goals = asAmounts(cfg.goals)
  if (Object.keys(goals).some((k) => ids.includes(k)))
    throw new Error('This item is already in your supply. Change its branch amount instead.')
  const extra = cfg.goals.length ? planTargets(handoff(s, ids), goals) : undefined
  const notes: string[] = []
  let fraction = 1,
    limiting: string | undefined
  const targets: Amounts = { ...goals },
    reserved: Amounts = {}
  const branches = seeds.map((g) => {
    const perUnit = split ? unitPlan(g.item).required[cfg.resource] : 1
    if (!perUnit || (split && items[g.item].resource))
      throw new Error(
        nameOf(g.item) + ' does not use this resource in its default recipe. Choose a different branch.',
      )
    const original = g.rate / perUnit
    const consumed = extra?.required[g.item] ?? 0
    const keep = extra ? (cfg.reserve[g.item] ?? (consumed > eps ? 0 : original)) : original
    const make = Math.max(consumed + keep, cfg.rebalance ? 0 : original)
    const available = Math.max(0, original - keep)
    if (consumed > eps && available / consumed < fraction) {
      fraction = available / consumed
      limiting = g.item
    }
    reserved[g.item] = keep
    if (make - consumed > eps) targets[g.item] = make - consumed
    return {
      item: g.item,
      raw: g.rate,
      perUnit,
      original,
      consumed,
      keep,
      make,
      needed: make * perUnit,
      available,
    }
  })
  if (!Object.keys(targets).length) throw new Error('Give at least one branch a positive rate.')
  if (extra && !branches.some((b) => b.consumed > eps))
    notes.push(
      'The next product uses none of these outputs with the selected recipes. Its own supply chain is included.',
    )
  const combined = planTargets(s, targets)
  const work = combined.steps.filter((t) => t.recipe)
  const megaGroups = sourceGroups(combined.steps)
  if (work.length)
    megaGroups.push({
      id: 'factory',
      item: work.at(-1)!.item,
      name: 'Central factory',
      region: 'line',
      steps: work,
    })
  const mega = fitted(assemble(makeBlocks(megaGroups, cfg, false), cfg, s, false), cfg, s, false)
  const groups: Group[] = [],
    sources: Amounts = {}
  const active = branches.filter((b) => b.make > eps)
  const melt =
    split && active.length > 1
      ? unitPlan(active[0].item).steps.find(
          (t) =>
            t.machine === 'Build_SmelterMk1_C' &&
            t.inputs[cfg.resource] &&
            active.every(
              (b) => b.item !== t.item && unitPlan(b.item).steps.some((step) => step.item === t.item),
            ),
        )
      : undefined
  const share = cfg.shared && melt ? melt.item : undefined
  function append(steps: Step[], prefix: string, region: Region) {
    for (const [i, t] of steps.entries())
      if (t.recipe) groups.push({ id: prefix + '-' + i, steps: [t], item: t.item, region })
  }
  for (const b of active) {
    const p = plan({ ...(share ? handoff(s, [share]) : s), product: b.item, rate: b.make })
    addAmounts(sources, p.required)
    if (split)
      groups.push({
        id: 'branch-' + b.item,
        item: b.item,
        steps: p.steps.filter((t) => t.recipe),
        region: 'line',
      })
    else append(p.steps, 'main', 'line')
  }
  if (share && sources[share] > eps) {
    const p = plan({ ...s, product: share, rate: sources[share] })
    delete sources[share]
    addAmounts(sources, p.required)
    groups.unshift({
      id: 'shared',
      item: share,
      name: 'Shared smelting',
      steps: p.steps.filter((t) => t.recipe),
      region: 'line',
    })
  }
  if (extra) {
    for (const [id, n] of Object.entries(extra.required))
      if (!ids.includes(id)) sources[id] = (sources[id] ?? 0) + n
    append(extra.steps, 'next', 'next')
  }
  if (Object.keys(sources).length)
    groups.unshift(...sourceGroups(planTargets(s, positive(sources)).steps))
  const matched =
    !cfg.pad &&
    !split &&
    !extra &&
    cfg.growth === 'up' &&
    cfg.floorLimit >= 3 &&
    supportsIronRoute(combined)
  const routed = matched ? ironRoute(combined, guideRouteSettings(cfg, project.route)) : undefined
  let micro = fitted(assemble(makeBlocks(groups, cfg, true), cfg, s, true, routed), cfg, s, true)
  if (
    cfg.growth === 'up' &&
    !routed &&
    !split &&
    !extra &&
    !cfg.pad &&
    !canRouteIronRows(combined, micro, { ...cfg, style: 'micro' })
  ) {
    micro = balanceRows(micro, cfg, (blocks) => assemble(blocks, cfg, s, true, undefined, true))
  }
  if (routed && cfg.style === 'micro')
    notes.push(
      'Production blocks follow the three-deck layout. Footprint estimates cover only the machines and aisles. The routed deck with belts uses ' +
        fmt(routed.footprint) +
        ' m² on the ground.',
    )
  const selected = cfg.style === 'micro' ? micro : mega
  if (selected.fitProblem && cfg.pad && selected.count <= 60) {
    // Only recommend a new size once a placement actually succeeds.
    const retry = (patch: Partial<GuideSettings>) =>
      fitted(selected, { ...cfg, ...patch }, s, cfg.style === 'micro')
    if (cfg.floorLimit < 24) {
      const tall = retry({ floorLimit: 24 })
      if (tall.fit) selected.remedy = { floorLimit: tall.floors }
    }
    const { width, depth } = cfg.pad
    for (const delta of [1, 2, 3, 4, 6, 8]) {
      if (selected.remedy) break
      const shapes = [
        { width: width + delta, depth },
        { width, depth: depth + delta },
        { width: width + delta, depth: depth + delta },
      ]
      for (const pad of shapes.sort((a, b) => a.width * a.depth - b.width * b.depth)) {
        if (pad.width <= 64 && pad.depth <= 64 && retry({ pad }).fit) {
          selected.remedy = { pad }
          break
        }
      }
    }
  }
  const request = split ? (selected.required[cfg.resource] ?? 0) : branches[0].make
  const shortage = clean(Math.max(0, request - capacity))
  if (split && request > capacity + eps) {
    const speed = (100 * request) / capacity
    const suggestion =
      speed <= 250 && request <= belts[s.belt - 1]
        ? 'Set the miner to ' +
          fmt(speed, 3) +
          '% with ' +
          Math.ceil((speed - 100) / 50 - eps) +
          ' power shard(s), or bring in another supply.'
        : 'Connect another node or reduce the reserved outputs.'
    notes.push('Short by ' + fmt(shortage) + ' ' + nameOf(cfg.resource) + '/min. ' + suggestion)
  }
  if (split && capacity > belts[s.belt - 1] && request > belts[s.belt - 1])
    notes.push('This miner can exceed your selected belt. Check the output port.')
  if (extra && limiting)
    notes.unshift(
      nameOf(limiting) +
        ' limits the existing supply to ' +
        fmt(fraction * 100, 1) +
        '% of the next target.',
    )
  if (selected.fit?.connected)
    notes.push(
      'The footprint includes the planned belts, junctions and lift shafts. Leave the marked shaft tiles open.',
    )
  else if (selected.fit)
    notes.push(
      'The ' +
        cfg.pad!.width +
        ' × ' +
        cfg.pad!.depth +
        ' foundation footprint includes shaft gaps and landing space. Connect local ports, belt supports and power in game.',
    )
  if (selected.blocks.some((b) => b.roof))
    notes.push(
      'Keep the roof open above ' +
        [
          ...new Set(
            selected.blocks.filter((b) => b.roof).flatMap((b) => b.steps.map((t) => nameOf(t.machine!))),
          ),
        ].join(', ') +
        '. Site extractors stay outdoors.',
    )
  if (selected.floors > 1)
    notes.push(
      'Floor spacing includes a 1 m foundation and rounds up to a 4 m increment. Reserve space for lifts and power.',
    )
  if (selected.flows.some((l) => l.via === 'truck'))
    notes.push(
      'Truck counts assume 48 filled stacks per dedicated trip. Include both stops in your round-trip time and check fuel and station throughput.',
    )
  if (selected.counts.Build_FrackingSmasher_C)
    notes.push('Include one pressurizer per well, estimated at up to twelve extractors per well.')
  const keys = Object.keys(targets)
  const single =
    keys.length === 1 && targets[keys[0]] >= 0.01 && targets[keys[0]] <= 100000
      ? {
          ...INITIAL,
          ...s,
          product: keys[0],
          rate: clean(targets[keys[0]]),
          name: nameOf(keys[0]).slice(0, 64),
          notes: '',
          checked: [],
          guide: undefined,
          otherGuide: undefined,
          route: undefined,
        }
      : undefined
  return {
    config: cfg,
    capacity,
    allocated,
    request,
    shortage,
    branches,
    fraction,
    limiting,
    targets,
    reserved,
    micro,
    mega,
    active: selected,
    canShare: !!melt,
    linkItem: share,
    notes,
    combined,
    single,
  }
}

export function transferLabel(l: Shipment) {
  if (l.viaFloor) return 'Lifts via F' + l.viaFloor
  if (l.liftKeys && l.rise)
    return (
      (l.sharedLift ? 'Shared ' : '') +
      l.liftKeys.join(l.stagedLifts ? ' → ' : ' + ') +
      (l.rise > 0 ? ' ↑ ' : ' ↓ ') +
      fmt(Math.abs(l.rise)) +
      ' m'
    )
  const n = l.lanes
  const kind = l.via + (n > 1 ? 's' : '')
  return (
    n +
    ' ' +
    kind +
    (l.rise
      ? ' · ' + (l.rise > 0 ? '↑ ' : '↓ ') + fmt(Math.abs(l.rise)) + ' m'
      : l.distance
        ? ' · ' + fmt(l.distance) + ' m'
        : '')
  )
}
export function blockProject(project: Project, g: Guide, b: Block): Project | undefined {
  const outputs = Object.keys(b.outputs)
  if (
    outputs.length !== 1 ||
    outputs[0] !== b.item ||
    b.outputs[b.item] < 0.01 ||
    b.outputs[b.item] > 100000
  )
    return
  const s =
    g.config.source === 'split'
      ? {
          ...INITIAL,
          miner: g.config.miner,
          purity: g.config.purity,
          belt: project.belt,
          pipe: project.pipe,
        }
      : project
  const overrides = { ...s.overrides }
  for (const id of Object.keys(b.inputs)) overrides[id] = 'external'
  delete overrides[b.item]
  for (const t of b.steps) if (t.recipe) overrides[t.item] = t.recipe.id
  const p = {
    ...s,
    name: b.name.slice(0, 64),
    notes: '',
    checked: [],
    product: b.item,
    rate: clean(b.outputs[b.item]),
    overrides,
    guide: undefined,
    otherGuide: undefined,
    route: undefined,
  }
  try {
    const result = plan(p)
    if (
      result.count !== b.count ||
      result.steps.filter((t) => t.recipe).length !== b.steps.filter((t) => t.recipe).length
    )
      return
    return p
  } catch {
    return
  }
}
