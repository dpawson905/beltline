import { useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { AmountInput, Button, Modal, Select } from '../components/UI'
import { Picture } from '../components/Picture'
import { fmt, nameOf, unit, byName } from '../core/catalog'
import type { Plan } from '../core/plan'
import type { Project } from '../core/project'
import { stress, stressNote, type Shock } from '../core/stress'

export function StressTest({
  plan: p,
  current: s,
  onClose,
  configure,
}: {
  plan: Plan
  current: Project
  onClose: () => void
  configure: () => void
}) {
  const groups = p.steps.filter((t) => t.count)
  const materials = Object.keys(p.totals).sort(byName)
  const [step, select] = useState(
    groups.find((t) => t.count > 1 && t.clock < s.clock - 1e-6)?.item ?? groups[0]?.item ?? '',
  )
  const [count, setCount] = useState(1)
  const [id, material] = useState('')
  const [available, setRate] = useState(0)
  const [ceiling, clock] = useState(s.clock)
  const [budget, setBudget] = useState<number | null>(s.power)
  const [minutes, duration] = useState(10)
  const group = groups.find((t) => t.item === step)
  const fault: Shock = {
    offline: group ? { item: step, count } : undefined,
    delivery: id ? { item: id, available } : undefined,
  }
  const { current, recovered, changes } = stress(p, { ...s, power: budget }, fault, ceiling)
  const display = (rate: number) => fmt(rate, 3) + ' ' + unit(s.product)
  const gain = recovered.rate > current.rate + 0.0001
  const main = changes[0]
  const summary = recovered.constraints[0]?.reason
  const next =
    recovered.rate <= 0.00001
      ? group && count === group.count
        ? 'Restart one ' +
          nameOf(group.machine!) +
          ' on ' +
          nameOf(group.item) +
          ' or bring that item in from another site.'
        : 'Restore the missing supply or power before tuning clocks.'
      : main && main.after > main.before
        ? `Set ${fmt(main.active)} × ${nameOf(main.machine)} on ${nameOf(main.item)} to ${fmt(main.after, 4)}%.`
        : gain
          ? 'Reduce clocks across the line to make better use of the power budget.'
          : current.shortfall
            ? 'More clock speed alone cannot recover this loss.'
            : 'This setup can sustain the target.'
  return (
    <Modal
      title="Stress test"
      onClose={onClose}
      actions={
        <>
          <Button onClick={configure}>
            <SlidersHorizontal />
            Plan settings
          </Button>
          <Button className="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="detail-top stress-title">
        <Picture id={s.product} size="product" />
        <div>
          <h3>{nameOf(s.product)}</h3>
          <small>
            {display(s.rate)} target · {fmt(p.count)} installed {p.count === 1 ? 'machine' : 'machines'}
          </small>
        </div>
      </div>
      <div className="form-grid stress-form">
        <label>
          Stop machines on
          <Select
            label="Offline production step"
            value={step}
            options={[['', 'None'], ...groups.map((t) => [t.item, nameOf(t.item)] as const)]}
            onChange={(v) => {
              select(v)
              setCount(1)
            }}
          />
        </label>
        {group ? (
          <label>
            Offline out of {fmt(group.count)}
            <AmountInput
              label="Machines offline"
              className="field"
              value={count}
              min={1}
              max={group.count}
              onChange={(n) => setCount(Math.round(n!))}
              step="1"
            />
          </label>
        ) : (
          <div />
        )}
        <label>
          Limit delivery
          <Select
            label="Limit delivery"
            value={id}
            options={[['', 'None'], ...materials.map((i) => [i, nameOf(i)] as const)]}
            onChange={(v) => {
              material(v)
              setRate(v ? Number((p.totals[v] / 2).toFixed(5)) : 0)
            }}
          />
        </label>
        {id ? (
          <label>
            Available ({unit(id)})
            <AmountInput
              label="Available delivery"
              className="field"
              value={available}
              onChange={(v) => setRate(v!)}
            />
          </label>
        ) : (
          <div />
        )}
        <label>
          Average power (MW)
          <AmountInput
            label="Test power"
            className="field"
            value={budget}
            placeholder="Unlimited"
            onChange={setBudget}
          />
        </label>
        <label>
          Recovery clock limit
          <AmountInput
            label="Recovery clock limit"
            className="field"
            value={ceiling}
            min={s.clock}
            max={250}
            suffix="%"
            onChange={(n) => clock(n!)}
          />
        </label>
      </div>
      <section className={'stress-chart' + (current.shortfall ? ' limited' : '')}>
        {(
          [
            ['Existing clocks', current],
            ['Retuned', recovered],
          ] as const
        ).map(([label, a]) => (
          <div key={label}>
            <div className="row between">
              <span>{label}</span>
              <strong>{display(a.rate)}</strong>
            </div>
            <progress max={1} value={a.load} aria-label={label} />
          </div>
        ))}
      </section>
      <div className="stress-action">
        <strong>{next}</strong>
        {summary && <small>{summary}</small>}
      </div>
      <div className="metric">
        Retuned · {fmt(recovered.mw, 1)} MW
        <b>
          {fmt(recovered.shards)} {recovered.shards === 1 ? 'shard' : 'shards'} total
        </b>
      </div>
      {!!changes.length && (
        <details className="stress-tuning">
          <summary>
            Review {changes.length} clock {changes.length === 1 ? 'change' : 'changes'}
          </summary>
          {changes.map((t) => (
            <div className="metric" key={t.item}>
              <span>
                {fmt(t.active)} × {nameOf(t.item)}
              </span>
              <b>
                {fmt(t.before, 3)} → {fmt(t.after, 3)}%
              </b>
            </div>
          ))}
        </details>
      )}
      {current.shortfall > 0 && (
        <div className="reserve-stock">
          <label>
            Outage (min)
            <AmountInput
              label="Outage in minutes"
              className="field"
              value={minutes}
              min={0.1}
              max={1440}
              onChange={(n) => duration(n!)}
            />
          </label>
          <p>
            At existing clocks, hold{' '}
            <strong>
              {fmt(Math.ceil(current.shortfall * minutes - 1e-7))}{' '}
              {unit(s.product) === '/min' ? 'units' : 'm³'}
            </strong>{' '}
            of finished output to cover this gap.
          </p>
        </div>
      )}
      <p className="fine">This test leaves the plan unchanged. {stressNote}</p>
    </Modal>
  )
}
