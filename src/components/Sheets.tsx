import { useMemo, useRef, useState } from 'react'
import { ArrowRight, ChevronRight, Download, Focus, Map as MapIcon, ZoomIn, ZoomOut } from 'lucide-react'
import { Button, IconButton, Modal, Select } from './UI'
import { FloorDiagram } from './FloorDiagram'
import { saveText } from '../core/export'
import { PartLinks } from './PartLinks'
import { byName, fmt, nameOf, type Amounts } from '../core/catalog'
import { floorSheet, sheetCSV, sheetPosition } from '../core/sheet'
import type { Route } from '../core/routing'

export function Sheets({
  name,
  route: r,
  clocks,
  initial = 1,
  initialPart = '',
  close,
  show,
}: {
  name: string
  route: Route
  clocks: Amounts
  initial?: number
  initialPart?: string
  close: () => void
  show?: (floor: number, part: string) => void
}) {
  const [floor, change] = useState(initial || 1)
  const [selected, set] = useState(initialPart)
  const [item, filter] = useState('')
  const [zoom, scale] = useState(1)
  const diagram = useRef<HTMLDivElement>(null)
  const s = useMemo(() => floorSheet(r, floor, clocks), [r, floor, clocks])
  const current = s.parts.find((p) => p.id === selected)
  const items = [...new Set([...s.parts, ...s.lines].map((p) => p.item))].sort(byName)
  const links =
    current?.fromFloor && current.toFloor && !current.bridge
      ? [current.fromFloor, current.toFloor].filter((n) => n !== floor)
      : []
  const pick = (id: string) => {
    set(id === selected ? '' : id)
    filter('')
  }
  const focus = (id: string) => {
    filter(id)
    set('')
  }
  function save() {
    const svg = diagram.current?.querySelector('svg')?.cloneNode(true) as SVGSVGElement
    if (!svg) return
    svg.setAttribute('width', '1600')
    svg.setAttribute('height', String(Math.round((s.depth / s.width) * 1600)))
    svg.removeAttribute('class')
    svg.querySelectorAll('[tabindex]').forEach((el) => {
      for (const attr of ['tabindex', 'role', 'aria-pressed', 'style']) el.removeAttribute(attr)
    })
    saveText(new XMLSerializer().serializeToString(svg), name + ' - F' + floor + '.svg', 'image/svg+xml')
  }
  const deck = s.deck
  const parts = s.parts.filter(
    (p) =>
      !item ||
      p.item === item ||
      s.lines.some((l) => l.item === item && (l.from === p.id || l.to === p.id)),
  )
  return (
    <Modal
      title="Floor drawings"
      wide
      onClose={close}
      actions={
        <>
          <Button onClick={() => saveText(sheetCSV(r, clocks), name + ' - Coordinates.csv', 'text/csv')}>
            <Download />
            All CSV
          </Button>
          <Button onClick={save}>
            <Download />F{floor} SVG
          </Button>
          <Button className="primary" onClick={() => (show ? show(floor, selected) : close())}>
            {show ? 'Show in 3D' : 'Back'}
          </Button>
        </>
      }
    >
      <div className="sheet-head">
        <Select
          label="Drawing floor"
          value={floor}
          onChange={(v) => {
            change(+v)
            focus('')
          }}
          options={r.decks.map((d) => [d.floor, 'F' + d.floor + ' · ' + d.name])}
        />
        <Select
          label="Follow material"
          value={item}
          options={[['', 'All materials'], ...items.map((id) => [id, nameOf(id)] as const)]}
          onChange={focus}
        />
      </div>
      <div className="row sheet-tools">
        <span>
          {deck.width / 8} × {deck.depth / 8} tiles · +{fmt(deck.y)} m
        </span>
        <IconButton label="Zoom drawing out" disabled={zoom === 1} onClick={() => scale(zoom - 1)}>
          <ZoomOut />
        </IconButton>
        <IconButton label="Zoom drawing in" disabled={zoom === 6} onClick={() => scale(zoom + 1)}>
          <ZoomIn />
        </IconButton>
        <IconButton
          label="Reset drawing"
          onClick={() => {
            scale(1)
            focus('')
          }}
        >
          <Focus />
        </IconButton>
      </div>
      <div className="sheet-body">
        <div>
          <div className="sheet-scroll" ref={diagram}>
            <div
              style={{
                width: zoom * 100 + '%',
                marginInline: 'auto',
                maxWidth:
                  zoom === 1
                    ? 'min(' + (53 * s.width) / s.depth + 'vh,' + (34.9 * s.width) / s.depth + 'rem)'
                    : undefined,
              }}
            >
              <FloorDiagram sheet={s} selected={selected} select={pick} item={item} />
            </div>
          </div>
          <p className="sheet-key">
            <span>
              <i /> Machine
            </span>
            <span>
              <i /> Lift
            </span>
            {s.lines.some((l) => l.bridge) && (
              <span>
                <i /> Raised belt
              </span>
            )}
            {s.parts.some((p) => p.through) && <span>Dashed · Passes through</span>}
            {deck.poles && (
              <span className="sheet-pole">
                <i /> Power pole
              </span>
            )}{' '}
            {r.fittings.length > 0 && <>S · Splitter &nbsp; M · Merger</>}
          </p>
          <p className="fine">
            Each tile is 8 m. Measure from the center of A1 on F1. Match lift numbers across floors. The
            arrow on a machine points toward its output.
          </p>
        </div>
        <div className="sheet-index">
          {current ? (
            <div className="sheet-highlight">
              <h3>
                {current.key} · {current.label}
              </h3>
              <p>{current.instruction}</p>
              <p>
                {sheetPosition(s, current)} · +{fmt(current.y)} m
              </p>
              {current.kind === 'machine' && <small>{fmt(current.degrees)}° clockwise from east</small>}
              {links.map((other) => (
                <Button key={other} className="full" onClick={() => change(other)}>
                  Follow {current.key} to F{other}
                  <ArrowRight />
                </Button>
              ))}
              <PartLinks sheet={s} part={current} pick={pick} />
              <Button className="full" onClick={() => focus('')}>
                Show all parts
              </Button>
            </div>
          ) : (
            <>
              <h3>
                <MapIcon /> {parts.length} parts
              </h3>
              {parts.map((p) => (
                <button className="sheet-entry" key={p.id} onClick={() => pick(p.id)}>
                  <b>{p.key}</b>
                  <span>
                    {p.label}
                    <small>{p.instruction}</small>
                  </span>
                  <ChevronRight />
                </button>
              ))}
            </>
          )}
        </div>
      </div>
      <p className="fine">
        {r.notes[0]}
        {!r.notes[0].includes('in game') && ' Check bends, supports and power in game.'}
      </p>
    </Modal>
  )
}
