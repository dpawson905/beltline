import { z } from 'zod'
import { INITIAL, type Project } from '../src/core/project'
import { guideDrawing } from '../src/core/guideRoute'
import { guide, preset, nodeRate, equalSplit, transferLabel, type LayoutGuide } from '../src/core/guide'
import { readGuide, START_GUIDE } from '../src/core/guideConfig'
import { plan } from '../src/core/plan'
import { DEFAULT_ITEM, nameOf, unit } from '../src/core/catalog'
import { connectionLink, decodeProposal, stackLink } from '../src/core/share'
import { plannerRoute, currentStack } from '../src/core/plannerRoute'
import { junctions, type Junction } from '../src/core/connections'
import { ROUTING, onFloor, type Route, type Run } from '../src/core/routing'
import {
  buildProject,
  type Args,
  name,
  named,
  num,
  parameters,
  planLink,
  resolveItem,
  rate,
} from './parameters'

const goal = z.strictObject({ item: name, rate })
const amount = z.strictObject({ item: name, rate: z.number().min(0).max(100000) })
const smoke = z
  .enum(['vents', 'all'])
  .optional()
  .describe(
    'Roof rule. Vents keeps stacks and exhaust vents in open air. All includes brief puffs from constructors and converters.',
  )
const mood = z.enum(['micro', 'mega'])
const connection = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .optional()
  .describe(
    'Trace a drawing number such as S1, M2 or L3, or its internal part ID. Shows both ends of a lift. Return the trace previewLink to open the highlighted part.',
  )
function tracePart(r: Route, network: Junction[], planURL: string, key?: string, floor = 0) {
  if (!key) return
  const node = network.find((n) => n.key === key.toUpperCase() || n.id === key)
  if (!node)
    throw new Error('No such connection. Choose a numbered splitter, merger or lift from this drawing.')
  function end(line: Run, entry: boolean) {
    const id = entry ? line.from : line.to
    const m = r.machines.findIndex((v) => v.id === id)
    const j = network.find((v) => v.id === id)
    return {
      id,
      key: m >= 0 ? String(m + 1).padStart(2, '0') : j?.key,
      name: m >= 0 ? nameOf(r.machines[m].type) : (j?.label ?? (entry ? 'Supply' : 'Output')),
      floor: line.floor,
      rate: num(line.rate),
      item: nameOf(line.item),
      raised: !!line.bridge,
    }
  }
  return {
    key: node.key,
    previewLink: connectionLink(
      planURL,
      node.key,
      floor && onFloor(floor, node.from, node.to) ? floor : node.from,
    ),
    id: node.id,
    name: node.label,
    item: nameOf(node.item),
    fromFloor: node.from,
    toFloor: node.to,
    inputHeight: node.start,
    outputHeight: node.end,
    findings: node.issues,
    inputs: node.inputs.map((l) => end(l, true)),
    outputs: node.outputs.map((l) => end(l, false)),
  }
}
export const guideInputs = {
  connection,
  ...parameters,
  source: z
    .enum(['split', 'plan'])
    .optional()
    .describe(
      'Split a single solid node with standard recipes, or divide the current plan respecting custom settings.',
    ),
  style: mood.optional(),
  resource: name.optional().describe('Solid node, default Iron Ore.'),
  branches: z
    .array(amount)
    .min(1)
    .max(8)
    .optional()
    .describe(
      'Amounts of raw material allocated per minute, e.g. 20 ore each to Iron Plate, Iron Rod, Screws.',
    ),
  goals: z
    .array(goal)
    .max(8)
    .optional()
    .describe('Additional downstream net outputs per minute, such as 5 Reinforced Iron Plates.'),
  reserves: z
    .array(amount)
    .max(8)
    .optional()
    .describe(
      'Existing outputs to retain each minute. Unused branches are preserved by default. Use zero to redirect their supply.',
    ),
  distribution: z.enum(['balanced', 'manifold']).optional(),
  bridge: z.boolean().optional(),
  floorHeight: z.union([z.literal(12), z.literal(16), z.literal(20), z.literal(24)]).optional(),
  sharedSmelters: z.boolean().optional(),
  rebalance: z.boolean().optional(),
  localBelts: z
    .boolean()
    .optional()
    .describe(
      'Try routing local belts in a limited footprint. Defaults to true. False packs machines and vertical transfers only.',
    ),
  padTiles: z
    .strictObject({ width: z.number().int().min(2).max(64), depth: z.number().int().min(2).max(64) })
    .nullable()
    .optional()
    .describe(
      'Limit a vertical build to this foundation footprint. Defaults growth to up. Inspect drawing.mode for local routing. Null turns the limit off.',
    ),
  maxMachines: z.number().int().min(1).max(32).optional(),
  designer: z.number().int().min(1).max(3).optional(),
  aisleMeters: z.number().min(0).max(8).optional(),
  smoke,
  growth: z.enum(['out', 'up', 'remote']).optional(),
  maxFloors: z.number().int().min(2).max(24).optional(),
  distanceMeters: z.number().min(1).max(50000).optional(),
  transport: z.enum(['auto', 'belt', 'truck']).optional(),
  truckFromMeters: z.number().min(1).max(50000).optional(),
  roundTripMinutes: z.number().min(0.1).max(10000).optional(),
  deck: z
    .number()
    .int()
    .min(1)
    .max(24)
    .optional()
    .describe('For growth up, return machine, junction and transfer coordinates for this floor.'),
  block: z
    .number()
    .min(1)
    .int()
    .optional()
    .describe('Return detailed instructions for one build block by number.'),
}
export const routeInputs = {
  ...parameters,
  connection,
  padTiles: guideInputs.padTiles,
  maxFloors: guideInputs.maxFloors,
  localBelts: guideInputs.localBelts,
  smoke,
  build: z.enum(['up', 'out']).optional(),
  distribution: z.enum(['manifold', 'balanced']).optional(),
  bridge: z.boolean().optional().describe('Lift screws above plates for the final crossing.'),
  floorHeight: z.union([z.literal(12), z.literal(16), z.literal(20), z.literal(24)]).optional(),
  floor: z
    .number()
    .int()
    .min(0)
    .max(24)
    .default(0)
    .describe('Return detailed placements for one floor. 0 summarizes the whole line.'),
}
async function project(a: Args) {
  if (a.product || a.rate || a.planFile || a.planLink) return buildProject(a)
  return buildProject({ ...a, product: DEFAULT_ITEM, rate: INITIAL.rate })
}
export async function routeResult(a: z.infer<z.ZodObject<typeof routeInputs>>) {
  let p = await project(a)
  if (
    a.planLink &&
    decodeProposal(a.planLink).view === 'guide' &&
    p.guide?.source === 'split' &&
    !a.product
  )
    throw new Error(
      'Use guide_factory for this split guide. Pass the same planLink, plus deck or connection for details.',
    )
  if (a.build === 'out' && a.padTiles) throw new Error('A footprint limit needs build up.')
  const initial = p.route ?? ROUTING
  const settings = {
    smoke: a.smoke ?? initial.smoke,
    stack: a.build ? a.build === 'up' : a.padTiles ? true : initial.stack,
    height: a.floorHeight ?? initial.height,
    distribution: a.distribution ?? initial.distribution,
    bridge: a.bridge ?? initial.bridge,
  }
  if (a.padTiles !== undefined || a.maxFloors !== undefined || a.localBelts !== undefined) {
    const cfg = currentStack(p, settings)
    const key = p.guide?.source === 'split' ? 'otherGuide' : 'guide'
    p = {
      ...p,
      [key]: readGuide({
        ...cfg,
        pad: a.padTiles === null ? undefined : (a.padTiles ?? cfg.pad),
        floorLimit: a.maxFloors ?? cfg.floorLimit,
        localBelts: a.localBelts ?? cfg.localBelts,
      }),
    }
  }
  const solution = plan(p)
  const { route: r, error, general, recommendedFloors } = plannerRoute(p, solution, settings)
  if (!r) throw new Error(error ?? 'Choose build up to generate a stack at this target.')
  const network = junctions(r)
  const d = r.decks.find((d) => d.floor === a.floor)
  if (a.floor && !d) throw new Error('This arrangement has no such floor.')
  const runs = r.runs.filter((l) => l.floor === a.floor)
  const link = planLink({ ...p, route: settings })
  const focus = a.planLink ? decodeProposal(a.planLink).focus : undefined
  return {
    output: nameOf(p.product),
    perMinute: p.rate,
    settings: r.settings,
    previewLink: stackLink(link),
    trace: tracePart(
      r,
      network,
      link,
      a.connection ?? focus?.key,
      a.floor || (!a.connection ? focus?.floor : undefined),
    ),
    suggestedChange: recommendedFloors ? { maxFloors: recommendedFloors } : undefined,
    connectionCheck: {
      scope: general
        ? 'Inter-floor transfers only. Local routing still needed.'
        : 'Planned junctions and lift ports',
      checked: network.length,
      findings: network
        .filter((n) => n.issues.length)
        .map((n) => ({ key: n.key, id: n.id, issues: n.issues })),
    },
    deckFootprintM2: r.footprint,
    foundations: r.tiles,
    decks: r.decks,
    fittings: r.fittings.length,
    liftCount: r.lifts.length,
    liftMeters: r.liftMeters,
    minimumBeltTier: r.minTier,
    beltCenterlineMeters: num(r.beltMeters),
    lifts: r.lifts
      .filter((l) => onFloor(a.floor, l.fromFloor, l.toFloor))
      .map((l) => ({ ...l, item: nameOf(l.item), rate: num(l.rate) })),
    ...(d
      ? {
          floor: d,
          machines: r.machines
            .filter((m) => m.floor === d.floor)
            .map((m) => ({
              ...m,
              item: nameOf(m.item),
              type: nameOf(m.type),
              clockPercent: solution.steps.find((t) => t.item === m.item)?.clock,
            })),
          junctions: r.fittings.filter((m) => m.floor === d.floor),
          runs: runs.map((l) => ({ ...l, item: nameOf(l.item), rate: num(l.rate) })),
        }
      : {}),
    steps: r.notes,
    openRoof: r.settings.stack
      ? r.machines.filter((m) => m.floor === r.decks.at(-1)!.floor).map((m) => m.id)
      : [],
    issues: [
      ...solution.issues.map((t) => t.message),
      ...(r.minTier > p.belt
        ? ['The busiest planned run needs Mk.' + r.minTier + '. The project uses Mk.' + p.belt + '.']
        : []),
    ],
    coordinates:
      'Meters, X east, Z south, Y up. Deck starts at the northwest corner. Heading is clockwise from east. Runs show belt centerlines through fittings. Check bends, support and socket snapping in game. Miner and exterior lifts excluded from footprint.',
    planLink: link,
  }
}
function result(l: LayoutGuide) {
  return {
    machines: l.count,
    counts: named(l.counts),
    averageMW: num(l.power),
    inputs: named(l.required),
    outputs: named(l.outputs),
    buildBlocks: l.blocks.length,
    padFits: l.fit ? true : l.fitProblem ? false : undefined,
    floors: l.floors,
    sites: l.sites,
    estimatedTiles: l.tiles,
    estimatedGroundM2: l.area,
    issues: l.issues,
  }
}
export async function guideResult(a: z.infer<z.ZodObject<typeof guideInputs>>) {
  const current = await project(a)
  const source =
    a.source ??
    (a.branches || a.resource
      ? 'split'
      : (current.guide?.source ?? (a.product || a.planFile || a.planLink ? 'plan' : 'split')))
  let cfg = current.guide?.source === source ? current.guide : { ...START_GUIDE, source }
  const original = nodeRate(cfg)
  cfg = { ...cfg, miner: a.miner ?? cfg.miner, purity: a.purity ? current.purity : cfg.purity }
  if (a.resource && resolveItem(a.resource) !== cfg.resource) cfg = preset(cfg, resolveItem(a.resource))
  else if (source === 'split' && !a.branches && original !== nodeRate(cfg)) {
    const total = cfg.branches.reduce((sum, b) => sum + b.rate, 0)
    const capacity = nodeRate(cfg)
    cfg = {
      ...cfg,
      branches: total
        ? cfg.branches.map((b) => ({ ...b, rate: (b.rate * capacity) / total }))
        : equalSplit(cfg.branches, capacity),
      reserve: {},
    }
  }
  const goals = (arr: typeof a.branches) =>
    arr?.map((v) => ({ item: resolveItem(v.item), rate: v.rate }))
  const reserve = goals(a.reserves)
  if (a.padTiles && a.growth && a.growth !== 'up') throw new Error('A footprint limit needs growth up.')
  const config = readGuide({
    ...cfg,
    distribution: a.distribution ?? cfg.distribution,
    bridge: a.bridge ?? cfg.bridge,
    floorHeight: a.floorHeight ?? cfg.floorHeight,
    smoke: a.smoke ?? current.guide?.smoke ?? current.route?.smoke ?? cfg.smoke,
    style: a.style ?? cfg.style,
    branches: goals(a.branches) ?? cfg.branches,
    goals: goals(a.goals) ?? cfg.goals,
    reserve: reserve ? Object.fromEntries(reserve.map((v) => [v.item, v.rate])) : cfg.reserve,
    shared: a.sharedSmelters ?? cfg.shared,
    rebalance: a.rebalance ?? cfg.rebalance,
    maxMachines: a.maxMachines ?? cfg.maxMachines,
    tier: a.designer ?? cfg.tier,
    gap: a.aisleMeters ?? cfg.gap,
    growth: a.growth ?? (a.padTiles ? 'up' : cfg.growth),
    localBelts: a.localBelts ?? cfg.localBelts,
    pad: a.padTiles === null ? undefined : (a.padTiles ?? cfg.pad),
    floorLimit: a.maxFloors ?? cfg.floorLimit,
    distance: a.distanceMeters ?? cfg.distance,
    transfer: a.transport ?? cfg.transfer,
    threshold: a.truckFromMeters ?? cfg.threshold,
    roundTrip: a.roundTripMinutes ?? cfg.roundTrip,
    done: [],
  })
  const p: Project = { ...current, guide: config }
  const g = guide(p)
  const link = planLink(p, undefined, 'guide')
  const focus = a.planLink ? decodeProposal(a.planLink).focus : undefined
  const selection = a.connection ?? focus?.key
  const ids = new Map(g.active.blocks.map((b, i) => [b.id, i + 1]))
  let drawing
  if (config.growth === 'up') {
    try {
      const { mode, route: r } = guideDrawing(p, g)
      if (a.deck && !r.decks.some((d) => d.floor === a.deck))
        throw new Error('The selected floor is outside this layout.')
      const network = junctions(r)
      drawing = {
        mode,
        previewLink: stackLink(link),
        trace: tracePart(
          r,
          network,
          link,
          selection,
          a.deck ?? (!a.connection ? focus?.floor : undefined),
        ),
        connectionCheck: {
          checked: network.length,
          findings: network
            .filter((j) => j.issues.length)
            .map((j) => ({ key: j.key, id: j.id, issues: j.issues })),
        },
        minimumBeltMk: r.runs.some((l) => !l.pipe) ? r.minTier : undefined,
        ...(mode === 'reinforced'
          ? { distribution: r.settings.distribution, bridge: r.settings.bridge }
          : {}),
        footprintM2: r.footprint,
        foundationCount: r.tiles,
        decks: r.decks,
        notes: r.notes,
        scope:
          mode === 'transfers'
            ? 'Machine envelopes and vertical handoffs only. Local port routing is still required.'
            : 'Measured belt centerlines and lifts. Verify snaps and clearance in game.',
        axes: 'X east, Y up, Z south in meters. Machine facing clockwise from east.',
        liftCount: r.lifts.length,
        verticalPipes: r.runs.filter((l) => l.pipe).length,
        ...(a.deck
          ? {
              placements: r.machines.filter((m) => m.floor === a.deck),
              fittings: r.fittings.filter((f) => f.floor === a.deck),
              lifts: r.lifts.filter((l) => onFloor(a.deck!, l.fromFloor, l.toFloor)),
              runs: r.runs.filter((f) => onFloor(a.deck!, f.floor, f.toFloor)),
            }
          : {}),
      }
    } catch (e) {
      if (a.deck || selection) throw e
      drawing = { unavailable: (e as Error).message }
    }
  } else if (a.deck || selection) throw new Error('Choose growth up to inspect a deck or connection.')
  if (a.block && a.block > g.active.blocks.length) throw new Error('Block number is outside this guide.')
  return {
    source,
    drawing,
    padTiles: config.growth === 'up' ? config.pad : undefined,
    suggestedChange: g.active.remedy?.pad
      ? { padTiles: g.active.remedy.pad }
      : g.active.remedy
        ? { maxFloors: g.active.remedy.floorLimit }
        : undefined,
    style: config.style,
    smoke: config.smoke,
    sourceItem: nameOf(source === 'split' ? config.resource : p.product),
    capacityPerMinute: g.capacity,
    allocated: num(g.allocated),
    requiredPerMinute: num(g.request),
    shortBy: num(g.shortage),
    limitingMaterial: g.limiting && nameOf(g.limiting),
    expansionFromExisting: config.goals.map((b) => ({
      item: nameOf(b.item),
      target: b.rate,
      possibleAtOriginalSplit: num(b.rate * g.fraction),
    })),
    branches: g.branches.map((b) => ({
      item: nameOf(b.item),
      originalAllocation: num(b.raw),
      originalOutput: num(b.original),
      consumedByExpansion: num(b.consumed),
      reserved: num(b.keep),
      revisedAllocation: num(b.needed),
      revisedOutput: num(b.make),
    })),
    finalOutputs: named(g.targets),
    micro: result(g.micro),
    mega: result(g.mega),
    blocks: g.active.blocks
      .filter((b) => !a.block || ids.get(b.id) === a.block)
      .map((b) => ({
        number: ids.get(b.id),
        name: b.name,
        openRoof: b.roof,
        region: b.region,
        site: b.site,
        floor: b.floor,
        deckMeters: g.active.floorHeights[b.floor - 1],
        copies: b.repeat,
        machinesPerCopy: b.count,
        tilesPerCopy: b.tiles,
        inputsPerCopy: named(b.inputs),
        outputsPerCopy: named(b.outputs),
        ...(a.block
          ? {
              materialsPerCopy: named(b.materials),
              instructions: b.steps.map((t) => ({
                machine: t.machine ? nameOf(t.machine) : 'Import',
                count: t.count,
                clockPercent: num(t.clock),
                recipe: t.recipe?.name,
                inputs: named(t.inputs),
                outputs: named(t.outputs),
              })),
            }
          : {}),
      })),
    transfers: g.active.flows
      .filter((l) => !a.block || ids.get(l.from) === a.block || ids.get(l.to) === a.block)
      .map((l) => ({
        from: ids.get(l.from),
        to: ids.get(l.to),
        item: nameOf(l.item),
        rate: num(l.rate),
        unit: unit(l.item),
        method: transferLabel(l),
      })),
    notes: g.notes,
    assumptions:
      'Net outputs, per-copy machine instructions and total transfers. ' +
      (g.active.fit?.connected
        ? 'The pad includes marked shaft gaps and local belt routes. Block areas are separate estimates. '
        : g.active.fit
          ? 'Pad totals include shafts and landing space. Block areas are separate estimates. Connect same-floor ports manually. '
          : 'Areas estimate clearances with aisles before routing. ') +
      'Split uses standard recipes. The truck distance is a preference.',
    planLink: link,
    singleTargetLink: g.single && planLink(g.single),
  }
}
