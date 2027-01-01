import { lazy, Suspense, useState, useMemo } from 'react'
import {
  Box,
  ChevronDown,
  ChevronRight,
  GitFork,
  Blocks,
  X,
  ListChecks,
  Minus,
  Plus,
  SlidersHorizontal,
  TrainFront,
  Zap,
} from 'lucide-react'
import { fmt, nameOf, unit, byName, machines, type Amounts } from '../core/catalog'
import type { Plan, Step } from '../core/plan'
import { useDeck } from '../core/useDeck'
import { type Project, MAX_RATE, MIN_RATE } from '../core/project'
import type { SiteRequest } from '../world/Siting'
import { type Arrangement } from '../core/routing'
import {
  padSettings,
  currentStack,
  plannerRoute,
  stackedSettings,
  standardRouting,
} from '../core/plannerRoute'
import { FloorControls, Routing, StackedRouting } from './Routing'
import { routeLayout } from '../scene/routeLayout'
import { flatLayout } from '../scene/flatLayout'
import { AmountInput, Button, IconButton, Modal, Sidebar, Tabs } from '../components/UI'
import { Picture } from '../components/Picture'
import { ItemPicker, Settings, Diagnostics, type ConfigTab } from './Settings'
import { BlueprintDialog } from './BlueprintDialog'
import { OptimizeDialog } from './OptimizeDialog'
import { StressTest } from './StressTest'
import { BuildList, Freight } from './BuildList'
import { CanBuild, type PartsRequest } from './CanBuild'
import type { LiveSupply } from '../inventory/useSupply'

const FactoryView = lazy(() => import('../components/FactoryView'))
const Flow = lazy(() => import('./Flow'))
const tabs = [
  ['model', '3D layout', Box],
  ['flow', 'Flow', GitFork],
  ['build', 'Build list', ListChecks],
] as const

type Props = {
  unlocks?: string[]
  live?: LiveSupply
  onAddParts: (r: PartsRequest) => void
  onPlace: (s: SiteRequest) => void
  project: Project
  plan: Plan
  edit: (p: Partial<Project>) => void
  onBuild: () => void
  onTour: () => void
}
type View = 'model' | 'flow' | 'build'
type Window =
  | 'parts'
  | 'stress'
  | 'blueprint'
  | 'optimize'
  | 'route'
  | 'picker'
  | 'diagnostics'
  | 'freight'
  | 'machine'
  | 'step'
  | ConfigTab
  | null
function Rates({ data, title }: { data: Amounts; title: string }) {
  const list = Object.entries(data)
  return list.length ? (
    <section className="rates">
      <h3>{title}</h3>
      {list.map(([id, v]) => (
        <div className="metric" key={id}>
          <Picture id={id} size="tiny" />
          <span>{nameOf(id)}</span>
          <b>
            {fmt(v, 3)} {unit(id)}
          </b>
        </div>
      ))}
    </section>
  ) : null
}
function StepInfo({
  step,
  plan,
  onClose,
  onConfigure,
  onTransport,
  onSelect,
}: {
  step: Step
  plan: Plan
  onClose: () => void
  onConfigure: () => void
  onTransport: () => void
  onSelect: (id: string) => void
}) {
  const name = step.machine ? nameOf(step.machine) : 'External input'
  const recipe = step.recipe
  const destinations = plan.flows.filter((f) => f.from === step.item)
  const problems = plan.issues.filter((i) => i.item === step.item)
  return (
    <Modal
      title={nameOf(step.item)}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onTransport}>
            <TrainFront /> Transport
          </Button>
          <Button className="primary" onClick={onConfigure}>
            Edit recipe
          </Button>
        </>
      }
    >
      <div className="detail-top">
        <Picture id={step.machine ?? step.item} size="large" />
        <div>
          <h3>
            {step.count > 0 ? fmt(step.count) + ' × ' : ''}
            {name}
          </h3>
          {step.count > 0 && (
            <p>
              {fmt(step.clock, 4)}% clock · {fmt(step.power, 2)} MW
            </p>
          )}
        </div>
      </div>
      {recipe && (
        <p>
          {recipe.name} · {fmt(recipe.seconds)} s per cycle at 100%. Each machine makes{' '}
          {fmt(step.rate / step.count, 4)} {unit(step.item)} at this clock speed.
        </p>
      )}
      {step.clock > 0 && step.clock < 1 && (
        <p>Below the 1% clock minimum. Use 1% and intermittent operation for this average rate.</p>
      )}
      {!!(step.shards || step.slots) && (
        <p>
          Bring {fmt(step.shards)} power shards and {fmt(step.slots)} Somersloops for this step.
        </p>
      )}
      {problems.map((i) => (
        <p className="problem" key={i.kind}>
          {i.message}
        </p>
      ))}
      <Rates title="Inputs" data={step.inputs} />
      <Rates title="Outputs" data={step.outputs} />
      {destinations.length > 0 && (
        <section className="rates">
          <h3>Feeds</h3>
          {destinations.map((f, i) => (
            <button className="setting-link" key={i} onClick={() => onSelect(f.to)}>
              {nameOf(f.to)}
              <span>
                {fmt(f.rate)} {unit(f.item)}
              </span>
            </button>
          ))}
        </section>
      )}
    </Modal>
  )
}
export function Planner({
  project: p,
  plan,
  edit,
  onPlace,
  unlocks,
  live,
  onAddParts,
  onBuild,
  onTour,
}: Props) {
  const [fresh, setFresh] = useState(() => {
    try {
      return !localStorage.getItem('beltline.welcomed')
    } catch {
      return false
    }
  })
  const welcomed = () => {
    setFresh(false)
    try {
      localStorage.setItem('beltline.welcomed', '1')
    } catch {
      /* Session only */
    }
  }
  const [view, setView] = useState<View>('model')
  const [dialog, show] = useState<Window>(null)
  const [selected, setSelected] = useState<string | null>(null),
    [machine, setMachine] = useState<string>('')
  const [expanded, setExpanded] = useState(false)
  const [floor, selectFloor] = useDeck(p, 'planner')
  const [spread, setSpread] = useState(false)
  const canRoute = standardRouting(p, plan)
  const { route, general, error: stackError } = useMemo(() => plannerRoute(p, plan), [p, plan])
  const SettingsDialog = canRoute ? Routing : StackedRouting
  function applyLayout(route?: Arrangement) {
    edit({ route })
    selectFloor(0)
    close()
  }
  function footprint(route: Arrangement, limit: boolean, moreFloors?: number) {
    const key = p.guide?.source === 'split' ? 'otherGuide' : 'guide'
    const guide = {
      ...p[key],
      ...(limit ? padSettings(p, route, moreFloors) : { ...currentStack(p, route), pad: undefined }),
      done: [],
    }
    edit({
      [key]: guide,
      route: { ...route, stack: true },
      checked: p.checked.filter((id) => !id.startsWith('structure-')),
    })
    selectFloor(0)
    close()
  }
  function placeLayout(route: Arrangement) {
    const project = { ...p, route }
    edit({ route })
    selectFloor(0)
    close()
    if (canRoute) onPlace({ project })
    else onPlace({ project: { ...project, guide: currentStack(p, route) }, fromGuide: true })
  }
  const activeFloor = route?.decks.some((d) => d.floor === floor) ? floor : 0
  const scene = useMemo(
    () => (route ? routeLayout(route, p.belt, activeFloor) : flatLayout(plan, p.belt)),
    [plan, p.product, p.belt, route, activeFloor],
  )
  const step = plan.steps.find((s) => s.item === selected)
  const issues = plan.issues
  const level = issues.length ? 'bad' : Object.keys(plan.surplus).length ? 'warn' : 'good'
  const statusText = issues.length
    ? `${issues.length} limit${issues.length > 1 ? 's' : ''}`
    : level === 'warn'
      ? 'Surplus'
      : 'Balanced'
  const close = () => {
    show(null)
    setSelected(null)
  }
  const inspect = (id: string | null) => {
    setSelected(id)
    show(id ? 'step' : null)
  }
  const selectMachine = (id: string) => {
    const steps = plan.steps.filter((s) => s.machine === id)
    if (steps.length === 1) inspect(steps[0].item)
    else {
      setMachine(id)
      show('machine')
    }
  }
  const setOutput = (id: string) => {
    const overrides = { ...p.overrides }
    if (overrides[id] === 'external') delete overrides[id]
    edit({ product: id, overrides })
    close()
    setExpanded(false)
  }
  const setRate = (n: number) => {
    const rate = Math.min(MAX_RATE, Math.max(MIN_RATE, Number(n.toFixed(5))))
    if (rate !== p.rate) edit({ rate })
  }
  const total = Object.keys(plan.required).length + Object.keys(plan.counts).length
  const preview = (
    <div className="plan-inputs">
      {fresh && (
        <div className="welcome">
          <button
            type="button"
            onClick={() => {
              welcomed()
              onTour()
            }}
          >
            <b>New here?</b> Show me around
          </button>
          <IconButton label="Hide this tip" onClick={welcomed}>
            <X />
          </IconButton>
        </div>
      )}
      <div className="input-group">
        <label id="output">Output item</label>
        <button
          className="field product"
          type="button"
          aria-haspopup="dialog"
          aria-label={'Output item, ' + nameOf(p.product)}
          onClick={() => show('picker')}
        >
          <Picture id={p.product} size="product" />
          <span title={nameOf(p.product)}>{nameOf(p.product)}</span>
          <ChevronDown />
        </button>
      </div>
      <div className="input-group">
        <label>Target rate</label>
        <div className="field stepper">
          <IconButton
            label="Decrease target rate"
            disabled={p.rate <= MIN_RATE}
            onClick={() => setRate(p.rate - 1)}
          >
            <Minus />
          </IconButton>
          <AmountInput
            label="Target rate"
            min={MIN_RATE}
            max={MAX_RATE}
            value={p.rate}
            onChange={(n) => setRate(n!)}
            suffix={unit(p.product)}
          />
          <IconButton
            label="Increase target rate"
            disabled={p.rate >= MAX_RATE}
            onClick={() => setRate(p.rate + 1)}
          >
            <Plus />
          </IconButton>
        </div>
      </div>
      <button
        type="button"
        className={'balance ' + level}
        title="Power and capacity checks"
        onClick={() => show('diagnostics')}
      >
        <i className={'signal ' + level} />
        <b>{statusText}</b>
        <span>
          {issues.length
            ? `can make ${fmt(plan.possible)} ${unit(p.product)}`
            : level === 'warn'
              ? 'some parts are left over'
              : 'everything fits'}
        </span>
        <ChevronRight />
      </button>
    </div>
  )
  return (
    <>
      <Sidebar
        title="Production plan"
        expanded={expanded}
        setExpanded={setExpanded}
        preview={preview}
        className={'planner-sidebar' + (total > 5 ? ' dense' : '')}
        actions={
          <IconButton label="Plan settings" onClick={() => show('General')}>
            <SlidersHorizontal />
          </IconButton>
        }
      >
        {Object.keys(plan.required).length > 0 && (
          <section className="plan-section">
            <h2>Raw inputs</h2>
            {Object.keys(plan.required)
              .sort(byName)
              .map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => show('Supply')}
                  className="summary-row resource"
                  title="Set supply limits"
                >
                  <Picture id={id} />
                  <span>{nameOf(id)}</span>
                  <b className={plan.required[id] > (p.limits[id] ?? Infinity) ? 'danger' : ''}>
                    {fmt(plan.required[id])}
                    <span> {unit(id)}</span>
                  </b>
                </button>
              ))}
          </section>
        )}
        <section className="plan-section">
          <h2>
            Machines <span>{fmt(plan.count)}</span>
          </h2>
          {Object.entries(plan.counts).map(([id, n]) => (
            <button
              key={id}
              type="button"
              onClick={() => selectMachine(id)}
              className="summary-row equipment"
              title={'Inspect ' + nameOf(id)}
            >
              <Picture id={id} size="machine" />
              <span>{nameOf(id)}</span>
              <b>{fmt(n)}</b>
            </button>
          ))}
        </section>
        <button
          className="power"
          type="button"
          onClick={() => show('diagnostics')}
          title="Power and capacity checks"
        >
          <Zap />
          <span>Power</span>
          <b>{fmt(plan.power, 1)} MW</b>
        </button>
        <Button className="full build-yourself" onClick={onBuild}>
          <Blocks /> Build it yourself
        </Button>
      </Sidebar>
      <Tabs
        label="Planner view"
        className="surface view-tabs"
        value={view}
        tabs={tabs}
        onChange={(v) => {
          setView(v)
          setExpanded(false)
        }}
      />
      {view === 'model' && (
        <FloorControls
          spread={spread}
          toggleSpread={() => setSpread((v) => !v)}
          belt={p.belt}
          route={route}
          floor={activeFloor}
          change={selectFloor}
          open={() => show('route')}
          stacked={!!p.route?.stack}
          general={!!general}
          error={stackError}
          toggle={() => applyLayout(p.route?.stack ? undefined : stackedSettings(p))}
        />
      )}
      {dialog === 'route' && (
        <SettingsDialog
          project={p}
          plan={plan}
          onFootprint={footprint}
          onClose={close}
          onPlace={placeLayout}
          onApply={applyLayout}
        />
      )}
      <Suspense fallback={<div className="loading">Opening plan…</div>}>
        {view === 'model' ? (
          <FactoryView
            layout={scene}
            spread={!!route && !activeFloor && spread}
            route={route}
            floor={activeFloor}
            showFloor={selectFloor}
            share={{ project: p, view: 'planner' }}
            name={p.name}
            onPick={inspect}
            selected={selected}
            onFallback={() => setView('flow')}
          />
        ) : view === 'flow' ? (
          <Flow plan={plan} onSelect={inspect} target={p.product} />
        ) : (
          <BuildList
            test={() => show('stress')}
            route={route}
            showFloor={(n) => {
              selectFloor(n)
              setView('model')
            }}
            onDesign={() => show('blueprint')}
            onOptimize={() => show('optimize')}
            onCheck={() => show('parts')}
            project={p}
            plan={plan}
            edit={edit}
            onSelect={inspect}
          />
        )}
      </Suspense>
      {dialog === 'blueprint' && (
        <BlueprintDialog route={route} project={p} solution={plan} onClose={close} onPlace={onPlace} />
      )}
      {dialog === 'parts' && (
        <CanBuild
          project={p}
          plan={plan}
          route={route}
          live={live}
          onAdd={(r) => {
            close()
            onAddParts(r)
          }}
          onClose={close}
        />
      )}
      {dialog === 'optimize' && (
        <OptimizeDialog
          unlocks={unlocks}
          project={p}
          solution={plan}
          onClose={close}
          onApply={(v) => {
            edit(v)
            close()
          }}
        />
      )}
      {dialog === 'picker' && <ItemPicker current={p.product} onSelect={setOutput} onClose={close} />}
      {dialog === 'stress' && (
        <StressTest current={p} plan={plan} configure={() => show('General')} onClose={close} />
      )}
      {dialog === 'diagnostics' && (
        <Diagnostics
          test={() => show('stress')}
          current={p}
          plan={plan}
          edit={edit}
          configure={show}
          onClose={close}
        />
      )}
      {dialog === 'step' && step && (
        <StepInfo
          key={step.item}
          step={step}
          plan={plan}
          onClose={close}
          onSelect={inspect}
          onConfigure={() => show(step.recipe ? 'Recipes' : 'Supply')}
          onTransport={() => show('freight')}
        />
      )}
      {dialog === 'freight' && <Freight plan={plan} item={selected ?? p.product} onClose={close} />}
      {dialog === 'machine' && (
        <Modal title={nameOf(machine)} onClose={close}>
          {plan.steps
            .filter((s) => s.machine === machine)
            .map((s) => (
              <button key={s.item} className="pick-row" onClick={() => inspect(s.item)}>
                <Picture id={s.item} />
                <span>
                  {nameOf(s.item)}
                  <small>
                    {s.count} × {fmt(s.clock, 4)}%
                  </small>
                </span>
                <b>
                  {fmt(s.rate)} {unit(s.item)}
                </b>
              </button>
            ))}
          {machine === 'Build_FrackingSmasher_C' && (
            <p>
              Allow for one pressurizer per resource well, serving up to 12 gas extractors. Check the
              satellite count on site.
            </p>
          )}
          <h3 className="section-spacer">Materials per machine</h3>
          {Object.entries(machines[machine].cost).map(([id, n]) => (
            <div className="metric" key={id}>
              <span>{nameOf(id)}</span>
              <b>{n}</b>
            </div>
          ))}
        </Modal>
      )}
      {(dialog === 'General' || dialog === 'Supply' || dialog === 'Recipes') && (
        <Settings unlocks={unlocks} current={p} edit={edit} onClose={close} initial={dialog} />
      )}
    </>
  )
}
