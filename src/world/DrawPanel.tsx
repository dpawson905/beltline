import { useCallback, useState } from 'react'
import { Grid3x3, Route, Spline, Undo2, X } from 'lucide-react'
import { Button, IconButton, Select, Tabs, Toggle } from '../components/UI'
import { InGame } from '../builder/InGame'
import { extend, pointAt, problemWith, rowsOf, type Drawing } from '../builder/drawing'
import { curveProblem, lengthOf, trackOf } from '../builder/curve'
import { surveyDrawing } from '../desktop/game'
import type { Overlay } from './FactoryMap'
import type { XY } from './land'

const blank: Drawing = { kind: 'platform', width: 2, level: true, points: [] }

const wrongWith = (d: Drawing) => (d.kind === 'curve' ? curveProblem(d) : problemWith(d))

export function useDrawing() {
  const [drawing, change] = useState(blank)
  const overlay: Overlay = useCallback(
    (c, k, x, y, hover) => {
      const open = drawing.kind !== 'platform' || drawing.points.length < 2
      const next = hover && open ? extend(drawing, pointAt(drawing, hover)) : undefined
      for (const [d, alpha] of [
        [next, 0.35],
        [drawing, 0.75],
      ] as const) {
        if (!d) continue
        c.globalAlpha = alpha
        const color = wrongWith(d) ? '#d8452b' : '#fa9549'
        c.fillStyle = color
        c.strokeStyle = '#1b1b1d'
        c.lineWidth = 1
        if (d.kind === 'curve') {
          c.beginPath()
          for (const p of trackOf(d)) c.lineTo(p.x * k + x, p.y * k + y)
          c.lineJoin = 'round'
          // A dark line with the road on top of it leaves a thin edge.
          const wide = Math.max(3, d.width * 8 * k)
          for (const [extra, tint] of [
            [2, '#1b1b1d'],
            [0, color],
          ] as const) {
            c.lineWidth = wide + extra
            c.strokeStyle = tint
            c.stroke()
          }
          // The places that were clicked, which the road passes through.
          c.fillStyle = '#1b1b1d'
          for (const [px, py] of d.points) {
            c.beginPath()
            c.arc(px * k + x, py * k + y, 3, 0, 7)
            c.fill()
          }
          continue
        }
        const side = Math.max(2, k * 8)
        for (const m of rowsOf(d).flatMap((r) => r.at)) {
          const left = m.x * k + x - side / 2,
            top = m.y * k + y - side / 2
          c.fillRect(left, top, side, side)
          if (side > 6) c.strokeRect(left, top, side, side)
        }
      }
      c.globalAlpha = 1
    },
    [drawing],
  )
  return {
    drawing,
    change,
    overlay,
    click: (p: XY) => change((d) => extend(d, pointAt(d, p))),
    clear: () => change((d) => ({ ...d, points: [] })),
  }
}

export function DrawPanel({
  draw,
  onClose,
}: {
  draw: ReturnType<typeof useDrawing>
  onClose: () => void
}) {
  const { drawing: d, change } = draw
  const size =
    d.kind === 'curve'
      ? `${Math.round(lengthOf(d))} m`
      : `${rowsOf(d).reduce((n, r) => n + r.at.length, 0)} foundations`
  const problem = wrongWith(d)
  const road = d.kind !== 'platform'
  const ready = d.points.length > 1
  return (
    <aside className="site-tools draw-panel surface" aria-label="Draw on the map">
      <div className="row">
        <h2>Draw</h2>
        <IconButton label="Stop drawing" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      <Tabs
        label="What to draw"
        value={d.kind}
        onChange={(kind) => change({ ...d, kind, points: [] })}
        tabs={[
          ['platform', 'Platform', Grid3x3],
          ['road', 'Road', Route],
          ['curve', 'Curve', Spline],
        ]}
      />
      {road && (
        <Select
          label="Road width"
          value={d.width}
          onChange={(v) => change({ ...d, width: Number(v) })}
          options={[1, 2, 3, 4].map((n) => [n, `${n * 8} m wide`] as const)}
        />
      )}
      {road && (
        <Toggle value={!d.level} onChange={(follow) => change({ ...d, level: !follow })}>
          Follow the ground
        </Toggle>
      )}
      <p role="status">
        {ready
          ? size + (road ? '. Click to go on.' : '')
          : d.points.length
            ? road
              ? 'Click where the road goes next.'
              : 'Click the opposite corner.'
            : road
              ? 'Click where the road starts. That can be on a platform.'
              : 'Click the first corner.'}
      </p>
      {!!d.points.length && (
        <div className="row">
          <Button onClick={() => change({ ...d, points: d.points.slice(0, -1) })}>
            <Undo2 /> Back
          </Button>
          <Button onClick={draw.clear}>Clear</Button>
        </div>
      )}
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      <InGame
        key={JSON.stringify(d)}
        look={(tell) => surveyDrawing(d, tell)}
        ready={ready && !problem}
        intro="Stand near it in the game. This is experimental, so try it in a test world first."
      />
    </aside>
  )
}
