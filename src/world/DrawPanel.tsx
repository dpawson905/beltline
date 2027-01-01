import { useCallback, useState } from 'react'
import { Grid3x3, Route, Undo2, X } from 'lucide-react'
import { Button, IconButton, Select, Tabs } from '../components/UI'
import { InGame } from '../builder/InGame'
import { cellAt, extend, middle, problemWith, rowsOf, type Drawing } from '../builder/drawing'
import { surveyDrawing } from '../desktop/game'
import type { Overlay } from './FactoryMap'
import type { XY } from './land'

const blank: Drawing = { kind: 'platform', width: 2, points: [] }

export function useDrawing() {
  const [drawing, change] = useState(blank)
  const overlay: Overlay = useCallback(
    (c, k, x, y, hover) => {
      const open = drawing.kind === 'road' || drawing.points.length < 2
      const next = hover && open ? extend(drawing, cellAt(hover)) : undefined
      for (const [d, alpha] of [
        [next, 0.35],
        [drawing, 0.75],
      ] as const) {
        if (!d) continue
        c.globalAlpha = alpha
        c.fillStyle = problemWith(d) ? '#d8452b' : '#fa9549'
        c.strokeStyle = '#1b1b1d'
        c.lineWidth = 1
        for (const { cells } of rowsOf(d))
          for (const cell of cells) {
            const m = middle(cell)
            const side = Math.max(2, k * 8)
            c.fillRect((m.x - 4) * k + x, (m.y - 4) * k + y, side, side)
            if (side > 6) c.strokeRect((m.x - 4) * k + x, (m.y - 4) * k + y, side, side)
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
    click: (p: XY) => change((d) => extend(d, cellAt(p))),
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
  const tiles = rowsOf(d).reduce((n, r) => n + r.cells.length, 0)
  const problem = problemWith(d)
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
        ]}
      />
      {d.kind === 'road' && (
        <Select
          label="Road width"
          value={d.width}
          onChange={(v) => change({ ...d, width: Number(v) })}
          options={[1, 2, 3, 4].map((n) => [n, `${n * 8} m wide`] as const)}
        />
      )}
      <p role="status">
        {ready
          ? `${tiles} foundations` + (d.kind === 'road' ? '. Click to go on.' : '')
          : d.points.length
            ? d.kind === 'road'
              ? 'Click where the road goes next.'
              : 'Click the opposite corner.'
            : d.kind === 'road'
              ? 'Click where the road starts.'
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
        intro="Stand near it in the game. Floors can't be removed from here yet, so try it in a test world first."
      />
    </aside>
  )
}
