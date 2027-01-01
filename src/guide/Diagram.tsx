import { Fragment, useMemo, useState } from 'react'
import { graphlib, layout } from '@dagrejs/dagre'
import { ArrowRight, Box, Check, ChevronDown, Layers, Network, Rows3 } from 'lucide-react'
import { DEFAULT_ITEM, IRON_ORE, fmt, nameOf, unit } from '../core/catalog'
import { type Block, type Guide, transferLabel } from '../core/guide'
import { Picture } from '../components/Picture'
import { PanZoom } from '../components/PanZoom'
import { IconButton } from '../components/UI'

type Props = {
  preview?: () => void
  guide: Guide
  select: (block: Block) => void
  completed: Set<string>
}
function graph(g: Guide) {
  const graph = new graphlib.Graph({ multigraph: true })
  graph.setGraph({ rankdir: 'LR', nodesep: 40, ranksep: 53, marginx: 7, marginy: 8 })
  graph.setDefaultEdgeLabel(() => ({}))
  for (const b of g.active.blocks) graph.setNode(b.id, { width: 225, height: 126 })
  for (const [i, l] of g.active.flows.entries())
    graph.setEdge(l.from, l.to, { width: 148, height: 54, labelpos: 'c' }, String(i))
  layout(graph)
  // Keep the common six-stage iron chain readable without shrinking all the
  // labels into one long row. IDs are resolved by material so it also works
  // when the user changes clocks or the growth direction.
  const positions: Record<string, [number, number]> = {
    [IRON_ORE]: [122, 74],
    Desc_IronIngot_C: [548, 74],
    Desc_IronRod_C: [974, 74],
    Desc_IronPlate_C: [548, 288],
    Desc_IronScrew_C: [974, 288],
    [DEFAULT_ITEM]: [761, 502],
  }
  const blocks = g.active.blocks
  // Keep the branch order from the sidebar when the roof splits a
  // simple three-way flow into two columns of production blocks.
  const branchRows = g.branches.map((v) => blocks.find((b) => b.item === v.item && b.region === 'line'))
  if (
    g.config.source === 'split' &&
    g.config.growth === 'up' &&
    blocks.length === 7 &&
    branchRows.length === 3 &&
    !g.config.goals.length &&
    branchRows.every(Boolean) &&
    graph.node(branchRows[0]!.id).y > graph.node(branchRows[2]!.id).y
  ) {
    const height = graph.graph().height!
    for (const b of blocks) graph.node(b.id).y = height - graph.node(b.id).y
    for (const [i, l] of g.active.flows.entries()) {
      const edge = graph.edge(l.from, l.to, String(i))
      edge.y = height - edge.y!
      for (const p of edge.points) p.y = height - p.y
    }
  }
  const assigned = new Map(blocks.map((b) => [b.id, positions[b.item]]))
  if (
    blocks.length === 6 &&
    new Set(blocks.map((b) => b.item)).size === 6 &&
    [...assigned.values()].every(Boolean) &&
    g.active.flows.length === 6 &&
    g.active.flows.every((l) => {
      const [x, y] = assigned.get(l.from)!,
        [u, v] = assigned.get(l.to)!
      return (y === v && u - x === 426) || (v - y === 214 && (x === u || v === 502))
    })
  ) {
    Object.assign(graph.graph(), { width: 1096, height: 576 })
    for (const [id, [x, y]] of assigned) Object.assign(graph.node(id), { x, y })
    g.active.flows.forEach((l, i) => {
      const [x, y] = assigned.get(l.from)!,
        [u, v] = assigned.get(l.to)!
      const horizontal = y === v
      const dest =
        x === u
          ? []
          : [
              { x, y: v },
              { x: u + Math.sign(x - u) * 114, y: v },
            ]
      const points = horizontal
        ? [
            { x: x + 112, y },
            { x: u - 114, y },
          ]
        : [{ x, y: y + 63 }, ...dest]
      if (!horizontal && x === u) points.push({ x, y: v - 65 })
      Object.assign(graph.edge(l.from, l.to, String(i)), {
        x: horizontal ? (x + u) / 2 : x,
        y: (v + y) / 2,
        points,
      })
    })
  }
  return graph
}
function rate(b: Block) {
  const value = b.outputs[b.item]
  return value ? fmt(value * b.repeat) + ' ' + unit(b.item) : Object.keys(b.outputs).length + ' products'
}
function Summary({ b }: { b: Block }) {
  return (
    <span className="guide-summary">
      <strong>{b.name}</strong>
      <span>{rate(b)}</span>
    </span>
  )
}
function Machines({ block }: { block: Block }) {
  const list = block.steps.filter((t) => t.machine)
  return (
    <span className="guide-chain">
      {list.slice(0, 3).map((step, i) => (
        <Fragment key={step.item}>
          {i > 0 && <ArrowRight />}
          <span
            className="chain-part"
            title={step.count + ' × ' + nameOf(step.machine!) + ' for ' + nameOf(step.item)}
          >
            <Picture id={step.machine!} size="large" />
            {step.count > 1 && <small>×{step.count}</small>}
          </span>
        </Fragment>
      ))}
      {list.length > 3 && <b>+{list.length - 3}</b>}
    </span>
  )
}

function ThreeWay({ guide: g, select, completed }: Props) {
  const [src, ...outputs] = g.active.blocks
  const byTarget = (b: Block) => g.active.flows.find((l) => l.to === b.id)!
  return (
    <div className="guide-board">
      <div className="branch-map">
        <svg className="branch-lines" viewBox="0 0 1150 562" preserveAspectRatio="none" aria-hidden>
          <g stroke="var(--wire, #29313d)" strokeWidth="9" fill="none">
            <path d="M 270 281 H 471 M 310 281 V 91 Q 310 73 328 73 H 471 M 310 281 V 471 Q 310 489 328 489 H 471" />
          </g>
          {[73, 281, 489].map((y) => (
            <path key={y} d={`M 461 ${y - 13} l 21 13 -21 13 z`} fill="var(--wire, #29313d)" />
          ))}
        </svg>
        <button
          className={'surface mine-card ' + (completed.has(src.id) ? 'finished' : '')}
          onClick={() => select(src)}
        >
          <Picture id={src.steps[0]?.machine ?? src.item} size="large" />
          <Summary b={src} />
          {completed.has(src.id) && <Check className="guide-check" />}
        </button>
        {outputs.map((b, i) => (
          <Fragment key={b.id}>
            <div className="flow-amount" style={{ gridRow: i + 1 }}>
              <b>{fmt(byTarget(b).rate)}</b> /min
            </div>
            <button
              type="button"
              className={'surface branch-card ' + (completed.has(b.id) ? 'finished' : '')}
              style={{ gridRow: i + 1 }}
              onClick={() => select(b)}
            >
              <Picture id={b.item} size="large" />
              <Summary b={b} />
              <Machines block={b} />
              {completed.has(b.id) ? <Check className="guide-check" /> : <ChevronDown />}
            </button>
          </Fragment>
        ))}
      </div>
    </div>
  )
}
function MapGraph({ guide: g, select, completed }: Props) {
  const { blocks, flows } = g.active
  const diagram = useMemo(() => graph(g), [g])
  const { width, height } = diagram.graph()
  return (
    <PanZoom width={width!} height={height!} label="Factory connections" minInitial={0.42}>
      <svg width={width} height={height} className="connections">
        <defs>
          <marker id="guide-arrow" markerWidth={7} markerHeight={7} refX={6} refY={3.5} orient="auto">
            <path d="M0 0L7 3.5L0 7Z" fill="var(--wire, #303b4d)" />
          </marker>
        </defs>
        {flows.map((l, i) => {
          const edge = diagram.edge(l.from, l.to, String(i))
          const points = edge.points.map((p: { x: number; y: number }) => p.x + ',' + p.y).join(' ')
          return (
            <g key={i}>
              <title>
                {nameOf(l.item)} · {transferLabel(l)} · {fmt(l.rate)} {unit(l.item)}
              </title>
              <polyline
                stroke={l.distance ? 'var(--wire-hot, #a4480b)' : 'var(--wire, #303b4d)'}
                strokeWidth={3.6}
                strokeDasharray={l.distance ? '8 5' : ''}
                strokeLinejoin="round"
                fill="none"
                points={points}
                markerEnd="url(#guide-arrow)"
              />
              <rect
                x={edge.x! - 72}
                y={edge.y! - 25}
                width={144}
                height={50}
                rx={9}
                stroke="var(--wire-border, #566071)"
                fill="var(--wire-tag, white)"
              />
              <text x={edge.x} y={edge.y! - 4} fontWeight={730} fontSize={15} textAnchor="middle">
                {fmt(l.rate)} {unit(l.item)}
              </text>
              <text
                x={edge.x}
                y={edge.y! + 14}
                fontSize={13}
                textAnchor="middle"
                fill="var(--wire-text, #404c5e)"
              >
                {transferLabel(l)}
              </text>
            </g>
          )
        })}
      </svg>
      {blocks.map((b) => {
        const pos = diagram.node(b.id)
        return (
          <button
            key={b.id}
            type="button"
            className={'surface graph-card ' + (completed.has(b.id) ? 'finished' : '')}
            style={{ left: pos.x - 112.5, top: pos.y - 63, width: 225, height: 126 }}
            onClick={() => select(b)}
          >
            <span className="graph-meta">
              {b.region === 'source'
                ? 'Supply'
                : b.roof
                  ? 'Roof · F' + b.floor
                  : g.active.sites > 1
                    ? 'Site ' + b.site
                    : g.active.floors > 1
                      ? 'Floor ' + b.floor
                      : b.region === 'next'
                        ? 'Expansion'
                        : 'Production'}
              {completed.has(b.id) ? <Check /> : <ChevronDown />}
            </span>
            <span className="row">
              <Picture id={b.item} />
              <b>{b.name}</b>
            </span>
            <small>
              {b.repeat > 1 ? fmt(b.repeat) + ' sets of ' : ''}
              {fmt(b.count)} {b.count === 1 ? 'machine' : 'machines'} · {rate(b)}
            </small>
          </button>
        )
      })}
    </PanZoom>
  )
}
function List({ guide: g, select, completed }: Props) {
  return (
    <div className="guide-scroll">
      {g.active.blocks.map((b, i) => {
        const feeds = g.active.flows.filter((l) => l.to === b.id)
        return (
          <button
            type="button"
            className={'surface guide-row ' + (completed.has(b.id) ? 'finished' : '')}
            key={b.id}
            onClick={() => select(b)}
          >
            <span>{completed.has(b.id) ? <Check /> : i + 1}</span>
            <Picture id={b.item} />
            <span>
              <b>{b.name}</b>
              <small>
                {rate(b)} · {b.repeat > 1 ? fmt(b.repeat) + ' × ' : ''}
                {b.count} {b.count === 1 ? 'machine' : 'machines'}
                {b.roof
                  ? ' · Roof F' + b.floor
                  : g.active.floors > 1
                    ? ' · F' + b.floor
                    : g.active.sites > 1
                      ? ' · Site ' + b.site
                      : ''}
              </small>
              {feeds.slice(0, 3).map((l) => (
                <small key={l.from + l.item}>
                  {fmt(l.rate)} {nameOf(l.item)} {unit(l.item)} · {transferLabel(l)}
                </small>
              ))}
              {feeds.length > 3 && <small>+{feeds.length - 3} other inputs</small>}
            </span>
            <ChevronDown />
          </button>
        )
      })}
    </div>
  )
}
export function Diagram(props: Props) {
  const { guide: g } = props
  const simple =
    g.config.style === 'micro' &&
    g.config.source === 'split' &&
    g.config.growth === 'out' &&
    !g.config.goals.length &&
    !g.linkItem &&
    g.active.blocks.length === 4 &&
    g.active.flows.length === 3 &&
    g.active.blocks.filter((t) => t.region === 'source').length === 1 &&
    g.active.blocks
      .slice(1)
      .every((b) => g.active.flows.some((f) => f.to === b.id && f.from === g.active.blocks[0].id))
  const [list, toggle] = useState<boolean | null>(null)
  const asList = list ?? (g.active.blocks.length > 13 || window.innerWidth <= 760)
  return (
    <>
      {asList ? <List {...props} /> : simple ? <ThreeWay {...props} /> : <MapGraph {...props} />}
      <div className="guide-view">
        {props.preview ? (
          <button
            className="surface preview-decks"
            type="button"
            aria-label="Preview 3D floors"
            onClick={props.preview}
          >
            <Box />
            <span>3D floors</span>
          </button>
        ) : (
          g.active.floors > 1 && (
            <div className="surface row">
              <Layers />
              {g.active.floors} floors
            </div>
          )
        )}
        <IconButton
          className="surface"
          label={asList ? 'Show connections' : 'Show build order'}
          onClick={() => toggle(!asList)}
        >
          {asList ? <Network /> : <Rows3 />}
        </IconButton>
      </div>
    </>
  )
}
