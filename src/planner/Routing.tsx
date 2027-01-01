import { useMemo, useState } from 'react'
import { junctions } from '../core/connections'
import { guide } from '../core/guide'
import { plannerRoute, stackedSettings, currentStack, padSettings } from '../core/plannerRoute'
import {
  Map as MapIcon,
  MapPinned,
  ArrowRightLeft,
  ArrowUpFromLine,
  Box,
  UnfoldVertical,
  FoldVertical,
  ChevronDown,
  Download,
  GitFork,
  Layers3,
  Route as RouteIcon,
} from 'lucide-react'
import { type Plan } from '../core/plan'
import { DEFAULT_ITEM, fmt, nameOf } from '../core/catalog'
import { type Project } from '../core/project'
import { smokeOptions, type SmokeRule } from '../core/roof'
import { ROUTING, type Arrangement, type Route, ironRoute, routeNotes } from '../core/routing'
import { saveText } from '../core/export'
import { Button, Modal, Select, Toggle } from '../components/UI'
import { Sheets } from '../components/Sheets'
import { sheetClocks } from '../core/sheet'
import { Picture } from '../components/Picture'

export function FloorControls({
  route,
  spread,
  toggleSpread,
  belt,
  floor,
  change,
  open,
  stacked,
  toggle,
  general,
  error,
}: {
  route?: Route
  spread: boolean
  toggleSpread: () => void
  belt: number
  floor: number
  change: (n: number) => void
  open: () => void
  stacked: boolean
  toggle: () => void
  general?: boolean
  error?: string
}) {
  const selected = route?.decks.find((d) => d.floor === floor)
  return (
    <div className="floor-tools">
      <div className="surface route-switcher">
        <div className="deck-choice" role="group" aria-label="Layout">
          <button
            type="button"
            className="route-button"
            aria-pressed={!stacked}
            title="Lay everything out on one floor"
            onClick={() => stacked && toggle()}
          >
            One floor
          </button>
          <button
            type="button"
            className="route-button"
            aria-pressed={stacked}
            title={stacked ? 'Return to one floor' : 'Stack production on open floors'}
            onClick={toggle}
          >
            <Layers3 />
            Stacked
          </button>
        </div>
        <button type="button" className="route-button" onClick={open}>
          Floors & belts <ChevronDown />
        </button>
      </div>
      {error && (
        <button type="button" className="surface stack-problem" onClick={open}>
          {error}
        </button>
      )}
      {route && (
        <div className="surface floor-chooser">
          {route.decks.length > 5 ? (
            <Select
              label="Visible floor"
              value={floor}
              onChange={(value) => change(Number(value))}
              options={[
                [0, 'All floors'],
                ...route.decks.map((d) => [d.floor, 'F' + d.floor + ' · ' + d.name] as const),
              ]}
            />
          ) : route.decks.length > 1 ? (
            <div className="floor-buttons" role="group" aria-label="Visible floor">
              <button type="button" onClick={() => change(0)} aria-pressed={!floor}>
                All
              </button>
              {route.decks.map((d) => (
                <button
                  type="button"
                  key={d.floor}
                  aria-pressed={d.floor === floor}
                  aria-label={'Floor ' + d.floor + ' · ' + d.name}
                  title={d.name}
                  onClick={() => change(d.floor)}
                >
                  F{d.floor}
                </button>
              ))}
            </div>
          ) : null}
          <div className="floor-summary">
            <small>
              {selected?.name ??
                route.decks.length +
                  (route.decks.length > 1 ? ' floors' : ' floor') +
                  ' · ' +
                  route.lifts.length +
                  (route.lifts.length === 1 ? ' lift' : ' lifts')}
            </small>
            {!selected && route.decks.length > 1 && (
              <button
                type="button"
                className="spacing-control"
                title={
                  spread ? 'Return to actual floor spacing' : 'Increase spacing for inspection only'
                }
                aria-pressed={spread}
                onClick={toggleSpread}
              >
                {spread ? <FoldVertical /> : <UnfoldVertical />}Spread floors
              </button>
            )}
          </div>
          {route.minTier > belt && <small className="danger">Main belt needs Mk.{route.minTier}</small>}
          {general && <small className="transfer-note">Connect local belts in game</small>}
        </div>
      )}
    </div>
  )
}
type RoutingProps = {
  onFootprint: (settings: Arrangement, limit: boolean, moreFloors?: number) => void
  onPlace: (a: Arrangement) => void
  project: Project
  plan: Plan
  onClose: () => void
  onApply: (r?: Arrangement) => void
}
export function StackedRouting({ project, plan, onClose, onPlace, onApply, onFootprint }: RoutingProps) {
  const [draft, set] = useState(() => stackedSettings(project))
  const [sheets, draw] = useState(false)
  const { route, general, rows, error, recommendedFloors } = useMemo(
    () => plannerRoute(project, plan, draft),
    [project, plan, draft],
  )
  const pad = currentStack(project, draft).pad
  const quickFit = useMemo(() => {
    if (
      pad ||
      project.product !== DEFAULT_ITEM ||
      project.rate > 10 ||
      plan.count > 24 ||
      draft.smoke !== 'vents'
    )
      return
    try {
      return guide(project, padSettings(project, draft)).active.fit?.connected?.route.decks.length
    } catch {
      return
    }
  }, [project, plan, draft, !!pad])
  if (sheets && route)
    return (
      <Sheets
        name={project.name}
        route={route}
        clocks={sheetClocks(route, plan)}
        close={() => draw(false)}
      />
    )
  return (
    <Modal
      title="Floors & belts"
      onClose={onClose}
      actions={
        <>
          <Button onClick={() => onApply()}>Compact view</Button>
          <Button className="primary" disabled={!route} onClick={() => onApply(draft)}>
            <Box />
            Show in 3D
          </Button>
        </>
      }
    >
      <h3>Stack this production plan</h3>
      {quickFit && (
        <Button className="full" onClick={() => onFootprint(draft, true)}>
          <Layers3 />
          Fit on 4 × 4 tiles · {quickFit} floors
        </Button>
      )}
      {pad && recommendedFloors && (
        <Button className="full" onClick={() => onFootprint(draft, true, recommendedFloors)}>
          <Layers3 />
          Allow {recommendedFloors} floors for connected belts
        </Button>
      )}
      {pad && (
        <Button className="full" onClick={() => onFootprint(draft, false)}>
          Remove footprint limit
        </Button>
      )}
      <p>
        Each floor uses 8 m square foundations. The highest deck stays open for exhaust. Extractors stay
        at their resource sites.
      </p>
      <div className="metric pitch-select">
        Open roof
        <Select
          label="Open roof"
          options={smokeOptions}
          value={draft.smoke}
          onChange={(value) => set({ ...draft, smoke: value as SmokeRule })}
        />
      </div>
      <div className="metric pitch-select">
        Minimum floor spacing
        <Select
          label="Floor spacing"
          value={draft.height}
          onChange={(v) => set({ ...draft, height: +v })}
          options={[12, 16, 20, 24].map((n) => [n, n + ' m'])}
        />
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {route && (
        <>
          <div className="metric">
            Footprint
            <b>
              {route.decks[0].width / 8} × {route.decks[0].depth / 8} tiles
            </b>
          </div>
          <div className="metric">
            Floors / foundations
            <b>
              {route.decks.length} / {route.tiles}
            </b>
          </div>
          <div className="metric">
            Lifts / vertical pipes
            <b>
              {route.lifts.length} / {route.runs.filter((l) => l.pipe).length}
            </b>
          </div>
          {!general && !rows && (
            <>
              <h3 className="section-spacer">Split the ingots</h3>
              <div className="route-choices small">
                <button
                  type="button"
                  aria-pressed={draft.distribution === 'manifold'}
                  onClick={() => set({ ...draft, distribution: 'manifold' })}
                >
                  <RouteIcon />
                  Manifold
                </button>
                <button
                  type="button"
                  aria-pressed={draft.distribution === 'balanced'}
                  onClick={() => set({ ...draft, distribution: 'balanced' })}
                >
                  <GitFork />
                  Load balance
                </button>
              </div>
              <div className="route-switch">
                <Toggle value={draft.bridge} onChange={(bridge) => set({ ...draft, bridge })}>
                  <ArrowUpFromLine />
                  Raise every screw feed
                </Toggle>
              </div>
              <p>{route.notes[2]}</p>
              <div className="metric">
                Splitters / mergers
                <b>
                  {route.fittings.filter((j) => j.kind === 'splitter').length} /{' '}
                  {route.fittings.filter((j) => j.kind === 'merger').length}
                </b>
              </div>
            </>
          )}
          {rows && <p>{route.notes[1]}</p>}
          {!general && <NetworkStatus route={route} belt={project.belt} />}
          <p>{route.notes[0]}</p>
          {!general && !rows && route.decks.length === 5 && <p>{route.notes[1]}</p>}
          {route.lifts.some((l) => Math.abs(l.start - l.end) > 48) && (
            <p role="alert" className="error">
              A lift exceeds 48 m. Split it into stages or use lift floor holes.
            </p>
          )}
          <Button className="full" onClick={() => draw(true)}>
            <MapIcon />
            Floor drawings
          </Button>
          <Button className="full" onClick={() => onPlace(draft)}>
            <MapPinned />
            Try this layout on the map
          </Button>
        </>
      )}
      <p className="fine">
        Use Factory guide → Current plan → Up to set a footprint or floor limit. Switch to Top view to
        see each floor’s connections.
      </p>
    </Modal>
  )
}
function NetworkStatus({ route, belt }: { route: Route; belt: number }) {
  const nodes = junctions(route)
  const issue = nodes.find((n) => n.issues.length)
  return (
    <>
      {issue ? (
        <p role="alert" className="error">
          {issue.label} · {issue.issues.join(' · ')}
        </p>
      ) : (
        nodes.length > 0 && (
          <p className="network-ok">
            All {nodes.length} junctions and lifts connected · {route.runs.length} belt runs
          </p>
        )
      )}
      {route.minTier > belt && (
        <p role="alert" className="error">
          The busiest run needs Mk.{route.minTier}. Your plan uses Mk.{belt}.
        </p>
      )}
    </>
  )
}
export function Routing({ project, plan, onClose, onApply, onPlace, onFootprint }: RoutingProps) {
  const [draft, set] = useState(
    project.route ?? project.lastRoute ?? { ...ROUTING, smoke: project.guide?.smoke ?? ROUTING.smoke },
  )
  const patch = (v: Partial<Arrangement>) => set({ ...draft, ...v })
  const route = ironRoute(plan, draft)
  const [sheets, draw] = useState(false)
  if (sheets)
    return (
      <Sheets
        name={project.name}
        route={route}
        clocks={sheetClocks(route, plan)}
        close={() => draw(false)}
      />
    )
  const splitters = route.fittings.filter((f) => f.kind === 'splitter').length
  const save = () =>
    saveText(
      JSON.stringify(
        {
          format: 'beltline-route',
          units: 'meters, X east, Y up, Z south',
          version: 2,
          name: project.name,
          belt: project.belt,
          ...route,
          guide: routeNotes(route, project),
        },
        null,
        2,
      ),
      project.name + ' - Routes.json',
      'application/json',
    )
  return (
    <Modal
      title="Floors & belts"
      onClose={onClose}
      actions={
        <>
          {project.route && <Button onClick={() => onApply()}>Compact view</Button>}
          <Button onClick={save} title="Save measured placement and connection list">
            <Download />
            Routes
          </Button>
          <Button className="primary" onClick={() => onApply(draft)}>
            <Box />
            Show in 3D
          </Button>
        </>
      }
    >
      <div className="route-choices">
        <button type="button" aria-pressed={draft.stack} onClick={() => patch({ stack: true })}>
          <Layers3 />
          <span>
            Build up<small>6 × {draft.smoke === 'all' ? 7 : 5} · 3 floors</small>
          </span>
        </button>
        <button type="button" aria-pressed={!draft.stack} onClick={() => patch({ stack: false })}>
          <ArrowRightLeft />
          <span>
            Build out<small>16 × 5 · 1 floor</small>
          </span>
        </button>
      </div>
      <p className="fine">
        Open foundations, measured in 8 m tiles. Leave room outside for the miner
        {draft.stack ? ' and ' + route.lifts.filter((l) => !l.bridge).length + ' exterior lifts' : ''}.
      </p>
      {draft.stack && (
        <>
          {draft.smoke === 'vents' && currentStack(project, draft).gap <= 1 && (
            <Button className="full" onClick={() => onFootprint(draft, true)}>
              <Layers3 />
              Fit this stack on 4 × 4 tiles
            </Button>
          )}
          <div className="metric pitch-select">
            Open roof
            <Select
              label="Open roof"
              options={smokeOptions}
              value={draft.smoke}
              onChange={(value) => patch({ smoke: value as SmokeRule })}
            />
          </div>
          <div className="metric pitch-select">
            Floor spacing
            <Select
              label="Floor spacing"
              value={draft.height}
              onChange={(v) => patch({ height: +v })}
              options={[12, 16, 20, 24].map((n) => [n, n + ' m'])}
            />
          </div>
          <p>{route.notes[1]}</p>
        </>
      )}
      <h3 className="section-spacer">Split the ingots</h3>
      <div className="route-choices small">
        <button
          type="button"
          aria-pressed={draft.distribution === 'manifold'}
          onClick={() => patch({ distribution: 'manifold' })}
        >
          <RouteIcon />
          Manifold
        </button>
        <button
          type="button"
          aria-pressed={draft.distribution === 'balanced'}
          onClick={() => patch({ distribution: 'balanced' })}
        >
          <GitFork />
          Load balance
        </button>
      </div>
      <p>{route.notes[0]}</p>
      <div className="route-switch">
        <Toggle value={draft.bridge} onChange={(bridge) => patch({ bridge })}>
          <ArrowUpFromLine />
          Raise screws over plates
        </Toggle>
      </div>
      <p className="fine">{route.notes[2]}</p>
      <div className="metric">
        Foundations
        <b>
          {route.tiles} · {fmt(route.footprint)} m² footprint
        </b>
      </div>
      <div className="metric">
        Splitters / mergers
        <b>
          {splitters} / {route.fittings.length - splitters}
        </b>
      </div>
      <NetworkStatus route={route} belt={project.belt} />
      <div className="metric">
        Belts / lifts
        <b>
          ≈ {fmt(route.beltMeters, 0)} m / {route.lifts.length} lifts
        </b>
      </div>
      {route.lifts.length > 0 && (
        <details className="route-list">
          <summary>Lift connections</summary>
          {route.lifts.map((l) => (
            <div key={l.id} className="metric">
              <Picture id={l.item} size="tiny" />
              {nameOf(l.item)} · {fmt(l.rate)}/min
              <b>
                {l.bridge ? (l.start < l.end ? '↑ 4 m' : '↓ 4 m') : `F${l.fromFloor} → F${l.toFloor}`}
              </b>
            </div>
          ))}
        </details>
      )}
      <Button className="full" onClick={() => draw(true)}>
        <MapIcon />
        Floor drawings
      </Button>
      <Button className="full" onClick={() => onPlace(draft)}>
        <MapPinned />
        Try this layout on the map
      </Button>
      <p className="fine">
        Belt lengths follow centerlines. Check bend clearance, supports and connections in game.
      </p>
    </Modal>
  )
}
