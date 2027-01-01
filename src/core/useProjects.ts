import { useEffect, useMemo, useState } from 'react'
import { INITIAL, readProject, storageKey, type Project } from './project'
import { plan, safePlan } from './plan'

type Library = { projects: Project[]; index: number }
function readLibrary(): Library {
  try {
    const value = localStorage.getItem(storageKey)
    if (value) {
      const data = JSON.parse(value)
      if (!Array.isArray(data.projects) || !data.projects.length) throw new Error('No saved plans')
      const projects = (data.projects.map(readProject) as Project[]).map((p) =>
        // The starter plan used to look like one the player had made.
        p.name === 'Iron Works' &&
        p.product === INITIAL.product &&
        p.rate === INITIAL.rate &&
        !p.checked.length &&
        !p.notes &&
        !p.guide &&
        !p.route
          ? { ...p, name: INITIAL.name }
          : p,
      )
      return { projects, index: Number.isInteger(data.index) && projects[data.index] ? data.index : 0 }
    }
  } catch {
    /* Browser may block site storage. The app can still export files. */
  }
  return { projects: [INITIAL], index: 0 }
}
type History = { past: Library[]; present: Library; future: Library[] }
export type Edit = (patch: Partial<Project>) => void
export function useProjects() {
  const [history, set] = useState<History>(() => ({ past: [], present: readLibrary(), future: [] }))
  const [notice, setNotice] = useState('')
  const { past, present, future } = history
  const { projects, index } = present
  const p = projects[index]
  const settings = useMemo(
    () => ({
      product: p.product,
      rate: p.rate,
      miner: p.miner,
      purity: p.purity,
      clock: p.clock,
      belt: p.belt,
      pipe: p.pipe,
      power: p.power,
      limits: p.limits,
      overrides: p.overrides,
      amplified: p.amplified,
      lanes: p.lanes,
    }),
    [
      p.product,
      p.rate,
      p.miner,
      p.purity,
      p.clock,
      p.belt,
      p.pipe,
      p.power,
      p.limits,
      p.overrides,
      p.amplified,
      p.lanes,
    ],
  )
  const result = useMemo(() => safePlan(settings), [settings])
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(present))
    } catch {
      setNotice('Local storage is unavailable. Export your work before closing this tab.')
    }
  }, [present])
  function change(next: Library) {
    set((prev) => ({ past: [...prev.past.slice(-59), prev.present], present: next, future: [] }))
  }
  function undo() {
    set((prev) =>
      prev.past.length
        ? {
            past: prev.past.slice(0, -1),
            present: prev.past.at(-1)!,
            future: [prev.present, ...prev.future],
          }
        : prev,
    )
  }
  function redo() {
    set((prev) =>
      prev.future.length
        ? {
            past: [...prev.past, prev.present],
            present: prev.future[0],
            future: prev.future.slice(1),
          }
        : prev,
    )
  }
  function edit(patch: Partial<Project>) {
    const next = { ...p, ...patch }
    if (Object.hasOwn(patch, 'route') && !patch.route && p.route) next.lastRoute = p.route
    if (next.route && next.route.smoke !== p.route?.smoke) {
      if (next.guide && next.guide.smoke !== next.route.smoke)
        next.guide = { ...next.guide, smoke: next.route.smoke, done: [] }
      if (next.otherGuide && next.otherGuide.smoke !== next.route.smoke)
        next.otherGuide = { ...next.otherGuide, smoke: next.route.smoke, done: [] }
    }
    if (patch.route?.stack) {
      const { height, distribution, bridge } = patch.route
      for (const key of ['guide', 'otherGuide'] as const) {
        const g = next[key]
        if (g?.source === 'plan' && g.growth === 'up')
          next[key] = { ...g, distribution, bridge, floorHeight: height }
      }
    }
    if (next.lastRoute && patch.guide && patch.guide.smoke !== p.guide?.smoke)
      next.lastRoute = { ...next.lastRoute, smoke: patch.guide.smoke }
    if (next.route && patch.guide && patch.guide.smoke !== p.guide?.smoke)
      next.route = { ...next.route, smoke: patch.guide.smoke }
    const altersPlan = Object.keys(settings).some(
      (k) => next[k as keyof Project] !== p[k as keyof Project],
    )
    if (altersPlan) {
      const { error } = safePlan(next)
      if (error) {
        setNotice(error)
        return
      }
      next.checked = []
      if (next.otherGuide?.source === 'plan') next.otherGuide = { ...next.otherGuide, done: [] }
      if (next.guide?.source === 'plan') next.guide = { ...next.guide, done: [] }
    }
    if (
      !altersPlan &&
      next.route === p.route &&
      next.guide === p.guide &&
      next.otherGuide === p.otherGuide &&
      next.checked === p.checked &&
      p.name === next.name &&
      p.notes === next.notes
    )
      return
    change({ projects: projects.with(index, next), index })
  }
  function add(project: Project) {
    plan(project)
    change({ projects: [...projects, project], index: projects.length })
  }
  function remove(i: number) {
    const copy = projects.filter((_, j) => i !== j)
    change({
      projects: copy.length ? copy : [INITIAL],
      index: i === index ? 0 : index - Number(i < index),
    })
  }
  function switchTo(i: number) {
    if (i !== index) change({ projects, index: i })
  }
  return {
    projects,
    index,
    project: p,
    ...result,
    edit,
    add,
    remove,
    switchTo,
    undo,
    redo,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    notice,
    setNotice,
  }
}
export type Projects = ReturnType<typeof useProjects>
