import { useState } from 'react'
import { Box, ArrowRight, CheckCheck, Printer, TrainFront } from 'lucide-react'
import { Activity, CircuitBoard, PackageCheck, Sparkles } from 'lucide-react'
import { byName, fmt, items, nameOf, unit } from '../core/catalog'
import { fleet } from '../core/transport'
import { constructionSteps, type Route } from '../core/routing'
import type { Plan } from '../core/plan'
import type { Project } from '../core/project'
import { AmountInput, Button, CheckButton, Modal, Select } from '../components/UI'
import { Picture } from '../components/Picture'

export function Freight({ plan, item, onClose }: { plan: Plan; item: string; onClose: () => void }) {
  const [id, set] = useState(item),
    [minutes, setMinutes] = useState(10),
    [cars, setCars] = useState(2)
  const [rate, setRate] = useState(plan.totals[item])
  return (
    <Modal
      title="Transport estimate"
      onClose={onClose}
      actions={
        <Button className="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="form-grid">
        <label>
          Cargo
          <Select
            label="Cargo"
            value={id}
            options={Object.keys(plan.totals)
              .sort(byName)
              .map((i) => [i, nameOf(i)])}
            onChange={(v) => {
              set(v)
              setRate(plan.totals[v])
            }}
          />
        </label>
        <label>
          Rate ({unit(id)})
          <AmountInput
            label="Cargo rate"
            min={0.01}
            value={Number(rate.toFixed(4))}
            onChange={(n) => setRate(n!)}
            className="field"
          />
        </label>
        <label>
          Round trip (min)
          <AmountInput
            label="Round trip in minutes"
            min={0.1}
            max={10000}
            value={minutes}
            onChange={(v) => setMinutes(v!)}
            className="field"
          />
        </label>
        <label>
          Cars per train
          <AmountInput
            label="Cars per train"
            min={1}
            max={100}
            value={cars}
            onChange={(v) => setCars(Math.round(v!))}
            className="field"
          />
        </label>
      </div>
      <p>
        Include travel, docking and waiting time for a full trip. One car holds{' '}
        {items[id].fluid ? '2,400 m³' : `32 stacks of ${fmt(items[id].stack)}`}.
      </p>
      {fleet(id, rate, minutes, cars).map(([label, total]) => (
        <div key={label} className="metric">
          <span>{label}</span>
          <b>{fmt(total)}</b>
        </div>
      ))}
      <p className="fine">
        Minimum fleet at full loads and the same trip time. Check station throughput, fuel stops and
        traffic separately.
      </p>
    </Modal>
  )
}
export function BuildList({
  project,
  test,
  plan,
  edit,
  onSelect,
  onDesign,
  onOptimize,
  onCheck,
  route,
  showFloor,
}: {
  route?: Route
  showFloor: (n: number) => void
  test: () => void
  onDesign: () => void
  onOptimize: () => void
  onCheck: () => void
  project: Project
  plan: Plan
  edit: (p: Partial<Project>) => void
  onSelect: (id: string) => void
}) {
  const [freight, setFreight] = useState(false)
  const { decks, links } = route ? constructionSteps(route) : { decks: [], links: [] }
  const location = (id: string) => {
    const m = route?.machines.find((m) => m.item === id)
    return !m
      ? ''
      : m.id === 'mine'
        ? 'Outside · '
        : m.floor === route?.decks.length && m.floor > 1
          ? 'Roof F' + m.floor + ' · '
          : 'F' + m.floor + ' · '
  }
  const tasks = plan.steps.map((s) => ({
    id: s.item,
    title: s.machine ? `${fmt(s.count)} × ${nameOf(s.machine)}` : 'External input',
    picture: s.machine ?? s.item,
    detail:
      location(s.item) +
      `${s.recipe?.name ?? nameOf(s.item)}${s.machine ? ' · ' + fmt(s.clock, 4) + '% clock' : ''}`,
    amount: fmt(s.rate) + ' ' + unit(s.item),
    power: s.power,
  }))
  if (plan.counts.Build_FrackingSmasher_C)
    tasks.unshift({
      id: 'well',
      title: fmt(plan.counts.Build_FrackingSmasher_C) + ' × Resource Well Pressurizer',
      picture: 'Build_FrackingSmasher_C',
      detail: 'Shared across up to 12 gas extractors',
      amount: '',
      power: plan.counts.Build_FrackingSmasher_C * 150,
    })
  const ids = [...decks, ...tasks, ...links].map((s) => s.id),
    done = ids.filter((id) => project.checked.includes(id)).length
  const costs = Object.keys(plan.costs).sort(byName)
  const [slots, setSlots] = useState(24)
  const stacks = costs.reduce((n, id) => n + Math.ceil(plan.costs[id] / items[id].stack), 0)
  const toggle = (id: string) =>
    edit({
      checked: project.checked.includes(id)
        ? project.checked.filter((x) => x !== id)
        : [...project.checked, id],
    })
  const rows = (steps: typeof decks) =>
    steps.map((t) => (
      <div className="task" key={t.id}>
        <CheckButton checked={project.checked.includes(t.id)} onChange={() => toggle(t.id)}>
          <div className="task-description">
            <strong>{t.title}</strong>
            <small>{t.text}</small>
          </div>
          <div className="task-stats">
            <span>{t.quantity}</span>
          </div>
        </CheckButton>
        <button
          className="icon-button"
          title={'Show F' + t.floor + ' in 3D'}
          aria-label={'View ' + t.title + ' in 3D'}
          onClick={() => showFloor(t.floor)}
        >
          <Box />
        </button>
      </div>
    ))
  return (
    <section className="document surface build-sheet">
      <div className="doc-heading">
        <div>
          <h2>Build list</h2>
          <p>
            {project.name} · {fmt(project.rate)} {nameOf(project.product)} {unit(project.product)}
          </p>
        </div>
        <div className="row">
          <Button onClick={() => setFreight(true)}>
            <TrainFront /> Transport
          </Button>
          <Button title="Print build list" onClick={() => window.print()}>
            <Printer /> Print
          </Button>
        </div>
      </div>
      <div className="build-design row">
        <Button onClick={onDesign} className="primary">
          <CircuitBoard />
          Blueprint
        </Button>
        <Button onClick={onOptimize}>
          <Sparkles />
          Optimize
        </Button>
        <Button onClick={test}>
          <Activity />
          Stress test
        </Button>
        <Button onClick={onCheck}>
          <PackageCheck />
          Can I build this?
        </Button>
      </div>
      <div className="row between">
        <h3>
          {done} of {ids.length} steps complete
        </h3>
        <Button className="subtle" onClick={() => edit({ checked: done === ids.length ? [] : ids })}>
          <CheckCheck />
          {done === ids.length ? 'Reset steps' : 'Check all'}
        </Button>
      </div>
      <progress value={done} max={ids.length} />
      {route && (
        <>
          <h3 className="section-spacer">Build the decks</h3>
          <p>{route.tiles} foundations · Keep extractors at their resource sites.</p>
          {rows(decks)}
          <h3 className="section-spacer">Place the machines</h3>
        </>
      )}
      <div className="build-tasks">
        {tasks.map((t) => (
          <div className="task" key={t.id}>
            <CheckButton checked={project.checked.includes(t.id)} onChange={() => toggle(t.id)}>
              <Picture id={t.picture} size="machine" />
              <div className="task-description">
                <strong>{t.title}</strong>
                <small>{t.detail}</small>
              </div>
              <div className="task-stats">
                <span>{t.amount}</span>
                <small>{fmt(t.power, 2)} MW</small>
              </div>
            </CheckButton>
            {t.id !== 'well' && (
              <button
                className="icon-button"
                aria-label={'Inspect ' + nameOf(t.id)}
                onClick={() => onSelect(t.id)}
              >
                <ArrowRight />
              </button>
            )}
          </div>
        ))}
      </div>
      {route && (
        <>
          <h3 className="section-spacer">Connect the belts and lifts</h3>
          <p>
            {route.fittings.filter((f) => f.kind === 'splitter').length} splitters ·{' '}
            {route.fittings.filter((f) => f.kind === 'merger').length} mergers · ≈{' '}
            {fmt(route.beltMeters)} m of belts
          </p>
          {route.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
          {route.runs.some((l) => l.pipe) && (
            <p>{route.runs.filter((l) => l.pipe).length} vertical pipe runs. Check pump head lift.</p>
          )}
          {links.length > 0 && (
            <p className="fine">
              Distances are measured from the northwest foundation center. Negative east runs west.
            </p>
          )}
          {rows(links)}
        </>
      )}
      <h3 className="section-spacer">Construction materials</h3>
      <p>Machine costs only. Add foundations, power lines and logistics for your final layout.</p>
      <div className="materials">
        {costs.map((id) => (
          <div key={id} className="metric">
            <Picture id={id} size="tiny" />
            <span>{nameOf(id)}</span>
            <b>{fmt(plan.costs[id])}</b>
          </div>
        ))}
      </div>
      {(!!plan.shards || !!plan.sloops) && (
        <p>
          Also bring {fmt(plan.shards)} power shards and {fmt(plan.sloops)} Somersloops.
        </p>
      )}
      <div className="packing">
        <label className="row">
          Free inventory slots
          <AmountInput
            className="field"
            min={1}
            max={1000}
            label="Free inventory slots"
            value={slots}
            onChange={(n) => setSlots(Math.round(n!))}
          />
        </label>
        <b>
          {fmt(stacks)} material stacks · {fmt(Math.ceil(stacks / slots))} trip
          {Math.ceil(stacks / slots) === 1 ? '' : 's'}
        </b>
      </div>
      {Object.keys(plan.surplus).length > 0 && (
        <>
          <h3>Handle surplus</h3>
          <p>Route these outputs to storage, other machines or a suitable sink.</p>
          {Object.entries(plan.surplus).map(([id, rate]) => (
            <div className="metric" key={id}>
              <span>{nameOf(id)}</span>
              <b>
                {fmt(rate)} {unit(id)}
              </b>
            </div>
          ))}
        </>
      )}
      <label className="notes">
        Build notes
        <textarea
          value={project.notes}
          maxLength={16000}
          placeholder="Next time I’ll…"
          onChange={(e) => edit({ notes: e.target.value })}
        />
      </label>
      {freight && <Freight plan={plan} item={project.product} onClose={() => setFreight(false)} />}
    </section>
  )
}
