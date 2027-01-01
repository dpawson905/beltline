import type { Plan } from './plan'
import type { Project } from './project'
import { ironRoute, ROUTING, supportsIronRoute, type Arrangement, type Route } from './routing'
import { guide } from './guide'
import { guideDrawing } from './guideRoute'
import { START_GUIDE, type GuideSettings } from './guideConfig'

function savedStack(p: Project) {
  return [p.guide, p.otherGuide].find((g) => g?.source === 'plan' && g.growth === 'up')
}

// The three-deck preset assumes an unrestricted pad. A ceiling of two
// floors or the central-factory grouping needs the guide's actual stack.
export function standardRouting(p: Project, solution: Plan) {
  const config = savedStack(p)
  return (
    supportsIronRoute(solution) &&
    (!config || (!config.pad && config.floorLimit >= 3 && config.style === 'micro'))
  )
}

export function stackedSettings(p: Project): Arrangement {
  const previous = p.route ?? p.lastRoute
  return {
    ...(previous ?? ROUTING),
    stack: true,
    smoke: previous?.smoke ?? p.guide?.smoke ?? ROUTING.smoke,
  }
}

// Keep the user's floor preferences across topology changes. A different
// machine count can use a parameterized row network or fitted decks.
export function currentStack(p: Project, settings: Arrangement): GuideSettings {
  const config = savedStack(p)
  return {
    ...START_GUIDE,
    source: 'plan',
    style: config?.style ?? 'micro',
    growth: 'up',
    maxMachines: config?.maxMachines ?? START_GUIDE.maxMachines,
    tier: config?.tier ?? START_GUIDE.tier,
    smoke: settings.smoke,
    floorHeight: settings.height,
    distribution: settings.distribution,
    bridge: settings.bridge,
    pad: config?.pad,
    localBelts: config?.localBelts,
    floorLimit: config?.floorLimit ?? 4,
    gap: config?.gap ?? START_GUIDE.gap,
  }
}
export function padSettings(p: Project, settings: Arrangement, moreFloors?: number): GuideSettings {
  const prior = currentStack(p, settings)
  return {
    ...prior,
    pad: moreFloors && prior.pad ? prior.pad : { width: 4, depth: 4 },
    localBelts: true,
    style: moreFloors ? prior.style : 'micro',
    gap: Math.min(1, prior.gap),
    floorLimit: moreFloors ?? Math.max(prior.floorLimit, 5),
  }
}
export type PlannerDrawing = {
  route?: Route
  rows?: boolean
  recommendedFloors?: number
  general?: GuideSettings
  error?: string
}
export function plannerRoute(p: Project, solution: Plan, s = p.route): PlannerDrawing {
  if (!s) return {}
  if (standardRouting(p, solution) || (!s.stack && supportsIronRoute(solution)))
    return { route: ironRoute(solution, s) }
  if (!s.stack) return {}
  const general = currentStack(p, s)
  const count = solution.steps.reduce((n, v) => n + (v.recipe ? v.count : 0), 0)
  if (!count)
    return {
      general,
      error: 'This plan has no indoor machines. Extractors stay outdoors at their resources.',
    }
  if (count > 250)
    return {
      general,
      error:
        'This line exceeds 250 machines. Use a smaller block in Factory guide to preview its floors.',
    }
  try {
    const summary = guide(p, general)
    const { route, mode } = guideDrawing(p, summary)
    // A planner selection opens an item inspector. Guide block identifiers
    // only have meaning inside Factory guide.
    return {
      rows: mode === 'rows',
      recommendedFloors: summary.active.remedy?.floorLimit,
      general: mode === 'transfers' ? general : undefined,
      route: {
        ...route,
        machines: route.machines.map((m) => ({ ...m, blockId: undefined })),
        settings: { ...s, ...route.settings },
      },
    }
  } catch (err) {
    return { general, error: err instanceof Error ? err.message : 'Unable to draw this stack.' }
  }
}
