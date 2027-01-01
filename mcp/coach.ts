import { z } from 'zod'
import { nameOf } from '../src/core/catalog'
import { guide, transferLabel } from '../src/core/guide'
import { START_GUIDE } from '../src/core/guideConfig'
import { guideDrawing } from '../src/core/guideRoute'
import { guideSteps } from '../src/core/progress'
import { sheetPosition } from '../src/core/sheet'
import { stepDrawing, portLabels } from '../src/core/instructions'
import { buildProject, named, num, parameters } from './parameters'

export const stepInputs = {
  planLink: parameters.planLink,
  planFile: parameters.planFile,
  step: z
    .number()
    .int()
    .min(1)
    .max(100000)
    .optional()
    .describe('Overall guide task number. Defaults to first uncompleted task.'),
}
export async function buildStep(a: z.infer<z.ZodObject<typeof stepInputs>>) {
  if (!a.planLink && !a.planFile)
    throw new Error('Send a plan link or choose a .beltline.json plan from list_files.')
  const p = await buildProject(a)
  const g = guide(
    p,
    p.guide ?? {
      ...START_GUIDE,
      source: 'plan',
      growth: p.route?.stack ? 'up' : 'out',
      smoke: p.route?.smoke ?? 'vents',
    },
  )
  const steps = guideSteps(g)
  const index = a.step ? a.step - 1 : steps.findIndex((t) => !t.complete)
  const progress = { totalSteps: steps.length, completedSteps: steps.filter((t) => t.complete).length }
  if (index === -1) return { ...progress, finished: true }
  const current = steps[index]
  if (!current) throw new Error('Choose a step in this guide, from 1 to ' + steps.length + '.')
  const { step: t, block: b, task, blockNumber } = current
  const outgoing = g.active.flows.filter((f) => f.from === b.id)
  const blocks = g.active.blocks
  const overview = {
    ...progress,
    step: index + 1,
    taskInBlock: task,
    checked: current.complete,
    blockNumber,
    blockName: b.name,
    site: b.site,
    floor: b.region === 'source' ? 'On site' : b.floor,
    openRoof: b.roof,
    deckHeight: g.active.floorHeights[b.floor - 1],
    copies: b.repeat,
    units: 'Per copy and per minute, fluids in m³. Combined flows for connection tasks.',
    shortagePerMinute: num(g.shortage),
    warnings: g.active.issues.slice(0, 2),
  }
  let map
  if (g.config.growth === 'up') {
    try {
      const { route } = guideDrawing(p, g)
      const view = stepDrawing(route, g, b, t)
      if (view)
        map = {
          origin: 'A1 center on F1. Facing clockwise from east.',
          floor: b.floor,
          placements: view.parts.slice(0, 32).map((x) => ({
            key: x.key,
            label: x.label,
            position: sheetPosition(view.sheet, x),
            height: num(x.y),
            instruction: x.instruction,
            connections: portLabels(view.sheet, x).map((l) => l.label + ' ' + nameOf(l.item)),
            yaw: x.kind === 'machine' ? x.degrees : undefined,
          })),
          truncated: view.parts.length > 32,
        }
    } catch {
      /* A large plan still has step instructions without a full deck. */
    }
  }
  return t
    ? {
        ...overview,
        task: t.machine ? 'Place machines' : 'Bring in material',
        map,
        machine: t.machine && nameOf(t.machine),
        count: t.count,
        clockPercent: t.count ? num(t.clock) : undefined,
        recipe: t.recipe?.name ?? nameOf(t.item),
        inputs: named(t.inputs),
        outputs: named(t.outputs),
        shards: t.shards,
        somersloops: t.slots,
      }
    : {
        ...overview,
        task: 'Connect the outputs',
        map,
        links: outgoing.map((l) => ({
          item: nameOf(l.item),
          totalRate: num(l.rate),
          method: transferLabel(l),
          destination: blocks.find((v) => v.id === l.to)?.name,
        })),
      }
}
