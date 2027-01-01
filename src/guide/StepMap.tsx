import { ChevronLeft, ChevronRight, Scan } from 'lucide-react'
import { FloorDiagram } from '../components/FloorDiagram'
import { IconButton } from '../components/UI'
import { PartLinks } from '../components/PartLinks'
import { fmt } from '../core/catalog'
import { facing, type StepDrawing } from '../core/instructions'
import { sheetPosition } from '../core/sheet'

export default function StepMap({
  view,
  focus,
  pick,
  show,
}: {
  view: StepDrawing
  focus: string
  pick: (id: string) => void
  show: (id: string) => void
}) {
  const { sheet: s, parts } = view
  const i = Math.max(
    0,
    parts.findIndex((p) => p.id === focus),
  )
  const p = parts[i]
  const many = s.lines.filter((l) => l.from === p.id || l.to === p.id).length > 2
  return (
    <section className="step-map" aria-label="Current placement">
      <div className="between">
        <b>
          F{s.floor} · {s.deck.name}
        </b>
        <div className="row">
          {parts.length > 1 && (
            <>
              <IconButton label="Previous part" disabled={!i} onClick={() => pick(parts[i - 1].id)}>
                <ChevronLeft />
              </IconButton>
              <span>
                {i + 1} of {parts.length}
              </span>
              <IconButton
                label="Next part"
                disabled={i === parts.length - 1}
                onClick={() => pick(parts[i + 1].id)}
              >
                <ChevronRight />
              </IconButton>
            </>
          )}
          <IconButton label="Open full drawing" onClick={() => show(p.id)}>
            <Scan />
          </IconButton>
        </div>
      </div>
      <div
        className="step-diagram"
        style={{
          maxWidth:
            'min(' +
            ((many ? 34 : 40) * s.width) / s.depth +
            'vh,' +
            ((many ? 20 : 23) * s.width) / s.depth +
            'rem)',
        }}
      >
        <FloorDiagram sheet={s} selected={p.id} />
      </div>
      <div aria-live="polite">
        <div className="row">
          <b className="step-part">{p.key}</b>
          <b>{p.label}</b>
        </div>
        <p>
          <b>{sheetPosition(s, p)}</b>
          {p.kind === 'machine' ? ' · Face ' + facing(p.degrees) : ' · +' + fmt(p.y) + ' m'}
        </p>
        {p.kind !== 'machine' && <p>{p.instruction}</p>}
        <PartLinks sheet={s} part={p} pick={show} />
        <p className="fine">
          Measure from the center of F1 tile A1.{' '}
          {p.kind === 'machine'
            ? 'The arrow points to the output.'
            : p.bridge
              ? 'Both ends of this crossing are on the same floor.'
              : p.kind === 'pipe' || p.kind === 'lift'
                ? 'Match the same number on the other floor.'
                : 'Follow the arrows.'}
        </p>
      </div>
    </section>
  )
}
