import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, EyeOff, RotateCcw, X } from 'lucide-react'
import { Button, IconButton, Modal, Sidebar, Toggle } from '../components/UI'
import { Picture } from '../components/Picture'
import { nameOfPlace, type Finding, type World } from './data'
import { fmt, nameOf } from '../core/catalog'
import { condition, reviewReader } from './checks'
import type { VentReport } from './exhaust'

type Position = { sequence: Finding[]; index: number; step: number }
const preference = (w: World) => 'beltline.findings.v1:' + w.source + ':' + (w.session || w.name)
function read(key: string) {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(v)) return new Set<string>(v.filter((k) => typeof k === 'string').slice(-4000))
  } catch {
    /* Continue without saved preferences. */
  }
  return new Set<string>()
}
export function useReview(world: World, scope: World, all: Finding[], vents: VentReport) {
  const key = preference(world)
  const [ignored, setIgnored] = useState(() => read(key))
  const [pointer, set] = useState<Position>()
  const [managing, manage] = useState(false)
  const [onlyLevel, level] = useState(true)
  const [error, fail] = useState('')
  useEffect(() => {
    set(undefined)
    manage(false)
    fail('')
    setIgnored(read(key))
  }, [key, world])
  const inspect = useMemo(() => reviewReader(scope, vents), [scope, vents])
  const placed = useMemo(() => new Map(scope.places.map((p) => [p.id, p])), [scope])
  const { visible, hidden } = useMemo(() => {
    const visible: Finding[] = [],
      hidden: Finding[] = []
    for (const f of all) {
      const p = placed.get(f.id)
      if (!p) continue
      if (ignored.has(condition(f, p))) hidden.push(f)
      else visible.push(f)
    }
    return { visible, hidden }
  }, [placed, ignored, all])
  const current = pointer?.sequence[pointer.index]
  const review = useMemo(
    () => (current && placed.has(current.id) ? inspect(current) : undefined),
    [current, inspect, placed],
  )
  const step = review?.checks[pointer?.step ?? 0]
  const trace = useMemo(() => review && new Set(review.highlight), [review])
  const marker = step ? { x: step.at[0], y: step.at[1] } : undefined
  const height =
    onlyLevel && review && step && review.finding.code !== 'roof'
      ? String(Math.floor(step.at[2] / 8) * 8)
      : 'all'
  function update(f: Finding, ignore: boolean) {
    const p = placed.get(f.id)
    if (!p) return false
    const value = condition(f, p)
    const next = new Set(ignored)
    if (ignore) next.add(value)
    else next.delete(value)
    if (next.size > 4000) {
      fail('Restore some findings before setting more aside.')
      return false
    }
    try {
      localStorage.setItem(key, JSON.stringify([...next]))
    } catch {
      fail('Browser storage is full. This finding has not changed.')
      return false
    }
    setIgnored(next)
    fail('')
    if (!ignore && hidden.length === 1) manage(false)
    return true
  }
  const start = (sequence: Finding[]) => {
    if (sequence.length) {
      set({ index: 0, step: 0, sequence })
      level(sequence[0].code !== 'cause')
      fail('')
    }
  }
  const stop = () => {
    set(undefined)
    fail('')
  }
  return {
    visible,
    hidden,
    manage,
    managing,
    placed,
    update,
    ignored,
    error,
    pointer,
    set,
    review,
    trace,
    step,
    start,
    stop,
    marker,
    height,
    onlyLevel,
    level,
  }
}
type Reader = ReturnType<typeof useReview>
export function SetAside({ reader: r }: { reader: Reader }) {
  return (
    <Modal title="Set aside" onClose={() => r.manage(false)}>
      <p>
        These findings are hidden on this browser for this world. If the recipe, clock or recorded
        condition changes, the new finding can appear.
      </p>
      {r.error && (
        <p role="alert" className="error">
          {r.error}
        </p>
      )}
      {r.hidden.map((f, i) => {
        const p = r.placed.get(f.id)!
        return (
          <div className="muted-finding" key={f.id + f.code}>
            <b>
              {nameOfPlace(p)} · {p.at.map((v) => fmt(v, 1)).join(', ')} m
            </b>
            <p>{f.reason}</p>
            <Button aria-label={'Restore finding ' + (i + 1)} onClick={() => r.update(f, false)}>
              <RotateCcw />
              Restore
            </Button>
          </div>
        )
      })}
    </Modal>
  )
}

export function ReviewPanel({
  reader: r,
  close,
  expanded,
  expand,
  inspect,
}: {
  reader: Reader
  close: () => void
  expanded: boolean
  expand: Dispatch<SetStateAction<boolean>>
  inspect: (id: string) => void
}) {
  const { pointer: v, review: item, step } = r
  if (!v || !item || !step) return null
  const { place: p, finding: f, checks } = item
  const here = r.placed.get(step.focusId)!
  const last = v.step === checks.length - 1,
    end = v.index === v.sequence.length - 1
  function entry(index: number) {
    r.set({ ...v!, index, step: 0 })
    r.level(true)
  }
  function skip() {
    if (!r.update(f, true)) return
    const sequence = v!.sequence.filter((a) => a !== f)
    if (!sequence.length) {
      close()
      return
    }
    r.set({ sequence, step: 0, index: Math.min(v!.index, sequence.length - 1) })
    r.level(true)
  }
  return (
    <Sidebar
      className="check-sidebar"
      title={f.story ? 'What started it' : 'Finding ' + (v.index + 1) + ' of ' + v.sequence.length}
      setExpanded={expand}
      expanded={expanded}
      actions={
        <IconButton label="Back to findings" onClick={close}>
          <X />
        </IconButton>
      }
      preview={
        <div className="check-preview" aria-live="polite">
          <small>
            {f.evidence === 'observed' ? 'Observed' : 'Possible'} ·{' '}
            {f.story ? 'From the waiting machine to the cause' : nameOfPlace(p)}
            {!f.story && p.recipe ? ' · ' + nameOf(p.recipe) : ''}
          </small>
          <b>
            Step {v.step + 1} of {checks.length} · {step.title}
          </b>
        </div>
      }
    >
      <p className="check-reason">{f.story ? f.story.title + '.' : f.reason}</p>
      <div className="check-action" aria-live="polite">
        <div className="row">
          <Picture id={here.type} size="machine" />
          <div>
            <b>{nameOfPlace(here)}</b>
            <small>
              X {fmt(step.at[0], 1)} · Y {fmt(step.at[1], 1)} · Z {fmt(step.at[2], 1)} m
            </small>
          </div>
        </div>
        <p>{step.action}</p>
        <div className="row">
          <IconButton
            label="Previous check"
            disabled={!v.step}
            onClick={() => r.set({ ...v, step: v.step - 1 })}
          >
            <ArrowLeft />
          </IconButton>
          <Button
            className="primary"
            onClick={() =>
              last ? (end ? close() : entry(v.index + 1)) : r.set({ ...v, step: v.step + 1 })
            }
          >
            {last ? (end ? 'Back to list' : 'Next finding') : 'Next check'}
            <ArrowRight />
          </Button>
        </div>
      </div>
      {f.code !== 'roof' && (
        <Toggle value={r.onlyLevel} onChange={r.level}>
          Only this height
        </Toggle>
      )}
      <Button className="full" onClick={() => inspect(here.id)}>
        Inspect this building
      </Button>
      <section className="plan-section">
        <div className="row">
          <IconButton
            label="Previous finding"
            disabled={v.index === 0}
            onClick={() => entry(v.index - 1)}
          >
            <ChevronLeft />
          </IconButton>
          <Button onClick={skip}>
            <EyeOff />
            Set aside
          </Button>
          <IconButton label="Skip to next finding" disabled={end} onClick={() => entry(v.index + 1)}>
            <ChevronRight />
          </IconButton>
        </div>
        {r.error && (
          <p role="alert" className="error">
            {r.error}
          </p>
        )}
        <p className="fine">
          Set aside hides this condition in this browser. Changes in game need a fresh reading.
        </p>
      </section>
    </Sidebar>
  )
}
