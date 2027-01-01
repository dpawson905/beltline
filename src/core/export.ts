import { csv, type Row } from './csv.ts'
export { csv, type Row } from './csv.ts'
import { nameOf, unit } from './catalog.ts'
import { plannerRoute } from './plannerRoute.ts'
import { constructionSteps } from './routing.ts'
import type { Project } from './project'
import type { Plan } from './plan'

export function download(blob: Blob, filename: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename.replace(/[\\/:*?"<>|]/g, '-')
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}
export function saveText(text: string, name: string, mime = 'text/plain') {
  download(new Blob([text], { type: mime + ';charset=utf-8' }), name)
}
export function planCSV(p: Plan, project?: Project) {
  const route = project?.route ? plannerRoute(project, p).route : undefined
  const extra: Row[] = []
  if (route) {
    const { decks, links } = constructionSteps(route)
    extra.push(
      [],
      ['Open decks', 'Build', 'Quantity', 'Complete'],
      ...decks.map((v) => [v.title, v.text, v.quantity, project?.checked.includes(v.id) ? 'Yes' : 'No']),
      [],
      ['Belt connections'],
      ...route.notes.map((n) => [n]),
      ...links.map((v) => [v.title, v.text, v.quantity, project?.checked.includes(v.id) ? 'Yes' : 'No']),
    )
  }
  const num = (n: number) => Number(n.toFixed(5))
  return csv([
    [
      'Item',
      'Recipe',
      'Machine',
      'Count',
      'Output/min',
      'Unit',
      'Clock (%)',
      'Average MW',
      'Power shards',
      'Somersloops',
      'Floor',
    ],
    ...p.steps.map((s) => [
      nameOf(s.item),
      s.recipe?.name ?? (s.machine ? 'Extraction' : 'External input'),
      s.machine ? nameOf(s.machine) : '—',
      s.count,
      num(s.rate),
      unit(s.item),
      num(s.clock),
      num(s.power),
      s.shards,
      s.slots,
      route?.machines.find((m) => m.item === s.item)?.floor,
    ]),
    ...extra,
    [],
    ['Machine construction materials', 'Quantity'],
    ...Object.entries(p.costs).map(([k, n]) => [nameOf(k), n]),
    [],
    ['Excess outputs', 'Rate/min'],
    ...Object.entries(p.surplus).map(([k, n]) => [nameOf(k), num(n)]),
    [],
    ['Capacity checks'],
    ...p.issues.map((i) => [i.message]),
  ])
}
