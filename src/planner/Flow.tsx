import { useMemo } from 'react'
import { graphlib, layout } from '@dagrejs/dagre'
import { fmt, nameOf, unit } from '../core/catalog'
import type { Plan } from '../core/plan'
import { PanZoom } from '../components/PanZoom'
import { Picture } from '../components/Picture'

const w = 213,
  h = 132
function positions(p: Plan) {
  const g = new graphlib.Graph({ multigraph: true })
  g.setGraph({ rankdir: 'LR', nodesep: 52, ranksep: 93, marginx: 14, marginy: 15 })
  g.setDefaultEdgeLabel(() => ({}))
  for (const s of p.steps) g.setNode(s.item, { width: w, height: h })
  p.flows.forEach((f, i) => g.setEdge(f.from, f.to, { width: 62, height: 24, labelpos: 'c' }, String(i)))
  layout(g)
  return g
}
export default function Flow({
  plan,
  onSelect,
  target,
}: {
  plan: Plan
  onSelect: (key: string) => void
  target: string
}) {
  const g = useMemo(() => positions(plan), [plan])
  const { width, height } = g.graph()
  const problems = new Set(plan.issues.map((i) => i.item))
  return (
    <PanZoom width={width!} height={height!} label="Production flow" minInitial={0.24}>
      <svg width={width} height={height} className="connections">
        <defs>
          <marker id="end" markerWidth={8} markerHeight={8} refX={7} refY={4} orient="auto">
            <path d="M0 0 L8 4 L0 8Z" fill="var(--wire, #545b67)" />
          </marker>
        </defs>
        {plan.flows.map((flow, i) => {
          const line = g.edge(flow.from, flow.to, String(i))
          const points = line.points.map((v: { x: number; y: number }) => v.x + ',' + v.y).join(' ')
          const color = problems.has(flow.item)
            ? 'var(--wire-hot, #d55118)'
            : 'var(--wire-text, #555f73)'
          const rate = fmt(flow.rate)
          const labelWidth = Math.max(46, rate.length * 10 + 16)
          return (
            <g key={i}>
              <title>
                {nameOf(flow.item)} · {rate} {unit(flow.item)}
              </title>
              <polyline
                fill="none"
                stroke={color}
                strokeLinejoin="round"
                strokeWidth={3}
                points={points}
                markerEnd="url(#end)"
              />
              <rect
                x={line.x! - labelWidth / 2}
                y={line.y! - 14}
                width={labelWidth}
                height={28}
                rx={6}
                fill="var(--wire-tag, #fdfdfd)"
                stroke="var(--wire-border, #b4bbc9)"
              />
              <text
                x={line.x}
                y={line.y! + 5}
                textAnchor="middle"
                fill={color}
                fontSize={15}
                fontWeight={640}
              >
                {rate}
              </text>
            </g>
          )
        })}
      </svg>
      {plan.steps.map((s) => {
        const { x, y } = g.node(s.item)
        return (
          <button
            key={s.item}
            onClick={() => onSelect(s.item)}
            className={`flow-node surface ${s.item === target ? 'output-node' : ''} ${problems.has(s.item) ? 'warning' : ''}`}
            style={{ width: w, height: h, left: x - w / 2, top: y - h / 2 }}
          >
            <span className="node-top">
              <Picture id={s.item} />
              <b>{nameOf(s.item)}</b>
            </span>
            <strong>
              {fmt(s.rate)} {unit(s.item)}
            </strong>
            <span className="node-foot">
              {s.machine
                ? `${fmt(s.count)} × ${nameOf(s.machine)} · ${fmt(s.clock, 1)}%`
                : 'External input'}
            </span>
          </button>
        )
      })}
    </PanZoom>
  )
}
