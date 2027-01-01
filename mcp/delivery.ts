import { z } from 'zod'
import {
  belts,
  DEFAULT_ITEM,
  items,
  nameOf,
  defaultRecipe,
  pipes,
  primary,
  type Amounts,
} from '../src/core/catalog'
import { deliveryNetwork, receivingMachine, supportedRate, type Feed } from '../src/core/delivery'
import { guide } from '../src/core/guide'
import { plan } from '../src/core/plan'
import { designBlueprint } from '../src/core/blueprint'
import { examplePlan } from '../src/core/examples'
import { decodeProposal } from '../src/core/share'
import {
  buildProject,
  filename,
  name,
  named,
  num,
  planLink,
  rate,
  resolveItem,
  resolveRecipe,
  towerLink,
} from './parameters'

export const deliveryInputs = {
  sourceLink: z
    .string()
    .max(65000)
    .optional()
    .describe('Optional sending site #plan= link. Uses the guide outputs for a guide link.'),
  sourceFile: filename.optional().describe('Optional sending site .beltline.json from list_files.'),
  fromGuide: z
    .boolean()
    .optional()
    .describe('Force the source to use the guide or the production plan.'),
  available: z
    .array(z.strictObject({ item: name, rate: z.number().min(0).max(1e9) }))
    .min(1)
    .max(200)
    .optional()
    .describe(
      'Unassigned source outputs per minute. Supply one source only. Default is a 20/20/20 iron starter.',
    ),
  recipe: name
    .optional()
    .describe('Primary recipe for one receiving machine. Default Reinforced Iron Plate.'),
  targetRate: rate.optional().describe('Requested output per minute up to one machine at 100%.'),
  useAvailable: z
    .boolean()
    .default(true)
    .describe(
      'Lower the clock when supply is short. False reserves inputs toward the full requested target.',
    ),
  distanceMeters: z.number().min(0).max(50000).describe('One-way horizontal straight-line distance.'),
  riseMeters: z.number().min(-5000).max(5000).default(0),
  transport: z.enum(['auto', 'belt', 'truck']).default('auto'),
  truckFromMeters: z.number().min(1).max(50000).default(500),
  belt: z.number().int().min(1).max(belts.length).default(3),
  roundTripMinutes: z
    .number()
    .min(0.1)
    .max(10000)
    .default(5)
    .describe('Include both directions, loading, waiting and unloading.'),
}
type Input = z.infer<z.ZodObject<typeof deliveryInputs>>
async function source(a: Input) {
  if ([a.available, a.sourceLink, a.sourceFile].filter(Boolean).length > 1)
    throw new Error('Use only one of available, sourceLink or sourceFile.')
  if (a.available) {
    const outputs: Amounts = {}
    for (const { item, rate } of a.available) {
      const id = resolveItem(item)
      if (Object.hasOwn(outputs, id))
        throw new Error('List each material just once, with its total unassigned rate.')
      outputs[id] = rate
    }
    return { outputs, label: 'Unassigned materials', issues: [] }
  }
  const starter = !a.sourceLink && !a.sourceFile
  const p = starter
    ? examplePlan('split')
    : await buildProject({ planFile: a.sourceFile, planLink: a.sourceLink })
  const useGuide =
    starter ||
    (a.fromGuide ?? (a.sourceLink ? decodeProposal(a.sourceLink).view === 'guide' : !!p.guide))
  if (useGuide) {
    if (!p.guide)
      throw new Error('This source has no guide. Use the production plan or send a guide link.')
    const g = guide(p).active
    return {
      outputs: g.outputs,
      issues: g.issues,
      label: p.name,
      preview: starter ? towerLink('starter') : planLink(p, undefined, 'guide'),
    }
  }
  const value = plan(p)
  return {
    outputs: { ...value.surplus, [p.product]: p.rate },
    label: p.name,
    issues: value.issues.map((i) => i.message),
    preview: planLink(p),
  }
}
export async function deliveryResult(a: Input) {
  const start = await source(a)
  const r = a.recipe ? resolveRecipe(a.recipe) : defaultRecipe(DEFAULT_ITEM)!
  const product = primary(r)
  if (items[product].resource || r.inputs[product])
    throw new Error('Choose a production recipe for a receiving machine.')
  const desired = receivingMachine(r, start.outputs, a.targetRate)
  if (a.targetRate && a.targetRate > desired.full + 1e-8)
    throw new Error(
      'One machine produces at most ' + num(desired.full) + '/min. Use guide_factory for a larger site.',
    )
  if (desired.clock < 1 - 1e-8)
    throw new Error('The receiving clock would be under 1%. Increase the target.')
  const fit = supportedRate(desired.supported, desired.full)
  const chosen =
    a.useAvailable && fit !== undefined && fit < desired.project.rate
      ? receivingMachine(r, start.outputs, fit)
      : desired
  const feed: Feed = {
    source: 'from',
    via: a.transport,
    threshold: a.truckFromMeters,
    roundTrip: a.roundTripMinutes,
    belt: a.belt,
    priority: 0,
  }
  const { routes, accounts } = deliveryNetwork([
    {
      id: 'from',
      title: start.label,
      center: { x: 0, y: 0, z: 0 },
      inputs: {},
      outputs: start.outputs,
      feeds: [],
    },
    {
      id: 'to',
      title: r.name,
      center: { x: a.distanceMeters, y: 0, z: a.riseMeters },
      inputs: chosen.inputs,
      outputs: chosen.outputs,
      feeds: [feed],
    },
  ])
  const to = accounts.get('to')!
  const design = { tier: 3, gap: 2 },
    project = { ...chosen.project, belt: a.belt }
  const machinePlan = plan(project)
  const layout = designBlueprint(machinePlan, design)
  const fits = machinePlan.count === 1 && layout.placed === 1 && !layout.excluded.length
  return {
    source: {
      name: start.label,
      availablePerMinute: named(start.outputs),
      preview: 'preview' in start ? start.preview : undefined,
      issues: start.issues,
    },
    requested: {
      outputPerMinute: num(desired.project.rate),
      needsPerMinute: named(desired.inputs),
      missingPerMinute: named(desired.missing),
    },
    supportedAtMostPerMinute: num(desired.supported),
    receiver: {
      machine: nameOf(r.machine),
      recipe: r.name,
      product: nameOf(product),
      clockPercent: num(chosen.clock),
      maximumAt100Percent: num(chosen.full),
      targetPerMinute: num(chosen.project.rate),
      suppliedOutputPerMinute: num(chosen.project.rate * to.coverage),
      needsPerMinute: named(chosen.inputs),
      missingPerMinute: named(to.short),
      recycleLocallyPerMinute: named(chosen.recycled),
      fitsSingleModule: fits,
      planLink: planLink(project, fits ? design : undefined),
      issues: machinePlan.issues.map((i) => i.message),
    },
    transfers: routes[0].lines.map((l) => ({
      item: nameOf(l.item),
      rate: num(l.rate),
      unit: items[l.item].fluid ? 'm³/min' : 'items/min',
      distanceMeters: l.distance,
      riseMeters: l.rise,
      via: l.via,
      ...(l.via === 'truck'
        ? { trucks: l.trucks, stacksPerTrip: l.stacks, roundTripMinutes: feed.roundTrip }
        : {}),
      ...(l.via === 'pipe'
        ? { pipes: l.lanes, pipeTier: 1, capacityPerMinute: pipes[0] * l.lanes }
        : {
            belts: l.lanes,
            beltTier: feed.belt,
            beltCapacityPerMinute: belts[feed.belt - 1] * l.lanes,
          }),
    })),
    remainingPerMinute: named(accounts.get('from')!.left),
    note:
      (fit === undefined
        ? 'Supply cannot sustain a 1% clock at a valid target. Keep the requested target until more supply is connected. '
        : '') +
      'Each route reserves its inputs up to the selected target. Output scales with the least supplied input. Prime any recycling loop. Solid products use separate vehicles. Fluid lines use pipes. Check roads, fuel, buffers, elevation and port limits in game.',
  }
}
