import { useEffect, useMemo, useState } from 'react'
import { candidate, optimize, type Search } from '../core/optimize'
import { plan } from '../core/plan'
import type { Project } from '../core/project'
import { isDesktop } from '../core/desktop'
import type { World } from '../world/data'
import type { Flows, Forecast, Removal } from '../world/flows'
import { improve, type Line, type Offer, type Report } from '../world/improve'
import { call, inRust } from './rust'

// Rust refers to lines and machines by number and id. Put the real ones back.
type Sent<T, K extends keyof T, V> = Omit<T, K> & { [k in K]: V }
type SentOffer = Omit<Offer, 'line' | 'also'> & {
  line: number
  also: { item: string; rate: number; line: number }[]
}
export type SentReport = Omit<Report, 'lines' | 'advice'> & {
  lines: Sent<Line, 'makers', string[]>[]
  advice: (Omit<Report['advice'][number], 'offers'> & { offers?: SentOffer[] })[]
}
export function readReport(world: World, sent: SentReport): Report {
  const places = new Map(world.places.map((p) => [p.id, p]))
  const lines = sent.lines.map((l) => ({ ...l, makers: l.makers.map((id) => places.get(id)!) }))
  const offer = (o: SentOffer): Offer => ({
    ...o,
    line: lines[o.line],
    also: o.also.map((v) => ({ ...v, line: lines[v.line] })),
  })
  return {
    ...sent,
    lines,
    advice: sent.advice.map(({ offers, ...a }) =>
      offers ? { ...a, offers: offers.map(offer) } : a,
    ) as Report['advice'],
  }
}

// Asks Rust when it has the world, and otherwise works it out here.
function useAnswer<T>(
  id: number | undefined,
  ask: (id: number) => Promise<T>,
  here: () => T | undefined,
  inputs: unknown[],
) {
  const [answer, set] = useState<{ value: T; for: unknown[] }>()
  const [failed, fail] = useState<unknown[]>()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const key = useMemo(() => inputs, inputs)
  const local = id === undefined || failed === key
  useEffect(() => {
    if (local) return
    let current = true
    ask(id).then(
      (value) => current && set({ value, for: key }),
      () => current && fail(key),
    )
    return () => {
      current = false
    }
  }, [key, local])
  const own = useMemo(() => (local ? here() : undefined), [key, local])
  return { value: local ? own : answer?.value, ready: local || answer?.for === key }
}
export function useReport(source: World | undefined, world: World | undefined) {
  return useAnswer<Report>(
    inRust(source),
    async (id) => readReport(source!, await call<SentReport>('improve_world', { id })),
    () => world && improve(world),
    [source, world],
  ).value
}
const NONE: Forecast[] = []
export function useForecasts(world: World, flows: () => Flows | undefined, wanted: boolean) {
  const { value, ready } = useAnswer<Forecast[]>(
    wanted ? inRust(world) : undefined,
    (id) => call('forecast', { id }),
    () => (wanted ? flows()?.forecasts() : NONE),
    [world, wanted],
  )
  return (ready && value) || NONE
}
export function useRemoval(world: World, flows: () => Flows | undefined, removed?: string[]) {
  const { value } = useAnswer<Removal>(
    removed ? inRust(world) : undefined,
    (id) => call('without', { id, gone: removed }),
    () => (removed ? flows()?.remove(new Set(removed)) : undefined),
    [world, removed],
  )
  // The last answer stays until the next one is there.
  return removed && value
}

type Found = {
  choices: { overrides: Record<string, string>; clock: number }[]
  evaluated: number
  rejected: number
  limited: boolean
}
type Optimized = ReturnType<typeof optimize>
// Rust returns only the choices. Work out the full plan for the few that are shown.
export function readChoices(project: Project, search: Search, found: Found): Optimized {
  const baseline = candidate(project, plan(project), search)
  const sign = (p: Pick<Project, 'clock' | 'overrides'>) =>
    JSON.stringify([p.clock, Object.entries(p.overrides).sort()])
  const choices = found.choices.map((c) => {
    if (sign(c) === sign(project)) return baseline
    const next = { ...project, ...c, checked: [] }
    return candidate(next, plan(next), search)
  })
  return { ...found, baseline, best: choices[0], choices }
}
export function useOptimize(project: Project, search: Search) {
  const { value, ready } = useAnswer<Optimized>(
    isDesktop ? 0 : undefined,
    async () => readChoices(project, search, await call<Found>('optimize_plan', { project, search })),
    () => optimize(project, search),
    [project, search],
  )
  const first = useMemo(() => {
    const baseline = candidate(project, plan(project), search)
    return { baseline, best: baseline, choices: [baseline], evaluated: 0, rejected: 0, limited: false }
  }, [project, search])
  return { result: value ?? first, ready }
}
