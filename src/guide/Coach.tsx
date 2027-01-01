import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Box,
  Check,
  CircuitBoard,
  Factory,
  MapPinned,
  PackageCheck,
  Truck,
} from 'lucide-react'
import { Button, IconButton, Modal } from '../components/UI'
import { Picture } from '../components/Picture'
import { fmt, nameOf, unit } from '../core/catalog'
import { blockProject, transferLabel, type Block, type Guide } from '../core/guide'
import type { Project } from '../core/project'
import { BlueprintDialog, Digits } from '../planner/BlueprintDialog'
import type { SiteRequest } from '../world/Siting'
import { tasks } from '../core/progress'
import { Sheets } from '../components/Sheets'
import { stepDrawing } from '../core/instructions'
import type { Route } from '../core/routing'
import StepMap from './StepMap'
export function Coach({
  g,
  route,
  project,
  block: b,
  progress,
  choose,
  onPlan,
  onClose,
  onPlace,
}: {
  g: Guide
  route?: Route
  project: Project
  block: Block
  progress: (list: string[]) => void
  choose: (b: Block) => void
  onPlan: (p: Project) => void
  onClose: () => void
  onPlace: (value: SiteRequest) => void
}) {
  const list = tasks(b, g)
  const checked = new Set(g.config.done)
  const start = list.findIndex((t) => !checked.has(t.id))
  const [index, select] = useState(start === -1 ? list.length - 1 : start)
  const [draw, blueprint] = useState(false)
  const [finished, finish] = useState(false)
  const plan = useMemo(() => blockProject(project, g, b), [g, b, project])
  const scope = useMemo(() => ({ steps: b.steps, counts: {}, required: b.inputs }), [b])
  const { step, id } = list[index] ?? list[0]
  const [selected, inspect] = useState('')
  const [focused, focus] = useState('')
  const view = useMemo(() => route && stepDrawing(route, g, b, step), [route, g, b, step])
  const { blocks, flows } = g.active
  const order = blocks.indexOf(b)
  const isDone = checked.has(id)
  const supplies = flows.filter((l) => l.to === b.id)
  const next = blocks[order + 1]
  function advance() {
    checked.add(id)
    progress([...checked])
    if (index < list.length - 1) {
      select(index + 1)
      return
    }
    if (next) {
      choose(next)
      return
    }
    const remaining = blocks.find((o) => tasks(o, g).some((t) => !checked.has(t.id)))
    if (remaining) choose(remaining)
    else finish(true)
  }
  useEffect(() => {
    document.querySelector('dialog[open] .modal-body')?.scrollTo(0, 0)
  }, [index, finished])
  if (selected && view && route)
    return (
      <Sheets
        name={project.name}
        route={route}
        clocks={view.clocks}
        initial={b.floor}
        initialPart={selected}
        close={() => inspect('')}
      />
    )
  if (draw)
    return (
      <BlueprintDialog
        project={plan}
        solution={scope}
        initial={{ tier: g.config.tier, gap: g.config.gap }}
        onPlace={onPlace}
        onClose={() => blueprint(false)}
      />
    )
  if (finished)
    return (
      <Modal
        title="All blocks complete"
        onClose={onClose}
        actions={
          <Button className="primary" onClick={onClose}>
            Back to guide
          </Button>
        }
      >
        <p>
          Run the line long enough to fill the buffers, then check the outputs against these targets.
        </p>
        <Digits amounts={g.targets} />
        <p>Progress is saved in this browser. Review any block by selecting it in the guide.</p>
      </Modal>
    )
  const machine = step?.machine
  return (
    <Modal
      title={b.name}
      onClose={onClose}
      actions={
        <>
          <IconButton
            label="Previous instruction"
            disabled={order === 0 && index === 0}
            onClick={() => (index ? select(index - 1) : choose(blocks[order - 1]))}
          >
            <ArrowLeft />
          </IconButton>
          {isDone && (
            <Button
              onClick={() => {
                checked.delete(id)
                progress([...checked])
              }}
            >
              Undo check
            </Button>
          )}
          <Button className="primary" onClick={advance}>
            {!isDone && <Check />}
            {isDone ? 'Continue' : index === list.length - 1 ? 'Finish block' : 'Done, next'}
            <ArrowRight />
          </Button>
        </>
      }
    >
      <div className="between">
        <b>
          Block {order + 1} of {blocks.length}
        </b>
        <span>
          Step {index + 1} of {list.length}
        </span>
      </div>
      <div className="coach-progress">
        {list.map((t, i) => (
          <button
            type="button"
            key={t.id}
            title={'Step ' + (i + 1)}
            aria-label={'Step ' + (i + 1)}
            aria-pressed={index === i}
            className={checked.has(t.id) ? 'done' : ''}
            onClick={() => select(i)}
          />
        ))}
      </div>
      <p className="fine">
        {b.region === 'source'
          ? 'On site'
          : (g.active.sites > 1 ? 'Site ' + b.site + ' · ' : '') +
            (b.roof ? 'Open roof · F' : 'Floor ') +
            b.floor +
            ' · ' +
            fmt(g.active.floorHeights[b.floor - 1]) +
            ' m above base' +
            (g.active.fit
              ? ' · ' + g.config.pad!.width + ' × ' + g.config.pad!.depth + ' floor'
              : ' · ' + fmt(b.nx) + ' × ' + fmt(b.ny) + ' tiles')}
        {b.repeat > 1 &&
          (g.active.fit ? ' · Build ' : ' per copy · Build ') + fmt(b.repeat) + ' identical copies'}
      </p>
      <div className={view ? 'coach-with-map' : undefined}>
        <div>
          {step ? (
            <div className="coach-step">
              <div className="detail-top">
                <Picture id={machine ?? step.item} size="large" />
                <div>
                  <h3>
                    {machine
                      ? `Build ${fmt(step.count)} × ${nameOf(machine)}`
                      : 'Bring in ' + nameOf(step.item)}
                  </h3>
                  <p>{step.recipe?.name ?? nameOf(step.item)}</p>
                  {machine && (
                    <b>
                      {fmt(step.clock, 4)}% clock {step.count > 1 ? 'each' : ''}
                    </b>
                  )}
                </div>
              </div>
              {b.roof && <p className="fine">Keep the area above this machine open for exhaust.</p>}
              {step.clock > 0 && step.clock < 1 && (
                <p className="problem">Use 1% and intermittent operation for this average.</p>
              )}
              {!!(step.shards || step.slots) && (
                <p>
                  Install {fmt(step.shards)} power shards and {step.slots} Somersloops in total.
                </p>
              )}
              {b.region === 'source' && g.config.source === 'split' && g.shortage > 0 && (
                <p className="problem">
                  One node is short by {fmt(g.shortage)} /min. Choose the source adjustment in Compare
                  before building.
                </p>
              )}
              {Object.keys(step.inputs).length > 0 && (
                <>
                  <h4>Feed {step.count > 1 ? 'the group' : ''}</h4>
                  <Digits amounts={step.inputs} />
                </>
              )}
              <h4>Expect {step.count > 1 ? 'in total' : ''}</h4>
              <Digits amounts={step.outputs} />
              {step.count > 1 && (
                <p className="fine">
                  Each machine makes {fmt(step.rate / step.count, 4)} {nameOf(step.item)}{' '}
                  {unit(step.item)}.
                </p>
              )}
            </div>
          ) : (
            <>
              <div className="detail-top">
                <PackageCheck />
                <div>
                  <h3>Connect the outputs</h3>
                  <p>Combined flow for this block</p>
                </div>
              </div>
              {flows
                .filter((l) => l.from === b.id)
                .map((l, i) => (
                  <div key={i} className="guide-delivery">
                    <Picture id={l.item} size="tiny" />
                    <span>
                      <b>
                        {fmt(l.rate)} {nameOf(l.item)} {unit(l.item)}
                      </b>
                      <small>
                        To {blocks.find((t) => t.id === l.to)?.name} · {transferLabel(l)}
                      </small>
                    </span>
                  </div>
                ))}
              {g.config.source === 'split' &&
                b.region === 'source' &&
                flows.filter((l) => l.from === b.id).length > 1 && (
                  <p>
                    {flows.some((l) => l.from === b.id && l.sharedLift)
                      ? 'Send one combined feed up the shared lift. Make the split on the roof.'
                      : new Set(flows.filter((l) => l.from === b.id).map((l) => fmt(l.rate, 4))).size ===
                            1 && flows.filter((l) => l.from === b.id).length <= 3
                        ? 'Connect one splitter output to each branch. Keep all three branches clear for an even feed.'
                        : 'Unequal feeds need a ratio splitter or a manifold. On a manifold the buffers must fill before the rates settle.'}
                  </p>
                )}
              {flows.some((l) => l.from === b.id && l.via === 'truck') && (
                <p className="fine">
                  <Truck /> Allow {fmt(g.config.roundTrip)} min per round trip, including stops. Verify
                  fuel and station throughput.
                </p>
              )}
            </>
          )}
          {supplies.length > 0 && (
            <details className="route-list">
              <summary>Where the supplies come from</summary>
              {supplies.map((l, i) => (
                <p key={i}>
                  {fmt(l.rate)} {nameOf(l.item)} {unit(l.item)} from{' '}
                  {blocks.find((t) => t.id === l.from)?.name} · {transferLabel(l)}
                </p>
              ))}
            </details>
          )}
          {Object.keys(b.materials).length > 0 && (
            <details className="route-list">
              <summary>Machine costs {b.repeat > 1 ? 'per copy' : ''}</summary>
              <Digits amounts={b.materials} units={false} />
            </details>
          )}
          <div className="coach-links">
            {b.blueprint?.placed ? (
              <Button onClick={() => blueprint(true)}>
                <CircuitBoard />
                Blueprint
              </Button>
            ) : null}
            {plan && (
              <Button onClick={() => onPlan(plan)}>
                <Box />
                New plan
              </Button>
            )}
            {plan && b.blueprint?.placed ? (
              <Button
                onClick={() =>
                  onPlace({
                    project: plan,
                    module: 1,
                    options: { tier: g.config.tier, gap: g.config.gap },
                  })
                }
              >
                <MapPinned />
                Place
              </Button>
            ) : null}
          </div>
          {g.active.issues.length > 0 && <p className="problem">{g.active.issues[0]}</p>}
        </div>
        {view && <StepMap key={id} view={view} focus={focused} pick={focus} show={inspect} />}
      </div>
    </Modal>
  )
}
export function Compare({
  g,
  onClose,
  select,
  onPlan,
}: {
  g: Guide
  onClose: () => void
  select: (id: 'micro' | 'mega') => void
  onPlan: (p: Project) => void
}) {
  const { micro: m, mega: a } = g
  return (
    <Modal
      title="Micro vs mega"
      onClose={onClose}
      wide
      actions={
        <>
          <Button onClick={() => select('mega')} className={g.config.style === 'mega' ? 'primary' : ''}>
            <Factory />
            Mega factory
          </Button>
          <Button
            onClick={() => select('micro')}
            className={g.config.style === 'micro' ? 'primary' : ''}
          >
            Micro factories
          </Button>
        </>
      }
    >
      <div className="comparison">
        <div>
          <span>Same net targets</span>
          <b>Micro</b>
          <b>Mega</b>
        </div>
        {(m.fit || a.fit || m.fitProblem || a.fitProblem) && (
          <div>
            <span>
              {g.config.pad!.width} × {g.config.pad!.depth} fit
            </span>
            <b>{m.fit ? 'Fits' : 'No fit'}</b>
            <b>{a.fit ? 'Fits' : 'No fit'}</b>
          </div>
        )}
        {(
          [
            ['Machines', m.count, a.count],
            ['Build blocks', m.blocks.length, a.blocks.length],
            ['Average MW', m.power, a.power],
            ['Floor tiles', m.tiles, a.tiles],
            ['Est. ground m²', m.area, a.area],
            ['Floors', m.floors, a.floors],
            ['Sites', m.sites, a.sites],
            ['Transfers', m.flows.length, a.flows.length],
          ] as const
        ).map(([label, n, k]) => (
          <div key={label}>
            <span>{label}</span>
            <b>{fmt(n, 1)}</b>
            <b>{fmt(k, 1)}</b>
          </div>
        ))}
      </div>
      <p className="fine">
        Micro factories can have separate machines for the same step. The mega factory pools demand in
        one production area.{' '}
        {g.config.growth === 'up' && g.config.pad
          ? 'A fitted floor includes vertical transfer space. When a fit fails, the numbers are unconstrained estimates.'
          : 'Ground estimates use packed machine clearances and aisles, excluding resource sites, links and service space.'}
      </p>
      <h3>Net output targets</h3>
      <Digits amounts={g.targets} />
      <h3 className="section-spacer">Supply for this layout</h3>
      <Digits amounts={g.active.required} />
      {[...g.notes, ...g.active.issues].map((text, i) => (
        <p key={i} className="fine">
          {text}
        </p>
      ))}
      {g.single && (
        <Button className="full" onClick={() => onPlan(g.single!)}>
          <Box />
          Open as a new production plan
        </Button>
      )}
    </Modal>
  )
}
