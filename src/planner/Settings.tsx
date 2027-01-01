import { useState } from 'react'
import { Check, ChevronRight, SlidersHorizontal, TriangleAlert } from 'lucide-react'
import {
  belts,
  byName,
  fmt,
  items,
  machines,
  nameOf,
  pipes,
  products,
  recipeOptions,
  unit,
  defaultRecipe,
} from '../core/catalog'
import { capacity, getRecipe, safePlan, type Plan } from '../core/plan'
import { MIN_RATE, type Project } from '../core/project'
import { Button, AmountInput, Modal, Tabs, SearchField, Select, Toggle } from '../components/UI'
import { Picture } from '../components/Picture'
import { Blocks, Settings2, Container } from 'lucide-react'

type Exit = { onClose: () => void }
export function ItemPicker({
  current,
  onSelect,
  onClose,
}: Exit & { current: string; onSelect: (id: string) => void }) {
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()
  const list = products.filter((id) => nameOf(id).toLowerCase().includes(term))
  const priority = [
    'Desc_IronPlateReinforced_C',
    'Desc_Rotor_C',
    'Desc_Motor_C',
    'Desc_ModularFrame_C',
    'Desc_Computer_C',
    'Desc_ComputerSuper_C',
  ]
  const sorted = term
    ? [...list].sort(
        (a, b) =>
          Number(nameOf(b).toLowerCase().startsWith(term)) -
          Number(nameOf(a).toLowerCase().startsWith(term)),
      )
    : [...priority, ...list.filter((k) => !priority.includes(k))]
  return (
    <Modal title="Output item" onClose={onClose}>
      <div
        className="picker"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement && sorted.length)
            onSelect(sorted[0])
        }}
      >
        <SearchField label="Search items…" value={query} onChange={setQuery} focus />
        <div className="picker-list">
          {sorted.map((id, i) => (
            <div key={id}>
              {!term && (i === 0 || i === priority.length) && (
                <h4>{!i ? 'Common outputs' : 'All other items'}</h4>
              )}
              <button className="pick-row" onClick={() => onSelect(id)} aria-pressed={current === id}>
                <Picture id={id} />
                <span>{nameOf(id)}</span>
                {id === current ? <Check /> : <ChevronRight />}
              </button>
            </div>
          ))}
          {!sorted.length && <p className="empty">No item matches “{query}”.</p>}
        </div>
      </div>
    </Modal>
  )
}

export type ConfigTab = 'General' | 'Recipes' | 'Supply'
const tabs = [
  ['General', 'General', Settings2],
  ['Recipes', 'Recipes', Blocks],
  ['Supply', 'Supply', Container],
] as const
const tiers = (list: number[], unit: string) =>
  list.map((v, i) => [i + 1, `Mk.${i + 1}  ·  ${fmt(v)} ${unit}`] as const)
type ConfigProps = Exit & {
  unlocks?: string[]
  current: Project
  edit: (p: Partial<Project>) => void
  initial?: ConfigTab
}
function without<T>(value: Record<string, T>, id: string) {
  const copy = { ...value }
  delete copy[id]
  return copy
}
export function Settings({ current, edit, onClose, unlocks, initial = 'General' }: ConfigProps) {
  const [draft, set] = useState(current),
    [tab, setTab] = useState<ConfigTab>(initial)
  const merge = (change: Partial<Project>) => set((last) => ({ ...last, ...change }))
  const { plan, error } = safePlan(draft)
  const numeric = (key: 'miner' | 'clock' | 'belt' | 'pipe' | 'purity') => (value: string) =>
    merge({ [key]: Number(value) })
  const allItems = [
    ...new Set([
      draft.product,
      ...(plan?.steps.map((s) => s.item).reverse() ?? []),
      ...Object.keys(draft.overrides),
    ]),
  ]
  return (
    <Modal
      title="Plan settings"
      onClose={onClose}
      wide
      actions={
        <>
          {plan && (
            <span className="settings-total">
              {fmt(plan.count)} machines · {fmt(plan.power, 1)} MW
            </span>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button
            className="primary"
            disabled={!plan}
            onClick={() => {
              edit(draft)
              onClose()
            }}
          >
            Apply changes
          </Button>
        </>
      }
    >
      <Tabs
        value={tab}
        tabs={tabs}
        onChange={setTab}
        label="Settings category"
        className="config-tabs"
      />
      <div className="config-body">
        {tab === 'General' && (
          <>
            <div className="form-grid">
              <label>
                Miner tier
                <Select
                  label="Miner tier"
                  value={draft.miner}
                  onChange={numeric('miner')}
                  options={[
                    [1, 'Miner Mk.1'],
                    [2, 'Miner Mk.2'],
                    [3, 'Miner Mk.3'],
                  ]}
                />
              </label>
              <label>
                Node purity
                <Select
                  label="Node purity"
                  value={draft.purity}
                  onChange={numeric('purity')}
                  options={[
                    [0.5, 'Impure · 50%'],
                    [1, 'Normal · 100%'],
                    [2, 'Pure · 200%'],
                  ]}
                />
              </label>
              <label>
                Conveyor belt
                <Select
                  label="Conveyor belt"
                  value={draft.belt}
                  onChange={numeric('belt')}
                  options={tiers(belts, '/min')}
                />
              </label>
              <label>
                Pipeline
                <Select
                  label="Pipeline"
                  value={draft.pipe}
                  onChange={numeric('pipe')}
                  options={tiers(pipes, 'm³/min')}
                />
              </label>
              <label>
                Max clock speed
                <Select
                  label="Max clock speed"
                  options={[25, 50, 75, 100, 125, 150, 175, 200, 225, 250].map((n) => [n, n + '%'])}
                  value={draft.clock}
                  onChange={numeric('clock')}
                />
              </label>
              <label>
                Power budget (MW)
                <AmountInput
                  className="field"
                  label="Power budget"
                  placeholder="Unlimited"
                  value={draft.power}
                  onChange={(power) => merge({ power })}
                />
              </label>
            </div>
            <p className="explain">
              Machines share work evenly up to the clock limit. Node purity applies to mines, oil and
              gas. The budget checks average power, including extraction.
            </p>
            <button className="setting-link" onClick={() => setTab('Recipes')}>
              Choose alternate recipes and Somersloops <ChevronRight />
            </button>
            <button className="setting-link" onClick={() => setTab('Supply')}>
              Set raw input limits and parallel lines <ChevronRight />
            </button>
          </>
        )}
        {tab === 'Recipes' && (
          <>
            <div className="row between">
              <h3>Production methods</h3>
              <Button className="subtle" onClick={() => merge({ overrides: {}, amplified: [] })}>
                Reset recipes
              </Button>
            </div>
            {unlocks && (
              <p className="fine">
                Alternates marked “missing” weren’t found in the open save. You can still plan ahead with
                them.
              </p>
            )}
            <p>
              Pick a recipe for each part, or bring it in from another factory. An amplified machine uses
              all of its Somersloop slots.
            </p>
            {allItems.map((id) => {
              const list = recipeOptions.get(id) ?? []
              const first = defaultRecipe(id),
                chosen = getRecipe(draft, id)
              const choices: [string, string][] = [
                ['', first?.name ?? (items[id].resource ? 'Extraction' : 'External input')],
              ]
              list
                .filter((r) => r !== first)
                .forEach((r) =>
                  choices.push([
                    r.id,
                    r.name +
                      (unlocks && r.name.startsWith('Alternate: ') && !unlocks.includes(r.id)
                        ? ' · missing'
                        : '') +
                      (list.filter((s) => s.name === r.name).length > 1
                        ? ' · ' + nameOf(r.machine)
                        : ''),
                  ]),
                )
              if ((first || items[id].resource) && id !== current.product)
                choices.push(['external', 'External input'])
              const amp = chosen ? machines[chosen.machine]?.slots : 0
              const selected = draft.amplified.includes(id)
              if (choices.length === 1 && !amp) return null
              return (
                <div key={id} className="recipe-field">
                  <div className="row between">
                    <span className="row">
                      <Picture id={id} size="tiny" />
                      {nameOf(id)}
                    </span>
                    {!!amp && (
                      <Toggle
                        value={selected}
                        onChange={(on) =>
                          merge({
                            amplified: on
                              ? [...draft.amplified, id]
                              : draft.amplified.filter((k) => k !== id),
                          })
                        }
                      >
                        Amplify ×2
                      </Toggle>
                    )}
                  </div>
                  <Select
                    value={draft.overrides[id] ?? ''}
                    options={choices}
                    label={nameOf(id) + ' recipe'}
                    onChange={(value) =>
                      merge({
                        overrides: value
                          ? { ...draft.overrides, [id]: value }
                          : without(draft.overrides, id),
                      })
                    }
                  />
                </div>
              )
            })}
          </>
        )}
        {tab === 'Supply' && plan && (
          <>
            <div className="row between">
              <h3>Available inputs</h3>
              <Button className="subtle" onClick={() => merge({ limits: {}, lanes: {} })}>
                Reset supply
              </Button>
            </div>
            <p>Enter the most you can provide per minute. Leave blank for unlimited supply.</p>
            {Object.entries(plan.required).map(([id, n]) => (
              <div key={id} className="config-row">
                <Picture id={id} size="small" />
                <div>
                  {nameOf(id)}
                  <small>
                    Needs {fmt(n)} {unit(id)}
                  </small>
                </div>
                <AmountInput
                  label={nameOf(id) + ' limit'}
                  placeholder="Unlimited"
                  value={draft.limits[id] ?? null}
                  className="field"
                  onChange={(value) =>
                    merge({
                      limits:
                        value === null ? without(draft.limits, id) : { ...draft.limits, [id]: value },
                    })
                  }
                />
              </div>
            ))}
            <h3 className="section-spacer">Parallel belts and pipes</h3>
            <p>
              By default each item shares one main line. Splitting a line increases total capacity. Each
              machine port still has its own limit.
            </p>
            {Object.keys(plan.totals)
              .sort(byName)
              .map((id) => (
                <div key={id} className="config-row">
                  <Picture id={id} />
                  <div>
                    {nameOf(id)}
                    <small>
                      {fmt(plan.totals[id])} of {fmt(capacity(draft, id))} {unit(id)}
                    </small>
                  </div>
                  <AmountInput
                    className="field"
                    label={nameOf(id) + ' lines'}
                    value={draft.lanes[id] ?? 1}
                    min={1}
                    max={1e9}
                    onChange={(v) => merge({ lanes: { ...draft.lanes, [id]: Math.round(v ?? 1) } })}
                  />
                </div>
              ))}
          </>
        )}
        {error && (
          <div className="problem" role="alert">
            {error} <button onClick={() => setTab('Recipes')}>Check recipes</button>
          </div>
        )}
        {plan && plan.issues.length > 0 && (
          <div className="problem">
            <TriangleAlert />
            {plan.issues[0].message}
          </div>
        )}
      </div>
    </Modal>
  )
}
export function Diagnostics({
  plan,
  current,
  test,
  edit,
  onClose,
  configure,
}: ConfigProps & { test: () => void; plan: Plan; configure: (tab: ConfigTab) => void }) {
  const { issues, possible, imports, surplus } = plan
  const lines = issues.filter((i) => i.kind === 'line')
  const lower = Math.floor(possible * 100) / 100
  return (
    <Modal
      title="Capacity check"
      onClose={onClose}
      actions={
        <>
          <Button onClick={() => configure('Supply')}>
            <SlidersHorizontal /> Supply
          </Button>
          <Button className="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="result">
        <span>{issues.length ? 'Estimated ceiling' : 'Planned output'}</span>
        <strong>
          {fmt(possible)} {unit(current.product)}
        </strong>
      </div>
      <p>
        {nameOf(current.product)} · target {fmt(current.rate)} {unit(current.product)}
      </p>
      {issues.length === 0 ? (
        <p>
          Selected belts, pipes and supply limits can support this target. This check assumes even
          distribution and steady production.
        </p>
      ) : (
        <>
          {issues.map((i) => (
            <div key={i.kind + i.item} className="finding">
              <div className="row">
                <TriangleAlert />
                <strong>
                  {i.kind === 'power' ? 'Power' : nameOf(i.item)} ·{' '}
                  {i.kind === 'line'
                    ? 'main line'
                    : i.kind === 'port'
                      ? 'machine port'
                      : i.kind === 'source'
                        ? 'supply'
                        : 'budget'}
                </strong>
              </div>
              <p>
                Needs {fmt(i.need)} of {fmt(i.have)} {i.item ? unit(i.item) : 'MW'}. {i.message}
              </p>
            </div>
          ))}
          {lines.length > 0 && (
            <Button
              onClick={() => {
                const lanes = { ...current.lanes }
                for (const i of lines)
                  lanes[i.item] = Math.ceil(i.need / (i.have / (lanes[i.item] ?? 1)) - 1e-8)
                edit({ lanes })
              }}
            >
              Add parallel lines
            </Button>
          )}
          {lower >= MIN_RATE && lower < current.rate && (
            <Button className="adjust-rate" onClick={() => edit({ rate: lower })}>
              Try {fmt(lower)} {unit(current.product)}
            </Button>
          )}
          <p className="fine">
            The estimate scales the current plan to its tightest limit. Changing the target recalculates
            machine counts and clock speeds.
          </p>
        </>
      )}
      <button className="setting-link" onClick={test}>
        Stress test <ChevronRight />
      </button>
      <button className="setting-link" onClick={() => configure('General')}>
        Belts, pipes and power <ChevronRight />
      </button>
      {imports.length > 0 && <p>Provide these items externally: {imports.map(nameOf).join(', ')}.</p>}
      {Object.keys(surplus).length > 0 && (
        <>
          <h3 className="section-spacer">Surplus to route</h3>
          <p>Use or store the extra outputs to keep production moving.</p>
          {Object.entries(surplus).map(([id, v]) => (
            <div key={id} className="row between">
              <span>{nameOf(id)}</span>
              <b>
                {fmt(v)} {unit(id)}
              </b>
            </div>
          ))}
        </>
      )}
      <h3 className="section-spacer">Power</h3>
      <p>
        Average {fmt(plan.power, 1)} MW · peak {fmt(plan.peak, 1)} MW.{' '}
        {current.power === null ? 'No power budget set.' : ''}
      </p>
      <p className="fine">
        Checks use the chosen recipes and transport assumptions. Startup delays, storage, routing and
        actual resource locations can affect the result in game.
      </p>
    </Modal>
  )
}
