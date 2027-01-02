import type { XY } from './land'

// The whole world in ten by ten squares of 100 foundations. The borders lie on the
// thick lines of the map's own grid.
export const SIDE = 800,
  COUNT = 10,
  WEST = -3444,
  NORTH = -3924
const LETTERS = 'ABCDEFGHIJ'
export const TINTS = ['orange', 'blue', 'green', 'red', 'purple', 'yellow'] as const
export type Tint = (typeof TINTS)[number]
export const HUES: Record<Tint, string> = {
  orange: '#ff8b2b',
  blue: '#39a0f0',
  green: '#38c482',
  red: '#e5574a',
  purple: '#a877f2',
  yellow: '#f3cf3c',
}
export type Note = { name: string; who: string; color: Tint; note: string }
export type Mark = Note & XY & { id: string }
export type Board = { squares: Record<string, Note>; marks: Mark[] }

export const EMPTY: Board = { squares: {}, marks: [] }
export const MOST_MARKS = 200
export const LONGEST = { name: 40, who: 24, note: 500 }

export function squareAt({ x, y }: XY) {
  const col = Math.floor((x - WEST) / SIDE),
    row = Math.floor((y - NORTH) / SIDE)
  return col >= 0 && row >= 0 && col < COUNT && row < COUNT ? LETTERS[col] + (row + 1) : undefined
}
/** The north-west corner of a square. */
export function cornerOf(id: string): XY | undefined {
  const col = LETTERS.indexOf(id[0]),
    row = Number(id.slice(1)) - 1
  if (!/^[A-J]([1-9]|10)$/.test(id)) return
  return { x: WEST + col * SIDE, y: NORTH + row * SIDE }
}
export const ALL = [...LETTERS].flatMap((c) => Array.from({ length: COUNT }, (_, i) => c + (i + 1)))

/** Someone keeps the color they had last. */
export function colorFor(board: Board, who: string): Tint | undefined {
  const same = (n: Note) => n.who.trim().toLowerCase() === who.trim().toLowerCase()
  if (!who.trim()) return
  return [...Object.values(board.squares), ...board.marks].findLast(same)?.color
}
export const peopleOf = (b: Board) =>
  [...new Set([...Object.values(b.squares), ...b.marks].map((n) => n.who.trim()).filter(Boolean))].sort(
    (a, c) => a.localeCompare(c),
  )

const text = (v: unknown, most: number) => (typeof v === 'string' ? v.slice(0, most) : '')
const noteFrom = (v: Partial<Note>): Note => ({
  name: text(v.name, LONGEST.name),
  who: text(v.who, LONGEST.who),
  note: text(v.note, LONGEST.note),
  color: TINTS.includes(v.color as Tint) ? (v.color as Tint) : 'orange',
})
/** Keeps what makes sense, whoever wrote it. */
export function readBoard(raw: unknown): Board {
  const v = (raw ?? {}) as { squares?: unknown; marks?: unknown }
  const board: Board = { squares: {}, marks: [] }
  if (v.squares && typeof v.squares === 'object')
    for (const [id, n] of Object.entries(v.squares))
      if (n && typeof n === 'object' && cornerOf(id)) board.squares[id] = noteFrom(n)
  const ids = new Set<string>()
  if (Array.isArray(v.marks))
    for (const m of v.marks.slice(0, MOST_MARKS)) {
      if (!m || ![m.x, m.y].every(Number.isFinite)) continue
      if (typeof m.id !== 'string' || !m.id || m.id.length > 60 || ids.has(m.id)) continue
      ids.add(m.id)
      board.marks.push({ ...noteFrom(m), id: m.id, x: m.x, y: m.y })
    }
  return board
}
