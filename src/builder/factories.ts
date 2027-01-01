import { useState } from 'react'
import { readSite, type Site } from './join.ts'
import { useSaving } from './saving.ts'

const KEY = 'beltline.factories.v1',
  LIMIT = 20
export type Saved = { id: string; site: Site; edited: number }
function read(): Saved[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { factories?: Saved[] } | null
    return (Array.isArray(raw?.factories) ? raw.factories : [])
      .filter((f) => typeof f?.id === 'string')
      .slice(0, LIMIT)
      .map((f) => ({ id: f.id, site: readSite(f.site), edited: Number(f.edited) || 0 }))
  } catch {
    return []
  }
}
const pack = (factories: Saved[]) => ({ factories })

export function useFactories() {
  const [list, setList] = useState(read)
  const [current, open] = useState<string>()
  const [past, setPast] = useState<Site[]>([]),
    [future, setFuture] = useState<Site[]>([])
  const [problem, setProblem] = useState('')
  useSaving(KEY, list, pack, setProblem)
  const site = list.find((f) => f.id === current)?.site
  const put = (next: Site) =>
    setList((all) => all.map((f) => (f.id === current ? { ...f, site: next, edited: Date.now() } : f)))
  const select = (id?: string) => {
    open(id)
    setPast([])
    setFuture([])
  }
  return {
    list,
    site,
    id: current,
    problem,
    select,
    full: list.length >= LIMIT,
    edit(next: Site) {
      if (!site) return
      setPast((p) => [...p.slice(-99), site])
      setFuture([])
      put(next)
    },
    undo() {
      const last = past.at(-1)
      if (!last || !site) return
      setPast(past.slice(0, -1))
      setFuture([...future, site])
      put(last)
    },
    redo() {
      const next = future.at(-1)
      if (!next || !site) return
      setFuture(future.slice(0, -1))
      setPast([...past, site])
      put(next)
    },
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    create() {
      const id = crypto.randomUUID()
      setList((all) =>
        [{ id, site: { name: 'My factory', blocks: [], links: [] }, edited: Date.now() }, ...all].slice(
          0,
          LIMIT,
        ),
      )
      select(id)
    },
    remove(id: string) {
      setList((all) => all.filter((f) => f.id !== id))
      if (id === current) select(undefined)
    },
    usedIn: (design: string) =>
      list.find((f) => f.site.blocks.some((k) => k.design === design))?.site.name,
  }
}
export type Factories = ReturnType<typeof useFactories>
