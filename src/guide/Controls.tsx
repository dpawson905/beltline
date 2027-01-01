import { useMemo, useState } from 'react'
import { ArrowRight, ArrowRightLeft, ChevronDown, Layers, Plus, RotateCcw, Truck, X } from 'lucide-react'
import { DEFAULT_ITEM, fmt, nameOf, products, unit, items } from '../core/catalog'
import { smokeOptions, type SmokeRule } from '../core/roof'
import { type GuideSettings, type Goal, START_GUIDE } from '../core/guideConfig'
import { guide, type Guide } from '../core/guide'
import { type Project } from '../core/project'
import { Picture } from '../components/Picture'
import { Button, IconButton, Modal, Select, Toggle, AmountInput, Tabs } from '../components/UI'
import { Footprint } from './Footprint'
import { padSizes } from '../planner/BlueprintDialog'

export type Patch = (v: Partial<GuideSettings>) => void
export function Choice({
  label,
  current,
  options,
  update,
  remove = false,
}: {
  label: string
  current: string
  options: string[]
  update: (id: string) => void
  remove?: boolean
}) {
  return (
    <div className="guide-choice">
      <Picture id={current} />
      <select aria-label={label} value={current} onChange={(e) => update(e.target.value)}>
        {options.map((id) => (
          <option key={id} value={id}>
            {nameOf(id)}
          </option>
        ))}
        {remove && <option value="">Remove branch</option>}
      </select>
      <ChevronDown />
    </div>
  )
}
export function Qty({
  label,
  value,
  set,
  min = 0,
  max = 100000,
  suffix,
}: {
  label: string
  value: number
  set: (n: number) => void
  min?: number
  max?: number
  suffix?: string
}) {
  return (
    <div className="field guide-qty">
      <AmountInput
        label={label}
        value={Number(value.toFixed(5))}
        min={min}
        max={max}
        onChange={(n) => set(n!)}
        suffix={suffix}
      />
    </div>
  )
}
const growthModes = [
  ['out', 'Out', ArrowRightLeft],
  ['up', 'Up', Layers],
  ['remote', 'Off-site', Truck],
] as const
export function Growth({ s, update, g }: { s: GuideSettings; update: Patch; g?: Guide }) {
  return (
    <>
      <h3>Where should it grow?</h3>
      <Tabs
        className="guide-tabs config-tabs"
        label="Expansion direction"
        value={s.growth}
        onChange={(growth) => update({ growth, style: growth === 'remote' ? 'micro' : s.style })}
        tabs={growthModes}
      />
      {s.growth === 'up' && (
        <>
          <div className="metric">
            Maximum floors
            <Select
              label="Maximum floors"
              value={s.floorLimit}
              options={Array.from({ length: 23 }, (_, i) => [i + 2, String(i + 2)])}
              onChange={(n) => update({ floorLimit: +n })}
            />
          </div>
          <div className="metric">
            Floor spacing
            <Select
              label="Floor spacing"
              value={s.floorHeight ?? 0}
              options={[
                [0, 'Auto'],
                [12, '12 m'],
                [16, '16 m'],
                [20, '20 m'],
                [24, '24 m'],
              ]}
              onChange={(n) => update({ floorHeight: +n || undefined })}
            />
          </div>
          <div className="metric">
            Open roof
            <Select
              label="Open roof"
              value={s.smoke}
              options={smokeOptions}
              onChange={(smoke) => update({ smoke: smoke as SmokeRule })}
            />
          </div>
          <p className="fine">
            Smelters, foundries, refineries, manufacturers and packagers go on top. Include brief puffs
            to put constructors and converters there too.
          </p>
          <Footprint s={s} update={update} layout={g?.active} />
        </>
      )}
      {s.growth === 'remote' && (
        <>
          <div className="metric">
            Distance between sites
            <Qty
              label="Distance between sites"
              suffix="m"
              min={1}
              max={50000}
              value={s.distance}
              set={(distance) => update({ distance })}
            />
          </div>
          <div className="metric">
            Transport
            <Select
              label="Transport method"
              value={s.transfer}
              options={[
                ['auto', 'By distance'],
                ['belt', 'Belts'],
                ['truck', 'Trucks'],
              ]}
              onChange={(v) => update({ transfer: v as GuideSettings['transfer'] })}
            />
          </div>
          {s.transfer === 'auto' && (
            <div className="metric">
              Use trucks from
              <Qty
                label="Use trucks from"
                min={1}
                max={50000}
                value={s.threshold}
                set={(threshold) => update({ threshold })}
                suffix="m"
              />
            </div>
          )}
          {s.transfer !== 'belt' && (
            <div className="metric">
              Round trip with stops
              <Qty
                label="Truck round trip"
                min={0.1}
                max={10000}
                value={s.roundTrip}
                set={(roundTrip) => update({ roundTrip })}
                suffix="min"
              />
            </div>
          )}
          <p className="fine">
            The distance cutoff is your preference. Truck counts use full stacks. Fluids stay in pipes.
          </p>
        </>
      )}
    </>
  )
}
export function GuideOptions({
  config,
  apply,
  close,
  project,
}: {
  project: Project
  config: GuideSettings
  apply: Patch
  close: () => void
}) {
  const [s, draft] = useState(config)
  const update: Patch = (v) => draft({ ...s, ...v })
  const preview = useMemo(() => {
    if (s.growth !== 'up' || !s.pad) return {}
    try {
      return { g: guide(project, s) }
    } catch (e) {
      return { error: (e as Error).message }
    }
  }, [project, s])
  return (
    <Modal
      title="Guide settings"
      onClose={close}
      actions={
        <>
          <Button
            onClick={() =>
              draft({
                ...START_GUIDE,
                nodeId: undefined,
                pad: undefined,
                localBelts: undefined,
                distribution: undefined,
                floorHeight: undefined,
                bridge: undefined,
              })
            }
          >
            <RotateCcw />
            Reset
          </Button>
          <Button
            className="primary"
            disabled={!!(preview.g?.active.fitProblem || preview.error)}
            onClick={() => {
              apply(s)
              close()
            }}
          >
            Apply settings
          </Button>
        </>
      }
    >
      <div className="guide-fields">
        <Growth s={s} update={update} g={preview.g} />
        {preview.error && <p className="error">{preview.error}</p>}
        <h3 className="section-spacer">Micro factories</h3>
        <div className="metric">
          Machines per block
          <Select
            label="Machines per block"
            value={s.maxMachines}
            options={Array.from({ length: 32 }, (_, i) => [i + 1, String(i + 1)])}
            onChange={(n) => update({ maxMachines: +n })}
          />
        </div>
        <div className="metric">
          Blueprint Designer
          <Select
            value={s.tier}
            label="Guide Blueprint Designer"
            options={padSizes()}
            onChange={(v) => update({ tier: +v })}
          />
        </div>
        <div className="metric">
          Aisle
          <Qty label="Guide aisle" max={8} suffix="m" value={s.gap} set={(gap) => update({ gap })} />
        </div>
        <p>
          Matching blocks are grouped as repeat builds. Source machines stay on their nodes. Changing the
          layout resets guide checks.
        </p>
      </div>
    </Modal>
  )
}
const nextSuggestions = [
  DEFAULT_ITEM,
  'Desc_ModularFrame_C',
  'Desc_Rotor_C',
  'Desc_SpaceElevatorPart_1_C',
  'Desc_Motor_C',
  'Desc_Computer_C',
]
export function nextGoal(ids: string[]): Goal {
  const item = [...nextSuggestions, ...products].find(
    (k) => !ids.includes(k) && products.includes(k) && !items[k].resource,
  )!
  return { item, rate: item === DEFAULT_ITEM ? 5 : item === 'Desc_ModularFrame_C' ? 2 : 1 }
}
export function Expansion({
  project,
  config,
  apply,
  close,
  add,
}: {
  project: Project
  config: GuideSettings
  apply: Patch
  close: () => void
  add: boolean
}) {
  const ids = config.source === 'plan' ? [project.product] : config.branches.map((g) => g.item)
  const addAfter = (s: GuideSettings) => ({
    ...s,
    goals: [...s.goals, nextGoal([...ids, ...s.goals.map((g) => g.item)])],
  })
  const [s, update] = useState(() => (add ? addAfter(config) : config))
  const patch: Patch = (v) => update({ ...s, ...v })
  const { g, error } = useMemo(() => {
    try {
      return { g: guide(project, s) }
    } catch (e) {
      return { error: (e as Error).message }
    }
  }, [project, s])
  const available = products.filter((k) => !ids.includes(k) && !items[k].resource)
  function set(i: number, goal: Goal) {
    patch({ goals: s.goals.with(i, goal) })
  }
  return (
    <Modal
      title={add ? 'Add next product' : 'Expansion plan'}
      onClose={close}
      wide
      actions={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            className="primary"
            disabled={!!error || (!!s.goals.length && !!g?.active.fitProblem)}
            onClick={() => {
              apply(s)
              close()
            }}
          >
            Update guide <ArrowRight />
          </Button>
        </>
      }
    >
      <div className="guide-fields">
        <h3>New outputs per minute</h3>
        {s.goals.map((goal, i) => (
          <div className="branch-input row" key={i}>
            <Choice
              label={'Next product ' + (i + 1)}
              current={goal.item}
              options={available.filter((k) => !s.goals.some((b, j) => b.item === k && i !== j))}
              update={(item) => set(i, { ...goal, item })}
            />
            <Qty
              label={'Next rate ' + (i + 1)}
              min={0.01}
              value={goal.rate}
              set={(rate) => set(i, { ...goal, rate })}
            />
            <IconButton
              label={'Remove ' + nameOf(goal.item)}
              onClick={() => patch({ goals: s.goals.filter((_, j) => i !== j), reserve: {} })}
            >
              <X />
            </IconButton>
          </div>
        ))}
        <Button disabled={s.goals.length >= 8} onClick={() => update(addAfter(s))}>
          <Plus />
          Another product
        </Button>
        {error && <p className="error">{error}</p>}
        {g && !!s.goals.length && (
          <>
            <GrowthSummary g={g} />
            <div className="guide-reserve">
              <h3>Keep for storage each minute</h3>
              {g.branches.map((b) => (
                <div className="metric" key={b.item}>
                  <Picture id={b.item} size="tiny" />
                  {nameOf(b.item)}
                  <Qty
                    label={'Keep ' + nameOf(b.item)}
                    value={b.keep}
                    max={1e9}
                    set={(value) => patch({ reserve: { ...g.reserved, [b.item]: value } })}
                  />
                </div>
              ))}
              <Toggle value={s.rebalance} onChange={(rebalance) => patch({ rebalance })}>
                Rebalance existing lines
              </Toggle>
              <div className="coach-links">
                <Button
                  onClick={() =>
                    patch({ rebalance: true, reserve: Object.fromEntries(ids.map((k) => [k, 0])) })
                  }
                >
                  Use all for expansion
                </Button>
                <Button onClick={() => patch({ reserve: {} })}>Restore reserves</Button>
              </div>
            </div>
            <Growth s={s} update={patch} g={g} />
          </>
        )}
        {!s.goals.length && (
          <p>Update the guide to remove the expansion and return to the initial supply.</p>
        )}
      </div>
    </Modal>
  )
}
function GrowthSummary({ g }: { g: Guide }) {
  const split = g.config.source === 'split'
  const first = g.config.goals[0]
  const supplies = g.branches.filter((b) => b.consumed > 0.000001)
  return (
    <div className="capacity-readout">
      <b>
        {supplies.length
          ? g.fraction < 0.99999
            ? nameOf(g.limiting!) + ' is the bottleneck'
            : 'Current lines cover the new target'
          : 'Build a new supply chain'}
      </b>
      {g.fraction < 0.99999 && (
        <p>
          With the current split and reserves, make {fmt(g.fraction * first.rate, 3)} of{' '}
          {fmt(first.rate)} {nameOf(first.item)} {unit(first.item)}
          {g.config.goals.length > 1 ? ' at the same relative rates' : ''}.
        </p>
      )}
      {supplies.map((b) => (
        <div className="between" key={b.item}>
          <span>{nameOf(b.item)}</span>
          <b>
            {fmt(b.available)} available · {fmt(b.consumed)} needed
          </b>
        </div>
      ))}
      {split && (
        <>
          <p>New split in {nameOf(g.config.resource)} per minute</p>
          {g.branches.map((b) => (
            <div className="between" key={b.item}>
              <span>{nameOf(b.item)}</span>
              <b>
                {fmt(b.raw)} → {fmt(b.needed)}
              </b>
            </div>
          ))}
          <div className="between final-rate">
            <b>New supply</b>
            <b className={g.shortage ? 'danger' : ''}>
              {fmt(g.request)} / {fmt(g.capacity)}{' '}
              {g.shortage ? ' · ' + fmt(g.shortage) + ' short' : ' · fits'}
            </b>
          </div>
        </>
      )}
      {!split && (
        <p>
          New upstream target · {fmt(g.request)} {nameOf(g.branches[0].item)} /min
        </p>
      )}
    </div>
  )
}
