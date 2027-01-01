import { machines } from '../core/catalog'
import type { LayoutGuide } from '../core/guide'
import type { GuideSettings } from '../core/guideConfig'
import type { StackFit } from '../core/stackFit'
import { Button, Select, Toggle } from '../components/UI'
import type { Patch } from './Controls'

const tiles = Array.from({ length: 63 }, (_, i) => [i + 2, String(i + 2)] as const)
function MiniDeck({ floor, fit }: { floor: number; fit: StackFit }) {
  const { width, depth, holes } = fit
  const here = fit.machines.filter((m) => m.floor === floor)
  const top = floor === holes.length && fit.roofCount > 0
  return (
    <div>
      <svg
        role="img"
        aria-label={`Floor ${floor}, ${here.length} machines${top ? ', open roof' : ''}`}
        viewBox={`-1 -1 ${width + 2} ${depth + 2}`}
      >
        <rect
          width={width}
          height={depth}
          fill="var(--paper)"
          stroke="var(--outline)"
          strokeWidth=".6"
        />
        {Array.from({ length: width / 8 - 1 }, (_, i) => (
          <path
            key={i}
            d={`M${8 * (i + 1)} 0V${depth}`}
            stroke="var(--outline-quiet, #d8e0eb)"
            strokeWidth=".33"
          />
        ))}
        {Array.from({ length: depth / 8 - 1 }, (_, i) => (
          <path
            key={i}
            d={`M0 ${8 * (i + 1)}H${width}`}
            stroke="var(--outline-quiet, #d8e0eb)"
            strokeWidth=".33"
          />
        ))}
        {holes[floor - 1].map((p) => (
          <rect
            key={p.x + '-' + p.z}
            x={p.x - 4}
            y={p.z - 4}
            width="8"
            height="8"
            fill="var(--outline-quiet, #d8e0eb)"
          />
        ))}
        {fit.connected?.route.runs
          .filter((l) => l.floor === floor)
          .map((l, i) => (
            <polyline
              key={i}
              points={l.points.map(([x, , z]) => x + ',' + z).join(' ')}
              stroke={l.bridge ? '#ab6fe1' : 'var(--secondary,#475061)'}
              strokeWidth=".66"
              fill="none"
            />
          ))}
        {fit.connected?.route.fittings
          .filter((f) => f.floor === floor)
          .map((t) => (
            <rect
              key={t.id}
              x={t.x - 1.75}
              y={t.z - 1.75}
              width={3.5}
              height={3.5}
              rx=".6"
              fill="var(--ink)"
            />
          ))}
        {here.map((m) => {
          const [w, d] = machines[m.type].size
          return (
            <rect
              key={m.id}
              transform={`translate(${m.x} ${m.z}) rotate(${m.yaw})`}
              x={-d / 2}
              y={-w / 2}
              width={d}
              height={w}
              rx="1"
              fill={top ? '#ffac57' : '#7ca8df'}
              stroke={top ? '#ae5713' : '#305484'}
              strokeWidth=".38"
            />
          )
        })}
      </svg>
      <span>
        F{floor}
        {top ? ' · Roof' : ''}
      </span>
    </div>
  )
}

export function Footprint({
  s,
  update,
  layout,
}: {
  s: GuideSettings
  update: Patch
  layout?: LayoutGuide
}) {
  const { pad } = s,
    fit = layout?.fit
  const remedy = layout?.remedy
  return (
    <div className="guide-footprint">
      <Toggle
        value={!!pad}
        onChange={(active) => update({ pad: active ? { width: 5, depth: 5 } : undefined })}
      >
        Limit footprint
      </Toggle>
      {pad && (
        <>
          <div className="pad-dimensions">
            <label>
              Width
              <Select
                label="Width in foundations"
                value={pad.width}
                options={tiles}
                onChange={(n) => update({ pad: { ...pad, width: +n } })}
              />
            </label>
            <label>
              Depth
              <Select
                label="Depth in foundations"
                value={pad.depth}
                options={tiles}
                onChange={(n) => update({ pad: { ...pad, depth: +n } })}
              />
            </label>
            <span>tiles</span>
          </div>
          <Toggle value={s.localBelts !== false} onChange={(localBelts) => update({ localBelts })}>
            Route local belts
          </Toggle>
          <div className="capacity-readout fit-report" role="status">
            <b>
              {pad.width * 8} × {pad.depth * 8} m
              {fit && ` · ${layout!.floors} floor${layout!.floors === 1 ? '' : 's'}`}
            </b>
            {fit && (
              <>
                <div className="mini-floors">
                  {fit.holes.map((_, i) => (
                    <MiniDeck key={i} floor={i + 1} fit={fit} />
                  ))}
                </div>
                <b>
                  {layout!.tiles} foundations · {fit.shafts.length} vertical line
                  {fit.shafts.length === 1 ? '' : 's'}
                </b>
                {fit.connected ? (
                  <p className="fine">
                    {fit.connected.route.runs.length} belt runs · {fit.connected.route.fittings.length}{' '}
                    splitters and mergers. Leave the shaded tiles open for lifts.
                  </p>
                ) : (
                  <p className="fine">
                    {s.localBelts === false
                      ? 'Space reserved for transfers.'
                      : 'No complete belt route found inside these limits.'}{' '}
                    Connect local belts and power in game.
                  </p>
                )}
              </>
            )}
            {layout?.fitProblem && <p className="problem">{layout.fitProblem}</p>}
            {remedy && (
              <Button onClick={() => update(remedy)}>
                {remedy.floorLimit
                  ? 'Allow ' + remedy.floorLimit + ' floors' + (fit ? ' for connected belts' : '')
                  : 'Try ' + remedy.pad!.width + ' × ' + remedy.pad!.depth + ' tiles'}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
