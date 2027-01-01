import { byRecipe, items, nameOf, unit } from '../src/core/catalog'
import { laneSpeed, plan, type Plan } from '../src/core/plan'
import { area, type Candidate } from '../src/core/optimize'
import type { Project } from '../src/core/project'
import { designBlueprint, type BlueprintOptions } from '../src/core/blueprint'
import { configuredRates } from '../src/world/compare'
import {
  diagnose,
  nameOfPlace,
  nominalRate,
  productOf,
  summarize,
  type Place,
  type World,
} from '../src/world/data'
import { named, num, planLink } from './parameters'

export function summary(p: Plan) {
  return {
    machines: p.count,
    averageMW: num(p.power),
    peakMW: num(p.peak),
    machineAreaM2: num(area(p)),
    inputsPerMinute: named(p.required),
    surplusPerMinute: named(p.surplus),
    shards: p.shards,
    somersloops: p.sloops,
    passesChecks: !p.issues.length,
    violations: p.issues.length,
    estimatedRateWithinLimits: num(p.possible),
  }
}
export function option(c: Candidate) {
  return {
    ...summary(c.plan),
    clockLimit: c.project.clock,
    methods: c.plan.steps.filter((s) => s.recipe).map((s) => s.recipe!.name),
  }
}
export function explainPlan(project: Project, detail: 'summary' | 'steps' | 'full') {
  const p = plan(project)
  return {
    target: { item: nameOf(project.product), rate: project.rate, unit: unit(project.product) },
    ...summary(p),
    buildingCounts: named(p.counts),
    externalInputs: p.imports.map(nameOf),
    issues: p.issues.map((i) => ({
      kind: i.kind,
      item: i.item ? nameOf(i.item) : undefined,
      need: num(i.need),
      have: num(i.have),
      action: i.message,
    })),
    ...(detail === 'summary'
      ? {}
      : {
          steps: p.steps.map((s) => ({
            item: nameOf(s.item),
            machine: s.machine ? nameOf(s.machine) : 'External',
            count: s.count,
            recipe: s.recipe?.name ?? (s.machine ? 'Extraction' : 'Supplied'),
            clockPercent: num(s.clock),
            MW: num(s.power),
            inputs: named(s.inputs),
            outputs: named(s.outputs),
            ...(s.factor > 1 ? { outputMultiplier: s.factor } : {}),
            ...(s.shards ? { shards: s.shards } : {}),
          })),
          buildingMaterials: named(p.costs),
        }),
    ...(detail === 'full'
      ? {
          connections: p.flows.map((f) => ({
            fromStep: nameOf(f.from),
            toStep: nameOf(f.to),
            item: nameOf(f.item),
            perMinute: num(f.rate),
          })),
          transport: Object.entries(p.totals).map(([id, amount]) => ({
            item: nameOf(id),
            perMinute: num(amount),
            medium: items[id].fluid ? 'pipe' : 'belt',
            tier: items[id].fluid ? project.pipe : project.belt,
            requiredLines: Math.ceil(amount / laneSpeed(project, id) - 1e-8),
            configuredLines: project.lanes[id] ?? 1,
          })),
        }
      : {}),
    assumptions:
      'Steady state, evenly clocked. Limits use average power, one shared trunk per item unless specified, and one port per machine and material. Check peak power and dispose of excess.',
    planLink: planLink(project),
  }
}
export function blueprintResult(project: Project, opts: BlueprintOptions, number: number) {
  const p = plan(project),
    d = designBlueprint(p, opts),
    mod = d.modules[number - 1]
  if (!mod && d.modules.length) throw new Error(`Choose a module between 1 and ${d.modules.length}.`)
  return {
    format: d.format,
    version: d.version,
    designer: opts.tier,
    designerSideMeters: d.size,
    aisleMeters: d.gap,
    placed: d.placed,
    modules: d.modules.length,
    reviewedLayouts: d.trialCount,
    method:
      'Single floor. Minimize module count first, then nearest-supplier distance. Heuristic, no guarantee of optimal routing.',
    excluded: d.excluded.map((e) => ({
      ...e,
      item: nameOf(e.item),
      machine: e.machine && nameOf(e.machine),
    })),
    planIssues: p.issues.map((i) => i.message),
    module: mod && {
      number,
      inputsPerMinute: named(mod.inputs),
      outputsPerMinute: named(mod.outputs),
      machineMaterials: named(mod.materials),
      maxHeightMeters: mod.height,
      occupiedM2: mod.occupied,
      placements: mod.placements.map((t) => ({
        ...t,
        machine: nameOf(t.machine),
        recipe: nameOf(t.recipe),
        item: nameOf(t.item),
      })),
    },
    instructions:
      'Meters from the top left of a square floor, +X right, +Y down. x,y are envelope centers. origin is the estimated actor pivot. Yaw is clockwise from the stock orientation. Aisle splits at boundaries. Route and verify belts, pipes, power and access in game. This placement guide is not a native .sbp.',
    planLink: planLink(project, opts),
  }
}
export function placeSummary(p: Place) {
  const product = productOf(p)
  return {
    id: p.id,
    type: nameOfPlace(p),
    kind: p.kind,
    atMeters: p.at.map(num),
    yawDegrees: num((p.yaw * 180) / Math.PI),
    recipe: p.recipe ? (byRecipe.get(p.recipe)?.name ?? p.recipe) : undefined,
    ...(p.kind === 'machine'
      ? {
          clockPercent: num(p.clock),
          standby: p.paused,
          producingFlag: p.running,
          boost: p.boost,
          product: product ? nameOf(product) : undefined,
          ratedPerMinute: p.recipe ? nominalRate(p) : undefined,
          measuredProductivityPercent: p.efficiency === undefined ? undefined : num(p.efficiency),
          observedPowerCables: p.powerCables,
        }
      : {}),
    inputBuffer: p.input && named(p.input),
    outputOrStorage: p.output && named(p.output),
  }
}
export function inspection(w: World, query: string, offset: number, limit: number) {
  const q = query.toLowerCase().trim()
  const matches = w.places.filter(
    (p) =>
      !q ||
      [p.id, p.type, p.label, nameOfPlace(p), p.kind, p.recipe && nameOf(p.recipe)].some((v) =>
        v?.toLowerCase().includes(q),
      ),
  )
  const s = summarize(w)
  return {
    source: w.source,
    version: w.version,
    build: w.build,
    hours: w.hours,
    designerMeters: w.dimensions,
    totals: {
      machines: s.machines,
      belts: s.belts,
      beltMeters: s.beltMeters,
      pipes: s.pipes,
      railMeters: s.railMeters,
      foundations: s.foundations,
      trains: w.trains?.length ?? 0,
      beltConnections: w.links.length,
      findings: diagnose(w).length,
    },
    buildingCounts: named(s.counts),
    stored: named(s.contents),
    buildingMaterials: w.cost && named(w.cost),
    unlockedRecipeCount: w.recipes?.length,
    configuredGrossPrimaryOutputs: named(configuredRates(w)),
    matched: matches.length,
    offset,
    buildings: matches.slice(offset, offset + limit).map(placeSummary),
    interpretation:
      'Snapshot of supported objects. Rates are theoretical primary output per minute at saved clocks, excluding standby. A save cannot establish sustained throughput.',
  }
}
