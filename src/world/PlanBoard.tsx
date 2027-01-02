import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, MapPin, Square, Trash2, Undo2, X } from 'lucide-react'
import { Button, IconButton, Toggle } from '../components/UI'
import {
  ALL,
  EMPTY,
  HUES,
  LONGEST,
  MOST_MARKS,
  SIDE,
  TINTS,
  colorFor,
  cornerOf,
  peopleOf,
  readBoard,
  squareAt,
  type Board,
  type Note,
} from './board'
import type { World } from './data'
import type { Overlay } from './FactoryMap'
import type { XY } from './land'

const keyOf = (w: World) => 'beltline.plan.v1:' + w.source + ':' + (w.session || w.name)
const HIDDEN = 'beltline.plan.hidden'
type Choice = { kind: 'square' | 'mark'; id: string }

function restore(w: World): Board {
  try {
    return readBoard(JSON.parse(localStorage.getItem(keyOf(w)) ?? 'null'))
  } catch {
    return EMPTY
  }
}
const noteOf = (b: Board, c?: Choice): Note | undefined =>
  c?.kind === 'mark' ? b.marks.find((m) => m.id === c.id) : c && b.squares[c.id]

export function useBoard(world: World, planning: boolean) {
  const key = keyOf(world)
  const [board, set] = useState(() => restore(world))
  const [chosen, choose] = useState<Choice>()
  const [pinning, pin] = useState(false)
  const [before, remember] = useState<Board>()
  const [error, fail] = useState('')
  const [hidden, hide] = useState(() => localStorage.getItem(HIDDEN) === 'yes')
  const zoom = useRef(1)
  useEffect(() => {
    set(restore(world))
    choose(undefined)
    remember(undefined)
    fail('')
  }, [key])
  useEffect(() => {
    if (planning) return
    choose(undefined)
    pin(false)
    remember(undefined)
  }, [planning])
  function save(next: Board) {
    set(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
      fail('')
    } catch {
      fail('There is no room left to save this. Remove something first.')
    }
  }
  function change(part: Partial<Note>) {
    if (!chosen) return
    remember(undefined)
    const old = noteOf(board, chosen) ?? { name: '', who: '', note: '', color: 'orange' as const }
    const next = { ...old, ...part }
    if (part.who !== undefined) next.color = colorFor(board, part.who) ?? next.color
    if (chosen.kind === 'square') {
      const squares = { ...board.squares, [chosen.id]: next }
      if (!next.name && !next.who && !next.note && part.color === undefined) delete squares[chosen.id]
      save({ ...board, squares })
    } else
      save({ ...board, marks: board.marks.map((m) => (m.id === chosen.id ? { ...m, ...next } : m)) })
  }
  function remove() {
    if (!chosen) return
    remember(board)
    const squares = { ...board.squares }
    if (chosen.kind === 'square') delete squares[chosen.id]
    save({ squares, marks: board.marks.filter((m) => m.id !== chosen.id) })
    choose(undefined)
  }
  function click({ x, y }: XY) {
    if (pinning) {
      const id = crypto.randomUUID()
      pin(false)
      remember(undefined)
      save({
        ...board,
        marks: [...board.marks, { id, x, y, name: '', who: '', note: '', color: 'orange' }],
      })
      choose({ kind: 'mark', id })
      return
    }
    const near = board.marks
      .map((m) => ({ id: m.id, away: Math.hypot(m.x - x, m.y - y) * zoom.current }))
      .sort((a, b) => a.away - b.away)[0]
    if (near && near.away < 14) {
      choose({ kind: 'mark', id: near.id })
      return
    }
    const id = squareAt({ x, y })
    choose(id ? { kind: 'square', id } : undefined)
  }
  const overlay: Overlay = useCallback(
    (c, k, x, y, hover) => {
      zoom.current = k
      if (!planning && hidden) return
      paint(c, board, {
        k,
        x,
        y,
        planning,
        chosen,
        over: planning && hover ? squareAt(hover) : undefined,
      })
    },
    [board, chosen, planning, hidden],
  )
  return {
    board,
    chosen,
    choose,
    pinning,
    pin,
    change,
    remove,
    click,
    overlay,
    error,
    hidden,
    hide: (v: boolean) => {
      hide(v)
      try {
        localStorage.setItem(HIDDEN, v ? 'yes' : 'no')
      } catch {
        /* Session only */
      }
    },
    undo: before
      ? () => {
          save(before)
          remember(undefined)
        }
      : undefined,
  }
}

type View = { k: number; x: number; y: number; planning: boolean; chosen?: Choice; over?: string }
function paint(c: CanvasRenderingContext2D, board: Board, v: View) {
  const { k, x, y, planning, chosen, over } = v
  const ratio = c.getTransform().a || 1
  const wide = c.canvas.width / ratio,
    high = c.canvas.height / ratio
  const side = SIDE * k
  c.save()
  c.textAlign = 'left'
  c.textBaseline = 'top'
  c.shadowColor = '#000c'
  for (const id of ALL) {
    const note = board.squares[id]
    if (!planning && !note) continue
    const at = cornerOf(id)!
    const a = at.x * k + x,
      b = at.y * k + y
    if (a > wide || b > high || a + side < 0 || b + side < 0) continue
    const picked = chosen?.kind === 'square' && chosen.id === id
    c.shadowBlur = 0
    if (note) {
      c.globalAlpha = planning ? 0.26 : 0.1
      c.fillStyle = HUES[note.color]
      c.fillRect(a, b, side, side)
    }
    if (over === id) {
      c.globalAlpha = 0.16
      c.fillStyle = '#fff'
      c.fillRect(a, b, side, side)
    }
    c.globalAlpha = note || picked ? 1 : 0.5
    c.strokeStyle = '#10182499'
    c.lineWidth = picked ? 6 : 3
    c.strokeRect(a + 1, b + 1, side - 2, side - 2)
    c.strokeStyle = picked ? '#fff' : note ? HUES[note.color] : '#ffffffb0'
    c.lineWidth = picked ? 3 : note ? 2 : 1
    c.strokeRect(a + 1, b + 1, side - 2, side - 2)
    if (side < 26) continue
    // While planning, the name stays in sight when its corner is not.
    const left = (planning ? Math.min(Math.max(a, 0), a + side - 60) : a) + 7,
      top = (planning ? Math.min(Math.max(b, 0), b + side - 60) : b) + 6
    c.globalAlpha = 1
    c.shadowBlur = 4
    c.fillStyle = '#fff'
    c.font = '700 13px Inter, sans-serif'
    c.fillText(id, left, top)
    if (!note || side < 62) continue
    const room = a + side - left - 6
    for (const [i, line] of [note.name, note.who].filter(Boolean).entries()) {
      c.font = (i || !note.name ? '500 12px' : '650 14px') + ' Inter, sans-serif'
      c.fillText(fit(c, line, room), left, top + 17 + i * 18)
    }
  }
  c.textBaseline = 'middle'
  for (const m of board.marks) {
    const a = m.x * k + x,
      b = m.y * k + y
    if (a < -200 || b < -40 || a > wide + 40 || b > high + 40) continue
    const picked = chosen?.kind === 'mark' && chosen.id === m.id
    const label = m.name || m.who
    c.shadowBlur = 0
    if (label && (k > 0.06 || picked)) {
      c.font = '620 12.5px Inter, sans-serif'
      const width = c.measureText(label).width + 26
      c.fillStyle = '#1b2431e8'
      c.beginPath()
      c.roundRect(a, b - 12, width, 24, 5)
      c.fill()
      c.fillStyle = '#fff'
      c.fillText(label, a + 16, b + 0.5)
    }
    c.beginPath()
    c.arc(a, b, picked ? 11 : 9, 0, 7)
    c.fillStyle = HUES[m.color]
    c.fill()
    c.lineWidth = picked ? 4 : 2.5
    c.strokeStyle = '#fff'
    c.stroke()
  }
  c.restore()
}
function fit(c: CanvasRenderingContext2D, line: string, room: number) {
  if (c.measureText(line).width <= room) return line
  let n = line.length
  while (n > 1 && c.measureText(line.slice(0, n) + '…').width > room) n--
  return line.slice(0, n) + '…'
}

export function PlanPanel({
  plan,
  onClose,
}: {
  plan: ReturnType<typeof useBoard>
  onClose: () => void
}) {
  const { board, chosen } = plan
  const note = noteOf(board, chosen)
  const named = ALL.filter((id) => board.squares[id])
  const mark = chosen?.kind === 'mark'
  return (
    <aside className="site-tools draw-panel plan-board surface" aria-label="Plan the map">
      <div className="row">
        {chosen && (
          <IconButton label="Back to the list" onClick={() => plan.choose(undefined)}>
            <ArrowLeft />
          </IconButton>
        )}
        <h2>{chosen ? (mark ? 'Mark' : 'Square ' + chosen.id) : 'Plan the map'}</h2>
        <IconButton label="Stop planning" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      {chosen ? (
        <div className="plan-form" key={chosen.id}>
          <label>
            Name
            <span className="field">
              <input
                value={note?.name ?? ''}
                maxLength={LONGEST.name}
                placeholder={mark ? 'Water for coal' : 'Steel factory'}
                autoFocus
                onChange={(e) => plan.change({ name: e.target.value })}
              />
            </span>
          </label>
          <label>
            Who builds here
            <span className="field">
              <input
                value={note?.who ?? ''}
                maxLength={LONGEST.who}
                list="plan-people"
                onChange={(e) => plan.change({ who: e.target.value })}
              />
            </span>
          </label>
          <datalist id="plan-people">
            {peopleOf(board).map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <div className="tints" role="group" aria-label="Color">
            {TINTS.map((t) => (
              <button
                key={t}
                type="button"
                title={t[0].toUpperCase() + t.slice(1)}
                aria-label={t[0].toUpperCase() + t.slice(1)}
                aria-pressed={note?.color === t}
                style={{ background: HUES[t] }}
                onClick={() => plan.change({ color: t })}
              />
            ))}
          </div>
          <label>
            Note
            <textarea
              rows={3}
              value={note?.note ?? ''}
              maxLength={LONGEST.note}
              onChange={(e) => plan.change({ note: e.target.value })}
            />
          </label>
          {note && (
            <Button onClick={plan.remove}>
              <Trash2 /> {mark ? 'Remove mark' : 'Clear square'}
            </Button>
          )}
        </div>
      ) : (
        <>
          <p role="status">
            {plan.pinning ? 'Click where the mark goes.' : 'Click a square to name it, or add a mark.'}
          </p>
          <Button
            aria-pressed={plan.pinning}
            disabled={board.marks.length >= MOST_MARKS}
            onClick={() => plan.pin(!plan.pinning)}
          >
            {plan.pinning ? <X /> : <MapPin />} {plan.pinning ? 'Cancel' : 'Add a mark'}
          </Button>
          {plan.undo && (
            <Button onClick={plan.undo}>
              <Undo2 /> Undo
            </Button>
          )}
          {named.length + board.marks.length > 0 && (
            <ul>
              {[
                ...named.map((id) => ({ kind: 'square' as const, id, n: board.squares[id] })),
                ...board.marks.map((n) => ({ kind: 'mark' as const, id: n.id, n })),
              ].map(({ kind, id, n }) => (
                <li key={id}>
                  <button type="button" onClick={() => plan.choose({ kind, id })}>
                    {kind === 'mark' ? (
                      <MapPin style={{ color: HUES[n.color] }} />
                    ) : (
                      <Square style={{ color: HUES[n.color], fill: HUES[n.color] }} />
                    )}
                    {kind === 'square' && <b>{id}</b>}
                    <span>{n.name || (kind === 'mark' ? 'Mark' : '')}</span>
                    <small>{n.who}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Toggle value={!plan.hidden} onChange={(v) => plan.hide(!v)}>
            Keep on the map
          </Toggle>
          <p className="fine">A square is 800 × 800 m, or 100 foundations wide.</p>
        </>
      )}
      {plan.error && (
        <p className="error" role="alert">
          {plan.error}
        </p>
      )}
    </aside>
  )
}
