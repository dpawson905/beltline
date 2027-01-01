import type { Proposal } from './share'
import { guide } from './guide'
import { guideDrawing } from './guideRoute'
import { plan } from './plan'
import { plannerRoute } from './plannerRoute'
import { sheetClocks } from './sheet'
import { onFloor } from './routing'
import { junctions } from './connections'

// Use the same measured layout the sender saw, including split guides,
// footprint limits and remaining supply constraints.
export function stackPreview({ project, view, design }: Proposal) {
  if (design) return
  try {
    const g = view === 'guide' ? guide(project) : undefined
    if (g && g.config.growth !== 'up') return
    const solution = plan(project)
    const drawing = g ? guideDrawing(project, g) : plannerRoute(project, solution)
    const route = drawing.route
    if (!route) return
    const partial = 'mode' in drawing ? drawing.mode === 'transfers' : !!drawing.general
    const issue = g ? g.active.issues[0] : solution.issues[0]?.message
    const notice = [
      partial && 'Connect local belts in game.',
      route.minTier > project.belt && 'Main belt needs Mk.' + route.minTier + '.',
      issue,
    ]
      .filter(Boolean)
      .join(' ')
    return {
      route,
      network: junctions(route),
      clocks: sheetClocks(route, g ?? solution),
      notice,
      target: undefined,
      floor: 0,
    }
  } catch {
    return
  }
}

// Never substitute another part on the visible floor for a missing target.
export function connectionPreview(proposal: Proposal) {
  const { focus } = proposal
  if (!focus) return
  const drawing = stackPreview(proposal)
  if (!drawing) return
  const target = drawing.network.find((j) => j.key === focus.key)
  if (!target) return
  const floor = focus.floor ?? target.from
  if (!drawing.route.decks.some((d) => d.floor === floor) || !onFloor(floor, target.from, target.to))
    return
  return { ...drawing, target, floor }
}
