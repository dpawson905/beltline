import { fmt, nameOf, unit, type Amounts } from './catalog'
import type { Step } from './plan'
import { transferLabel, type Block, type Guide } from './guide'
import { csv, type Row } from './csv'

export function tasks(block: Block, g: Guide) {
  const token = g.config.style + '-' + block.id
  const outgoing = g.active.flows.filter((f) => f.from === block.id)
  const actions: { id: string; step?: Step }[] = block.steps.map((step, i) => ({
    id: token + '-step-' + i,
    step,
  }))
  if (outgoing.length) actions.push({ id: token + '-connect' })
  return actions
}
export function completed(g: Guide) {
  const done = new Set(g.config.done)
  return new Set(
    g.active.blocks.filter((b) => tasks(b, g).every((t) => done.has(t.id))).map((b) => b.id),
  )
}

export function guideSteps(g: Guide) {
  const done = new Set(g.config.done)
  return g.active.blocks.flatMap((b, i) =>
    tasks(b, g).map((action, j) => ({
      block: b,
      blockNumber: i + 1,
      task: j + 1,
      complete: done.has(action.id),
      ...action,
    })),
  )
}
export function guideCSV(g: Guide) {
  const ids = new Map(g.active.blocks.map((b, i) => [b.id, i + 1]))
  const rows: Row[] = [
    ['Build style', g.config.style, 'Growth', g.config.growth, 'Open roof', g.config.smoke],
    [
      'Machines',
      g.active.count,
      'Average MW',
      g.active.power,
      'Floors',
      g.active.floors,
      'Sites',
      g.active.sites,
    ],
  ]
  const amount = (label: string, v: Amounts) =>
    rows.push(
      [],
      [label, 'Rate', 'Units'],
      ...Object.entries(v).map(([id, q]) => [nameOf(id), Number(q.toFixed(6)), unit(id)]),
    )
  amount('Supply', g.active.required)
  amount('Final products', g.active.outputs)
  rows.push(
    [],
    [
      'Block',
      'Name',
      'Site',
      'Floor',
      'Open roof',
      'Copies',
      'Task',
      'Machine',
      'Count per copy',
      'Recipe',
      'Clock %',
      'Complete',
    ],
  )
  for (const { block: b, blockNumber: n, task, complete, step } of guideSteps(g)) {
    rows.push([
      n,
      b.name,
      b.site,
      b.region === 'source' ? 'On site' : b.floor,
      b.roof ? 'Yes' : 'No',
      b.repeat,
      task,
      step ? (step.machine ? nameOf(step.machine) : 'External supply') : 'Connect outputs',
      step?.count,
      step?.recipe?.name ?? (step ? nameOf(step.item) : undefined),
      step?.count ? Number(step.clock.toFixed(6)) : undefined,
      complete ? 'Yes' : 'No',
    ])
  }
  rows.push([], ['From block', 'To block', 'Item', 'Total rate', 'Unit', 'Link'])
  for (const l of g.active.flows)
    rows.push([
      ids.get(l.from),
      ids.get(l.to),
      nameOf(l.item),
      Number(l.rate.toFixed(6)),
      unit(l.item),
      transferLabel(l),
    ])
  rows.push(
    [],
    ['Machine materials', 'Quantity'],
    ...Object.entries(g.active.materials).map(([k, v]) => [nameOf(k), v]),
    [],
    ['Guide notes'],
    ...[...g.notes, ...g.active.issues].map((t) => [t]),
  )
  if (g.shortage) rows.push(['Short by ' + fmt(g.shortage) + ' per minute'])
  return csv(rows)
}
