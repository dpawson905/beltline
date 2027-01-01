import { useCallback, useState } from 'react'
import { belts, designers, nameOf, primary, type Amounts } from '../core/catalog.ts'
import type { Plan } from '../core/plan.ts'
import type { Project } from '../core/project.ts'
import { reroute } from './route.ts'
import { useSaving } from './saving.ts'
import {
  builderRecipes,
  emptyBoard,
  INPUT,
  OUTPUT,
  readBoard,
  settle,
  type Board,
  type Part,
} from './workshop.ts'

const KEY = 'beltline.designs.v1',
  LIMIT = 60
export type Design = { id: string; board: Board; edited: number }
type Shelf = { designs: Design[]; stars: Record<string, number> }
function read(): Shelf {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Shelf | null
    const designs = (Array.isArray(raw?.designs) ? raw.designs : []).slice(0, LIMIT).flatMap((d) => {
      try {
        return typeof d.id === 'string'
          ? [{ id: d.id, board: reroute(readBoard(d.board)), edited: Number(d.edited) || 0 }]
          : []
      } catch {
        return []
      }
    })
    const stars = Object.fromEntries(
      Object.entries(raw?.stars ?? {}).filter(([, n]) => [1, 2, 3].includes(n)),
    )
    return { designs, stars }
  } catch {
    return { designs: [], stars: {} }
  }
}
// Belt paths are worked out again on load, so only the design is kept.
const strip = ({ id, board, edited }: Design) => ({
  id,
  edited,
  board: { ...board, belts: board.belts.map(({ id, from, to, tier }) => ({ id, from, to, tier })) },
})

const pack = (shelf: Shelf) => ({ designs: shelf.designs.map(strip), stars: shelf.stars })

export function useDesigns() {
  const [shelf, setShelf] = useState(read)
  const [current, open] = useState<string>()
  const [past, setPast] = useState<Board[]>([]),
    [future, setFuture] = useState<Board[]>([])
  const [problem, setProblem] = useState('')
  useSaving(KEY, shelf, pack, setProblem)
  const design = shelf.designs.find((d) => d.id === current)
  const put = useCallback(
    (board: Board) =>
      setShelf((s) => ({
        ...s,
        designs: s.designs.map((d) => (d.id === current ? { ...d, board, edited: Date.now() } : d)),
      })),
    [current],
  )
  const select = (id?: string) => {
    open(id)
    setPast([])
    setFuture([])
  }
  return {
    ...shelf,
    board: design?.board,
    id: current,
    problem,
    select,
    edit(board: Board) {
      if (!design) return
      setPast((p) => [...p.slice(-99), design.board])
      setFuture([])
      put(board)
    },
    undo() {
      const last = past.at(-1)
      if (!last || !design) return
      setPast(past.slice(0, -1))
      setFuture([...future, design.board])
      put(last)
    },
    redo() {
      const next = future.at(-1)
      if (!next || !design) return
      setFuture(future.slice(0, -1))
      setPast([...past, design.board])
      put(next)
    },
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    full: shelf.designs.length >= LIMIT,
    create(board: Board) {
      const id = crypto.randomUUID()
      setShelf((s) => ({
        ...s,
        designs: [{ id, board: reroute(board), edited: Date.now() }, ...s.designs].slice(0, LIMIT),
      }))
      select(id)
    },
    remove(id: string) {
      setShelf((s) => ({ ...s, designs: s.designs.filter((d) => d.id !== id) }))
      if (id === current) select(undefined)
    },
    award(lesson: string, n: number) {
      setShelf((s) => ((s.stars[lesson] ?? 0) >= n ? s : { ...s, stars: { ...s.stars, [lesson]: n } }))
    },
  }
}
export type Designs = ReturnType<typeof useDesigns>

// Turn a production plan into a puzzle: what arrives, what to place, the goal.
export function fromPlan(project: Project, plan: Plan, tier: number): Board {
  const known = new Set(builderRecipes.map((r) => r.id))
  const want: NonNullable<Board['want']> = [],
    net: Amounts = {}
  for (const s of plan.steps) {
    if (!s.recipe || !known.has(s.recipe.id) || s.count < 1) continue
    want.push({
      recipe: s.recipe.id,
      count: s.count,
      clock: Math.min(100, Math.max(1, Math.ceil(s.clock * 1e6) / 1e6)),
    })
    for (const [id, n] of Object.entries(s.inputs)) net[id] = (net[id] ?? 0) + n
    for (const [id, n] of Object.entries(s.outputs)) net[id] = (net[id] ?? 0) - n
  }
  const board: Board = { ...emptyBoard(project.name.slice(0, 40), tier), belt: project.belt, want }
  const speed = belts[project.belt - 1],
    half = designers[tier - 1] / 2
  const lanes = Object.entries(net).flatMap(([item, n]) => {
    const count = Math.ceil(n / speed - 1e-6)
    return n > 1e-6
      ? Array.from({ length: Math.min(6, count) }, () => ({
          item,
          rate: Math.round((n / count) * 1000) / 1000,
        }))
      : []
  })
  const parts = lanes.slice(0, 10).map((lane, i, all): Part => ({
    id: 'in' + (i + 1),
    type: INPUT,
    x: -half,
    z: Math.round(((i + 1) / (all.length + 1) - 0.5) * half * 1.8),
    turn: 0,
    floor: 1,
    ...lane,
  }))
  parts.push({ id: 'out', type: OUTPUT, x: half, z: 0, turn: 0, floor: 1 })
  board.parts = parts.map((p) => settle(board, p))
  const makes = want.some(
    (w) => primary(builderRecipes.find((r) => r.id === w.recipe)!) === project.product,
  )
  if (makes) board.goal = { item: project.product, rate: Math.floor(project.rate * 1000) / 1000 }
  return board
}
export const planSummary = (b: Board) =>
  (b.want ?? []).map((w) => {
    const placed = b.parts.filter((p) => p.recipe === w.recipe).length
    const recipe = builderRecipes.find((r) => r.id === w.recipe)!
    return {
      ...w,
      placed,
      machine: recipe.machine,
      item: primary(recipe),
      name: nameOf(primary(recipe)),
    }
  })
