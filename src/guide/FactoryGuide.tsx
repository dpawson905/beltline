import { useMemo, useState } from 'react'
import {
  ArrowRight,
  Box,
  Building2,
  Check,
  Factory,
  Layers,
  Plus,
  Scale,
  Share2,
  SlidersHorizontal,
  TriangleAlert,
} from 'lucide-react'
import { Button, IconButton, Select, Sidebar, Tabs, Toggle } from '../components/UI'
import { Picture } from '../components/Picture'
import { useDeck } from '../core/useDeck'
import { type Project } from '../core/project'
import { fmt, nameOf, unit } from '../core/catalog'
import { guideRouteSettings, START_GUIDE, type GuideSettings } from '../core/guideConfig'
import { equalSplit, guide, mines, nodeRate, preset, splitProducts } from '../core/guide'
import { supportsIronRoute } from '../core/routing'
import type { SiteRequest } from '../world/Siting'
import { guideDrawing } from '../core/guideRoute'
import DeckPreview from './DeckPreview'
import { Diagram } from './Diagram'
import { Choice, Expansion, GuideOptions, Qty, type Patch } from './Controls'
import { Coach, Compare } from './Coach'
import { completed } from '../core/progress'

const sourceTabs = [
  ['split', 'Split a node', Share2],
  ['plan', 'Current plan', Layers],
] as const
const styles = [
  ['micro', 'Micro factories', Factory],
  ['mega', 'Mega factory', Building2],
] as const
type Props = {
  project: Project
  edit: (p: Partial<Project>) => void
  onPlan: (p: Project) => void
  onPlace: (s: SiteRequest) => void
  openCurrent: (p: Partial<Project>) => void
}
export default function FactoryGuide({ project, edit, onPlan, onPlace, openCurrent }: Props) {
  const config = useMemo(
    () => project.guide ?? { ...START_GUIDE, smoke: project.route?.smoke ?? START_GUIDE.smoke },
    [project.guide, project.route],
  )
  const [expanded, expand] = useState(false)
  const [modal, show] = useState<'compare' | 'settings' | 'add' | 'goals' | null>(null)
  const [focus, choose] = useState('')
  const [problem, warn] = useState('')
  const [original, editOriginal] = useState(false)
  const result = useMemo(() => {
    try {
      return { value: guide(project, config) }
    } catch (e) {
      return { error: (e as Error).message }
    }
  }, [config, project])
  const g = result.value
  const [previewFloor, chooseDeck] = useDeck(project, 'guide')
  const showPreview = (open: boolean) => chooseDeck(open ? 0 : -1)
  const drawing = useMemo(() => {
    if (!g || config.growth !== 'up') return {}
    try {
      return { value: guideDrawing(project, g) }
    } catch (e) {
      return { error: (e as Error).message }
    }
  }, [g, project, config.growth])
  const close = () => {
    show(null)
    choose('')
  }
  const apply: Patch = (values) => {
    const next = { ...config, ...values }
    if (JSON.stringify(next) === JSON.stringify(config)) return
    const keepChecks = Object.keys(values).every((id) =>
      ['style', 'bridge', 'distribution', 'floorHeight'].includes(id),
    )
    edit({ guide: { ...next, done: keepChecks ? config.done : [] } })
    warn('')
  }
  const split = config.source === 'split'
  const capacity = nodeRate(config)
  const changeNode = (patch: Partial<GuideSettings>) => {
    const next = { ...config, ...patch }
    const rate = nodeRate(next)
    const sum = config.branches.reduce((n, b) => n + b.rate, 0)
    apply({
      ...patch,
      ...(patch.purity !== undefined ? { nodeId: undefined } : {}),
      branches: sum
        ? config.branches.map((b) => ({ ...b, rate: (b.rate * rate) / sum }))
        : equalSplit(config.branches, rate),
      reserve: {},
    })
  }
  const options = useMemo(() => splitProducts(config.resource), [config.resource])
  const next = options.find((id) => ![...config.branches, ...config.goals].some((b) => b.item === id))
  const done = g ? completed(g) : new Set<string>()
  const blocks = g?.active.blocks ?? []
  const active = blocks.find((b) => b.id === focus)
  const first = blocks.find((b) => !done.has(b.id))
  const action = (id: string) => {
    expand(false)
    choose(id)
  }
  const hasGoals = !!config.goals.length
  function newPlan() {
    if (!g?.single) return
    const route =
      supportsIronRoute(g.combined) || config.growth === 'up'
        ? { ...guideRouteSettings(config, project.route), stack: config.growth === 'up' }
        : undefined
    if (!split && !hasGoals) openCurrent({ route })
    else onPlan({ ...g.single, route })
  }
  if (previewFloor >= 0 && g && drawing.value)
    return (
      <DeckPreview
        view={previewFloor}
        change={chooseDeck}
        apply={apply}
        project={project}
        drawing={drawing.value}
        g={g}
        back={() => showPreview(false)}
        select={(id) => {
          showPreview(false)
          action(id)
        }}
        onPlace={(blueprint) =>
          onPlace(
            blueprint
              ? { project, blueprint }
              : { project: { ...project, guide: config }, fromGuide: true },
          )
        }
      />
    )
  return (
    <>
      <Sidebar
        title="Factory guide"
        expanded={expanded}
        setExpanded={expand}
        className="guide-sidebar"
        actions={
          <IconButton label="Guide settings" onClick={() => show('settings')}>
            <SlidersHorizontal />
          </IconButton>
        }
        preview={
          <Tabs
            tabs={sourceTabs}
            label="Guide source"
            value={config.source}
            onChange={(source) => {
              if (source !== config.source) {
                const other =
                  project.otherGuide?.source === source
                    ? project.otherGuide
                    : { ...START_GUIDE, source, smoke: config.smoke }
                edit({ guide: other, otherGuide: config })
                warn('')
              }
            }}
            className="config-tabs guide-tabs"
          />
        }
      >
        {split ? (
          <>
            <div className="node-source">
              <label>Resource</label>
              <div className="field">
                <Choice
                  label="Resource"
                  current={config.resource}
                  options={mines}
                  update={(resource) => {
                    try {
                      apply(preset(config, resource))
                    } catch (e) {
                      warn((e as Error).message)
                    }
                  }}
                />
              </div>
              <div className="row">
                <Select
                  label="Miner"
                  value={config.miner}
                  options={[
                    [1, 'Miner Mk.1'],
                    [2, 'Miner Mk.2'],
                    [3, 'Miner Mk.3'],
                  ]}
                  onChange={(v) => changeNode({ miner: +v })}
                />
                <Select
                  label="Purity"
                  value={config.purity}
                  options={[
                    [0.5, 'Impure'],
                    [1, 'Normal'],
                    [2, 'Pure'],
                  ]}
                  onChange={(v) => changeNode({ purity: +v })}
                />
              </div>
              <div className="supply-rate">
                <b>{fmt(capacity)}</b>{' '}
                {config.resource === 'Desc_OreIron_C' || config.resource === 'Desc_OreCopper_C'
                  ? 'ore'
                  : 'units'}
                /min
              </div>
              {config.nodeId && (
                <small className="node-hint">Map node selected · Place on map to return</small>
              )}
            </div>
            <section className="plan-section">
              {hasGoals && g && (
                <>
                  <h2>
                    Ore per branch <small>Before → After</small>
                  </h2>
                  {g.branches.map((b) => (
                    <div key={b.item} className="branch-delta">
                      <Picture id={b.item} size="tiny" />
                      <span>{nameOf(b.item)}</span>
                      <small>{fmt(b.raw)}</small>
                      <ArrowRight />
                      <b>{fmt(b.needed)}</b>
                    </div>
                  ))}
                  <button className="edit-original" onClick={() => editOriginal(!original)}>
                    {original ? 'Hide original split' : 'Edit original split'}
                  </button>
                </>
              )}
              {(!hasGoals || original || !g) && (
                <>
                  <h2>
                    {hasGoals ? 'Original branches' : 'Branches'}
                    <IconButton
                      label="Add branch"
                      disabled={!next || config.branches.length >= 8}
                      onClick={() => {
                        if (next)
                          apply({
                            branches: equalSplit(
                              [...config.branches, { item: next, rate: 0 }],
                              capacity,
                            ),
                            reserve: {},
                          })
                      }}
                    >
                      <Plus />
                    </IconButton>
                  </h2>
                  {config.branches.map((b, i) => (
                    <div className="branch-input row" key={i}>
                      <Choice
                        label={'Branch ' + (i + 1)}
                        current={b.item}
                        options={options.filter(
                          (id) =>
                            id === b.item ||
                            ![...config.branches, ...config.goals].some((k) => k.item === id),
                        )}
                        remove={config.branches.length > 1}
                        update={(item) =>
                          apply({
                            branches: item
                              ? config.branches.with(i, { ...b, item })
                              : config.branches.filter((_, j) => i !== j),
                            reserve: {},
                          })
                        }
                      />
                      <Qty
                        label={'Ore for ' + nameOf(b.item)}
                        value={b.rate}
                        set={(rate) => apply({ branches: config.branches.with(i, { ...b, rate }) })}
                      />
                    </div>
                  ))}
                  {(Math.abs((g?.allocated ?? 0) - capacity) > 0.0001 ||
                    config.branches.some((b) => Math.abs(b.rate - config.branches[0].rate) > 0.001)) && (
                    <Button
                      className="full"
                      onClick={() => apply({ branches: equalSplit(config.branches, capacity) })}
                    >
                      Split {fmt(capacity)} evenly
                    </Button>
                  )}
                </>
              )}
              {(g?.canShare || config.shared) && (
                <Toggle value={config.shared} onChange={(shared) => apply({ shared, style: 'micro' })}>
                  Share smelters
                </Toggle>
              )}
            </section>
          </>
        ) : (
          <>
            <div className="from-plan">
              <Picture id={project.product} size="large" />
              <h2>{nameOf(project.product)}</h2>
              <p>
                {fmt(project.rate)} {unit(project.product)} · {project.name}
              </p>
            </div>
            {g && (
              <section className="plan-section">
                <h2>{config.style === 'micro' ? 'Micro factories' : 'Mega factory'}</h2>
                <div className="metric">
                  Build blocks<b>{blocks.length}</b>
                </div>
                <div className="metric">
                  Machines<b>{fmt(g.active.count)}</b>
                </div>
                <div className="metric">
                  Power<b>{fmt(g.active.power, 1)} MW</b>
                </div>
                <div className="metric">
                  {drawing.value ? 'Deck footprint' : 'Estimated footprint'}
                  <b>{fmt(drawing.value?.route.footprint ?? g.active.area)} m²</b>
                </div>
              </section>
            )}
          </>
        )}
        {hasGoals && (
          <section className="plan-section">
            <h2>Expansion</h2>
            {config.goals.map((b) => (
              <button type="button" key={b.item} className="metric" onClick={() => show('goals')}>
                <Picture id={b.item} size="tiny" />
                {nameOf(b.item)}
                <b>{fmt(b.rate)}/min</b>
              </button>
            ))}
            {split && g && (
              <div className="metric">
                Revised supply
                <b>
                  {fmt(g.request)} / {fmt(g.capacity)}
                </b>
              </div>
            )}
            <Button className="full" onClick={() => show('goals')}>
              Edit expansion
            </Button>
          </section>
        )}
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
        <div className={'add-product' + (drawing.value ? ' with-decks' : '')}>
          <Button className="full" disabled={config.goals.length >= 8} onClick={() => show('add')}>
            <Plus />
            Add next product
          </Button>
          {split && !hasGoals && config.growth === 'out' && (
            <Button className="full" onClick={() => apply({ growth: 'up' })}>
              <Layers />
              Build up
            </Button>
          )}
          {(!split || hasGoals || config.growth !== 'out') && (
            <>
              {config.growth !== 'up' && (
                <Button className="full" onClick={() => apply({ growth: 'up' })}>
                  <Layers />
                  Build up
                </Button>
              )}
              {!drawing.value && (
                <Button className="full" onClick={() => show('settings')}>
                  Grow {config.growth === 'remote' ? 'off-site' : config.growth} · Settings
                </Button>
              )}
              {drawing.value && (
                <Button className="full primary" onClick={() => showPreview(true)}>
                  <Box />
                  View 3D floors
                </Button>
              )}
              {drawing.error && <p role="status">{drawing.error}</p>}
              {g?.single && (
                <Button className={'full' + (drawing.value ? '' : ' primary')} onClick={newPlan}>
                  <Box />
                  {drawing.value && (!split || g.active.count === g.combined.count)
                    ? 'Open in planner'
                    : supportsIronRoute(g.combined)
                      ? config.growth === 'remote' ||
                        g.micro.count !== g.mega.count ||
                        (config.growth === 'up' && g.active.floors !== 3)
                        ? 'See single-site layout'
                        : 'View floors & belts'
                      : 'Open in planner'}
                </Button>
              )}
            </>
          )}
        </div>
      </Sidebar>
      <Tabs
        className="surface view-tabs"
        tabs={styles}
        label="Factory style"
        value={config.style}
        onChange={(style) => {
          apply({ style })
          expand(false)
        }}
      />
      <button
        type="button"
        className="compare-button surface"
        disabled={!g}
        onClick={() => show('compare')}
      >
        <Scale />
        Compare
      </button>
      {g ? (
        <>
          <Diagram
            guide={g}
            preview={drawing.value ? () => showPreview(true) : undefined}
            select={(b) => action(b.id)}
            completed={done}
          />
          {(g.active.issues.length > 0 || g.shortage > 0) && (
            <button
              type="button"
              className="guide-alert surface"
              onClick={() => show(g.active.fitProblem ? 'settings' : hasGoals ? 'goals' : 'compare')}
            >
              <TriangleAlert />
              {g.active.fitProblem
                ? 'Adjust footprint'
                : g.shortage > 0
                  ? split
                    ? fmt(g.shortage) + ' ' + nameOf(config.resource) + '/min short'
                    : 'Scale up by ' + fmt(g.shortage) + '/min'
                  : 'Check capacity'}
              <ArrowRight />
            </button>
          )}
          <div className="surface guide-progress">
            <b>
              {done.size} of {blocks.length} built
            </b>
            <progress value={done.size} max={blocks.length} aria-label="Blocks complete" />
            <Button className="primary" onClick={() => action((first ?? blocks[0]).id)}>
              {first
                ? done.size || config.done.length
                  ? 'Continue building'
                  : 'Start building'
                : 'Review build'}
              {first ? <ArrowRight /> : <Check />}
            </Button>
          </div>
          {modal === 'compare' && (
            <Compare
              g={g}
              onClose={close}
              onPlan={onPlan}
              select={(style) => {
                apply({ style })
                close()
              }}
            />
          )}
          {active && (
            <Coach
              key={active.id}
              g={g}
              route={drawing.value?.route}
              project={project}
              block={active}
              progress={(done) => edit({ guide: { ...config, done } })}
              choose={(b) => action(b.id)}
              onPlan={onPlan}
              onPlace={onPlace}
              onClose={close}
            />
          )}
        </>
      ) : (
        <div className="surface loading">
          <p>{result.error}</p>
          <Button onClick={() => apply(START_GUIDE)}>Restore iron example</Button>
        </div>
      )}
      {modal === 'settings' && (
        <GuideOptions project={project} config={config} apply={apply} close={close} />
      )}
      {(modal === 'add' || modal === 'goals') && (
        <Expansion add={modal === 'add'} project={project} config={config} apply={apply} close={close} />
      )}
    </>
  )
}
