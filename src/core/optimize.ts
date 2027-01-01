import { defaultRecipe, machines, recipeOptions, type Recipe } from './catalog'
import { plan, safePlan, type Plan } from './plan'
import type { Project } from './project'

export const objectives = ['machines', 'power', 'space', 'resource'] as const
export type Objective = (typeof objectives)[number]
export type Search = {
  objective: Objective
  resource?: string
  alternates: 'all' | 'none' | string[]
  clocks?: number[]
  trials?: number
}
export type Candidate = { project: Project; plan: Plan; area: number; value: number }
export const area = (p: Plan) =>
  Object.entries(p.counts).reduce((sum, [id, n]) => {
    const [a, b] = machines[id].size
    return sum + a * b * n
  }, 0)
export function candidate(project: Project, p: Plan, search: Search): Candidate {
  const squareMeters = area(p)
  const value =
    search.objective === 'power'
      ? p.power
      : search.objective === 'space'
        ? squareMeters
        : search.objective === 'resource'
          ? (p.required[search.resource!] ?? 0)
          : p.count
  return { project, plan: p, area: squareMeters, value }
}
// Hard constraints outrank the requested objective. An infeasible candidate can
// only win if no feasible one was evaluated, and still reports its violations.
function compare(a: Candidate, b: Candidate) {
  return (
    Number(!!a.plan.issues.length) - Number(!!b.plan.issues.length) ||
    b.plan.possible - a.plan.possible ||
    a.plan.issues.length - b.plan.issues.length ||
    a.value - b.value ||
    a.plan.count - b.plan.count ||
    a.plan.power - b.plan.power ||
    a.area - b.area
  )
}
export function optimize(project: Project, search: Search) {
  const original = plan(project)
  if (search.objective === 'resource' && (!search.resource || !original.required[search.resource]))
    throw new Error('Choose an input used by the baseline plan to minimize.')
  const first = candidate(project, original, search)
  const results = [first]
  const clocks = Array.from(new Set([project.clock, ...(search.clocks ?? [])]))
  const allowed = (r: Recipe) =>
    search.alternates === 'all'
      ? r.name.startsWith('Alternate: ')
      : Array.isArray(search.alternates) && search.alternates.includes(r.id)
  const signature = (p: Project) =>
    p.clock +
    '|' +
    Object.entries(p.overrides)
      .sort()
      .map(([k, v]) => k + ':' + v)
      .join(';')
  const seen = new Set([signature(project)])
  const budget = Math.max(1, Math.min(search.trials ?? 180, 800))
  let rejected = 0,
    limited = false,
    pruned = false
  const test = (overrides: Project['overrides'], clock: number) => {
    if (seen.size >= budget) {
      limited = true
      return
    }
    const testProject = { ...project, overrides, clock, checked: [] }
    const key = signature(testProject)
    if (seen.has(key)) return
    seen.add(key)
    const p = safePlan(testProject).plan
    // Do not "improve" a plan by quietly sourcing a new end product elsewhere.
    if (!p || p.imports.some((id) => !original.imports.includes(id))) {
      rejected++
      return
    }
    for (const id of Object.keys(overrides))
      if (!project.overrides[id] && !p.steps.some((s) => s.item === id)) {
        delete testProject.overrides[id]
      }
    results.push(candidate(testProject, p, search))
  }
  for (const clock of clocks) test({ ...project.overrides }, clock)
  let frontier = results.slice()
  // Beam search evaluates one changed item per step, then explores interactions.
  // A fixed ordering and evaluation limit keep the same plan reproducible.
  for (let round = 0; round < 6 && frontier.length && search.alternates !== 'none'; round++) {
    const cursor = results.length
    outer: for (const current of frontier) {
      for (const step of current.plan.steps.slice().reverse()) {
        if (project.overrides[step.item] || !step.recipe) continue
        for (const r of recipeOptions.get(step.item) ?? []) {
          if (r.id === step.recipe.id || (!allowed(r) && r !== defaultRecipe(step.item))) continue
          const overrides = { ...current.project.overrides }
          if (r === defaultRecipe(step.item)) delete overrides[step.item]
          else overrides[step.item] = r.id
          test(overrides, current.project.clock)
          if (limited) break outer
        }
      }
    }
    if (limited) break
    const next = results.slice(cursor).sort(compare)
    if (next.length > 12 || (round === 5 && next.length)) pruned = true
    frontier = next.slice(0, 12)
    if (seen.size >= budget) {
      limited = true
      break
    }
  }
  const sorted = results.sort(compare)
  const unique = new Set<string>()
  const choices = sorted.filter((r) => {
    const k = signature(r.project)
    if (unique.has(k)) return false
    unique.add(k)
    return true
  })
  return {
    baseline: first,
    best: choices[0],
    choices: choices.slice(0, 4),
    evaluated: seen.size,
    rejected,
    limited: limited || pruned,
  }
}
