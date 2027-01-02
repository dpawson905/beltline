import type { Project } from '../core/project'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  FolderClock,
  MapPinned,
  Navigation,
  Footprints,
  Grid2X2,
  Compass,
  Earth,
  Focus,
  Mountain,
  PenLine,
  Ruler,
  ArrowDownRight,
  ArrowUpLeft,
  Box,
  ChevronRight,
  Container,
  FileDiff,
  FolderOpen,
  Layers,
  LayoutGrid,
  Map,
  PackageOpen,
  RotateCcw,
  Scan,
  Rows3,
  Route,
  Unplug,
  TrainFront,
  TriangleAlert,
  Waves,
  X,
  Zap,
} from 'lucide-react'
import type { Handover, PageProps } from '../App'
import { extractorFor, IRON_ORE, byRecipe, fmt, nameOf, unit, type Amounts } from '../core/catalog'
import { useArt } from '../core/art'
import { csv, saveText } from '../core/export'
import { Picture } from '../components/Picture'
import { Button, IconButton, Modal, SearchField, Select, Sidebar, Tabs, Toggle } from '../components/UI'
import { fromRecipe } from '../monitor/frm'
import { ventReport } from './exhaust'
import { areaFrame, rectangle, type Area } from './areas'
import { PlanPanel, useBoard } from './PlanBoard'
import { AreaList, AreaReport, AreaBar, useAreas } from './AreaPanel'
import { setExploredOnly, useExploredOnly } from './explored'
import { FactoryMap, type Cursor, type MapTool, type MapDetail } from './FactoryMap'
import { Railway, GoTo } from './Railway'
import { LocalSaves } from './LocalSaves'
import { siteGeometry } from './blueprintSite'
import { DrawPanel, useDrawing } from './DrawPanel'
import { isDesktop } from '../core/desktop'
import { GoHere, type Target } from './GoHere'
import { SiteList, SiteTools, siteFrame, useSites, type SiteRequest } from './Siting'
import { ResourceInfo, ResourceSurvey } from './ResourcesPanel'
import { projectToScene } from './site'
import { supportsIronRoute } from '../core/routing'
import { safePlan } from '../core/plan'
import { surveyLayout, type Survey } from './survey'
import { pictureOf, useTerrain } from './atlas'
import { bounds } from './spatial'
import { atlasFrame, elevation, visibleNodes, type Basemap, type ResourceNode } from './land'
import {
  diagnose,
  nameOfPlace,
  neighborhood,
  nominalRate,
  productOf,
  summarize,
  type Finding,
  type Place,
  type World,
} from './data'
import { compareWorlds, configuredRates } from './compare'
import { sampleWorld } from './sample'
import { elevations, selectLayer, type Layers as Filters } from './spatial'
import { worldLayout } from './layout'
import { firstLook, groundOf } from './ground'
import { CauseList } from './CausesPanel'
import { causeFinding, findCauses, type Cause } from './causes'
import { readFlows, type Flows, type Forecast } from './flows'
import { readWorld, type Source } from './read'
import { useForecasts, useRemoval } from '../desktop/calculate'
import { forecastText, StockWatch, WhatIf } from './WhatIf'
import { ReviewPanel, SetAside, useReview } from './Review'

const FactoryView = lazy(() => import('../components/FactoryView'))
const modes = [
  ['map', 'Map', Map],
  ['model', '3D view', Box],
  ['inventory', 'Inventory', Rows3],
] as const
const layers = [
  ['machines', 'Buildings', Box],
  ['belt', 'Belts', Rows3],
  ['pipe', 'Pipes', Waves],
  ['rail', 'Rail', TrainFront],
  ['power', 'Power lines', Zap],
  ['foundations', 'Foundations', Layers],
] as const
const defaults: Filters = {
  machines: true,
  belt: true,
  rail: true,
  pipe: true,
  power: false,
  foundations: undefined,
  height: 'all',
}
type Mode = (typeof modes)[number][0]
type Direction = 'upstream' | 'downstream'
const fmt2 = (amount: number) => fmt(amount, 2)
const coords = (p: Place) => p.at.map(fmt2).join(', ')
function Items({
  title,
  data,
  sign = false,
  rates = false,
}: {
  title: string
  data?: Amounts
  sign?: boolean
  rates?: boolean
}) {
  if (!data || !Object.keys(data).length) return null
  return (
    <section className="inventory-items">
      <h3>{title}</h3>
      {Object.entries(data)
        .sort((a, b) => b[1] - a[1])
        .map(([id, n]) => (
          <div key={id} className="metric">
            <Picture size="tiny" id={id} />
            {nameOf(id)}
            <b>
              {sign && n > 0 ? '+' : ''}
              {fmt2(n)}
              {rates ? ' ' + unit(id) : ''}
            </b>
          </div>
        ))}
    </section>
  )
}
function Inventory({
  world,
  inspect,
  flagged,
  onFilter,
  issues,
  causes,
  forecasts,
  review,
  hidden,
  manage,
}: {
  forecasts: Forecast[]
  causes: Cause[]
  review: (rows: Finding[]) => void
  hidden: number
  manage: () => void
  world: World
  inspect: (id: string) => void
  flagged: boolean
  onFilter: () => void
  issues: Finding[]
}) {
  const [search, query] = useState(''),
    [limit, setLimit] = useState(100),
    [observed, onlyObserved] = useState(false)
  const records = useMemo(
    () =>
      new globalThis.Map(
        issues
          .slice()
          .reverse()
          .map((i) => [i.id, i]),
      ),
    [issues],
  )
  const { contents } = useMemo(() => summarize(world), [world])
  const rates = useMemo(() => configuredRates(world), [world])
  const list = useMemo(() => {
    const places = new globalThis.Map(world.places.map((p) => [p.id, p]))
    const table = flagged
      ? [
          ...new Set(
            issues.filter((i) => !observed || i.evidence === 'observed').map((i) => places.get(i.id)!),
          ),
        ]
      : world.places
    return table.filter((p) =>
      [
        p.id,
        nameOfPlace(p),
        nameOf(p.type),
        p.recipe ? nameOf(p.recipe) : '',
        records.get(p.id)?.reason ?? '',
      ].some((w) => w.toLowerCase().includes(search.toLowerCase().trim())),
    )
  }, [world, flagged, search, records, issues, observed])
  const matches = useMemo(() => {
    const ids = new Set(list.map((p) => p.id))
    return issues.filter((i) => ids.has(i.id) && (!observed || i.evidence === 'observed'))
  }, [list, issues, observed])
  return (
    <div className="document surface inventory-sheet">
      <div className="doc-heading">
        <h2>{flagged ? 'Diagnostics' : 'Inventory'}</h2>
        <div className="row">
          <SearchField
            label="Search buildings…"
            value={search}
            onChange={(v) => {
              query(v)
              setLimit(100)
            }}
          />
          {flagged && <Button onClick={onFilter}>Show all</Button>}
        </div>
      </div>
      {flagged ? (
        <>
          {!search && <CauseList world={world} causes={causes} review={review} />}
          <h3>All findings</h3>
          <p>
            Observed limits and settings appear first. A single snapshot can only suggest possible
            causes.
          </p>
          <div className="review-tools">
            <Button className="primary" disabled={!matches.length} onClick={() => review(matches)}>
              Review one at a time
              <ChevronRight />
            </Button>
            <Toggle value={observed} onChange={onlyObserved}>
              Observed only ({issues.filter((i) => i.evidence === 'observed').length})
            </Toggle>
            {!!hidden && <Button onClick={manage}>Set aside ({hidden})</Button>}
          </div>
        </>
      ) : (
        !search && (
          <div className="inventory-summary">
            <Items title="Stored items" data={contents} />
            <Items title="Blueprint materials" data={world.cost} />
            <StockWatch world={world} rows={forecasts} inspect={inspect} />
            {Object.keys(rates).length > 0 && (
              <details>
                <summary>Configured production</summary>
                <p>
                  Gross primary outputs at saved clocks, excluding standby. Does not account for
                  downstream use or downtime.
                </p>
                <Items title="Theoretical rates" data={rates} rates />
              </details>
            )}
          </div>
        )
      )}
      <div className="inventory-row table-head">
        <span>Building ({fmt(list.length)})</span>
        <span>Recipe</span>
        <span>{flagged ? 'Finding' : 'Position in meters'}</span>
      </div>
      {list.slice(0, limit).map((p) => {
        const issue = records.get(p.id)
        return (
          <button key={p.id} className="inventory-row" onClick={() => inspect(p.id)}>
            <span className="row">
              <Picture id={p.type} size="machine" />
              {nameOfPlace(p)}
            </span>
            <span>
              {p.recipe ? nameOf(p.recipe) : '—'}
              {p.recipe && <small>{fmt(p.clock)}% clock</small>}
            </span>
            <span>
              {flagged && issue ? issue.reason : coords(p)}
              {issue && (
                <small className="danger">
                  {issue.evidence === 'observed' ? 'Observed' : 'Possible'} · {issue.code}
                </small>
              )}
            </span>
            <ChevronRight />
          </button>
        )
      })}
      {list.length > limit && (
        <Button className="full" onClick={() => setLimit(limit + 100)}>
          Show more buildings
        </Button>
      )}
      {!list.length && (
        <p className="empty">
          {world.bases.length && !world.places.length
            ? `${world.bases.length} foundations. No supported buildings in this file.`
            : 'No buildings match this view.'}
        </p>
      )}
    </div>
  )
}
function Inspector({
  p,
  outlets,
  issues,
  onClose,
  onPlan,
  trace,
  focus,
  locate,
  review,
  hidden,
  cause,
  stock,
  remove,
}: {
  stock: Forecast[]
  remove?: () => void
  cause?: Cause
  hidden: Finding[]
  review: (f: Finding) => void
  p: Place
  outlets: number
  issues: Finding[]
  onClose: () => void
  onPlan: PageProps['onPlan']
  trace: (d: Direction) => void
  focus: () => void
  locate: () => void
}) {
  const recipe = byRecipe.get(p.recipe ?? ''),
    rate = nominalRate(p),
    item = productOf(p)
  const project = p.recipe && fromRecipe(p.recipe, rate ?? 0)
  return (
    <Modal
      title={nameOfPlace(p)}
      onClose={onClose}
      actions={
        <>
          <Button onClick={locate}>
            <Map /> Find on map
          </Button>
          <Button onClick={focus}>
            <Box /> Find in 3D
          </Button>
          {project && (
            <Button
              className="primary"
              onClick={() => {
                onClose()
                onPlan(project)
              }}
            >
              Plan this recipe
            </Button>
          )}
        </>
      }
    >
      {recipe && item && (
        <div className="detail-top">
          <Picture id={p.type} size="large" />
          <div>
            <h3>{recipe.name}</h3>
            <p>
              {fmt(p.clock)}% clock · {fmt2(rate!)} {unit(item)} rated
            </p>
          </div>
        </div>
      )}
      {cause && (
        <div className="problem cause-note">
          <Route />
          <span>
            <b>{cause.calm ? 'Why it waits' : 'What started it'}</b>
            <br />
            {cause.title}. {cause.fix}
            <Button className="review-link" onClick={() => review(causeFinding(cause, p.id))}>
              Show the chain
              <ChevronRight />
            </Button>
          </span>
        </div>
      )}
      {issues
        .filter((i) => i.id === p.id)
        .map((i) => (
          <div className="problem" key={i.code}>
            <TriangleAlert />
            <span>
              <b>{i.evidence === 'observed' ? 'Observed' : 'Possible issue'}</b>
              <br />
              {i.reason} {i.next}
              <Button className="review-link" onClick={() => review(i)}>
                Review this finding
                <ChevronRight />
              </Button>
            </span>
          </div>
        ))}
      {hidden.some((i) => i.id === p.id) && (
        <small>You set a finding aside for this building. Restore it from Findings.</small>
      )}
      {outlets > 0 && ![...issues, ...hidden].some((i) => i.id === p.id && i.code === 'roof') && (
        <p>
          Roof check · No saved foundation detected above{' '}
          {outlets === 1 ? 'the exhaust outlet' : 'the ' + outlets + ' exhaust outlets'}.
        </p>
      )}
      <div className="metric">
        Position (m)<b>{coords(p)}</b>
      </div>
      <div className="metric">
        Yaw<b>{fmt((p.yaw * 180) / Math.PI, 1)}°</b>
      </div>
      {p.efficiency !== undefined && (
        <div className="metric">
          Productivity<b>{fmt(p.efficiency, 1)}%</b>
        </div>
      )}
      {p.boost !== 1 && (
        <div className="metric">
          Production boost<b>{fmt(p.boost)}×</b>
        </div>
      )}
      <Items data={p.input} title="Input buffer" />
      <Items data={p.output} title={p.kind === 'storage' ? 'Stored items' : 'Output buffer'} />
      {stock.length > 0 && (
        <div className="metric">
          {stock.length === 1 || stock.every((f) => f.kind === stock[0].kind && !f.minutes)
            ? forecastText(stock[0])
            : stock.map((f) => <span key={f.item}>{forecastText(f)}</span>)}
        </div>
      )}
      {remove && (
        <Button className="full" onClick={remove}>
          <Unplug /> What if I remove this?
        </Button>
      )}
      <h4>Trace saved belt connections</h4>
      <div className="row">
        <Button onClick={() => trace('upstream')}>
          <ArrowUpLeft /> Upstream
        </Button>
        <Button onClick={() => trace('downstream')}>
          <ArrowDownRight /> Downstream
        </Button>
      </div>
      <p className="fine">{p.id}</p>
    </Modal>
  )
}
function Changes({ first, second, onClose }: { first: World; second: World; onClose: () => void }) {
  const diff = useMemo(() => compareWorlds(first, second), [first, second])
  const [limit, more] = useState(30)
  return (
    <Modal title="Compare snapshots" onClose={onClose}>
      <h3>
        {first.name} → {second.name}
      </h3>
      <p>
        Use files from the same world. Buildings are matched by instance ID. The first snapshot stays
        open.
      </p>
      <div className="metric">
        Added / removed / updated
        <b>
          {diff.added} / {diff.removed} / {diff.modified.length}
        </b>
      </div>
      <div className="metric">
        Belt length change<b>{fmt(diff.beltMeters)} m</b>
      </div>
      <div className="metric">
        Rail length change<b>{fmt(diff.railMeters)} m</b>
      </div>
      <div className="metric">
        Foundation change<b>{fmt(diff.foundations)}</b>
      </div>
      <Items title="Building count changes" data={diff.counts} sign />
      <Items title="Storage changes" data={diff.contents} sign />
      {diff.modified.slice(0, limit).map((m) => (
        <div className="metric" key={m.id}>
          <span>
            {m.type}
            <small>{m.id}</small>
          </span>
          <b>{m.edits.join(', ')}</b>
        </div>
      ))}
      {diff.modified.length > limit && (
        <Button className="full" onClick={() => more(limit + 30)}>
          Show more changes
        </Button>
      )}
    </Modal>
  )
}
export default function Explorer({
  active,
  exportData,
  onPlan,
  project,
  pending,
  handed,
  dismiss,
  onRecipes,
  onGuide,
}: PageProps & {
  onGuide: (p: Project) => void
  onRecipes: (recipes: string[] | undefined) => void
  handed?: Handover
  project: SiteRequest['project']
  pending?: SiteRequest
  dismiss: () => void
}) {
  const [unfolded, setUnfolded] = useState(() => {
    try {
      return localStorage.getItem('beltline.mapOptions') === 'open'
    } catch {
      return false
    }
  })
  const unfold = (open: boolean) => {
    setUnfolded(open)
    try {
      localStorage.setItem('beltline.mapOptions', open ? 'open' : 'closed')
    } catch {
      /* Session only */
    }
  }
  const [world, set] = useState(() => handed?.world ?? sampleWorld())
  const [local, chooseLocal] = useState(false)
  const [picker, showPicker] = useState<'rail' | 'coordinates' | 'resources'>()
  const [marker, mark] = useState<{ x: number; y: number }>()
  const [second, compare] = useState<World | null>(null)
  const [expanded, expand] = useState(false),
    [mode, view] = useState<Mode>('map')
  const [filters, filter] = useState<Filters>(defaults)
  const [selected, select] = useState<string | null>(null),
    [opened, open] = useState(false)
  const [error, fail] = useState(''),
    [progress, progressTo] = useState<number | null>(null)
  const [direction, trace] = useState<Direction | null>(null),
    [flagged, flag] = useState(false)
  const [base, changeBase] = useState<Basemap>('plain'),
    [grid, setGrid] = useState(true)
  const limit = useExploredOnly()
  const [all, overview] = useState(false),
    [resource, resources] = useState('')
  const [survey, walk] = useState<Survey>()
  const [detail, setDetail] = useState<MapDetail>('products')
  const [target, aim] = useState<Target>()
  const [tool, selectTool] = useState<MapTool>('inspect'),
    [measure, tape] = useState<Cursor[]>([])
  const [node, pickNode] = useState<ResourceNode>()
  const art = useArt()
  const terrain = useTerrain(world.fog)
  const atlas = world.source === 'blueprint' ? undefined : terrain.atlas
  // The best picture of the world on this computer.
  const bare = world.source !== 'blueprint' && !!terrain.bare
  const picture: Basemap = terrain.detail ? 'real' : 'game'
  // The realistic map can arrive after the save. Switch to it unless a map was chosen.
  const unasked = useRef(false)
  useEffect(() => {
    if (terrain.detail && unasked.current) changeBase('real')
  }, [terrain.detail])
  const restricted = world.source === 'save' && limit && !bare
  const nodes = useMemo(
    () => visibleNodes(atlas, resource, world.fog, restricted),
    [atlas, world.fog, restricted, resource],
  )
  const nodeTypes = useMemo(
    () =>
      [...new Set(atlas?.nodes.map((n) => n.item).filter((id): id is string => !!id))].sort((a, b) =>
        nameOf(a).localeCompare(nameOf(b)),
      ),
    [atlas],
  )
  const bg = atlas ? base : bare && base !== 'plain' ? pictureOf(terrain) : 'plain'
  const decked = filters.foundations ?? (mode === 'model' || (mode === 'map' && bg === 'real'))
  const areas = useAreas(world)
  const scope = areas.scope
  const draw = useDrawing()
  const plan = useBoard(world, tool === 'plan')
  const shelf = useSites(world, atlas, restricted, project)
  const source = useMemo(() => {
    const p = safePlan(project).plan
    if (p && supportsIronRoute(p))
      return {
        miner: extractorFor(IRON_ORE, project.miner),
        rate: p.required[IRON_ORE],
        belt: project.belt,
      }
  }, [project])
  const discovered = useMemo(
    () => visibleNodes(atlas, 'all', world.fog, restricted),
    [atlas, world.fog, restricted],
  )
  function showNode(n: ResourceNode) {
    resources(n.item ?? 'geyser')
    pickNode(undefined)
    centerMap(n.x, n.y)
    if (bg === 'plain') changeBase(picture)
  }
  const resumePlacement = useRef<SiteRequest | undefined>(undefined)
  function clearFrame() {
    mark(undefined)
    pick(null)
    overview(false)
    shelf.center(undefined)
  }
  function beginArea() {
    choose('map')
    tape([])
    selectTool('area')
    pick(null)
  }
  function displayArea(model: boolean) {
    choose(model ? 'model' : 'map')
    clearFrame()
    filter({ ...defaults, power: true, foundations: true })
  }
  function selectArea(v?: Area) {
    areas.focus(v)
    displayArea(false)
  }
  function startSite(request?: SiteRequest, node?: ResourceNode) {
    areas.focus(undefined)
    choose('map')
    pickNode(undefined)
    selectTool('site')
    setGrid(true)
    if (request?.feeds?.length) clearFrame()
    const config = request?.fromGuide && request.project.guide
    const fromGuide =
      config && config.source === 'split' && config.nodeId
        ? discovered.find(
            (n) => n.id === config.nodeId && n.item === config.resource && n.purity === config.purity,
          )
        : undefined
    const anchor = node ?? fromGuide
    if (anchor) {
      resources(anchor.item ?? '')
      if (bg === 'plain') changeBase(picture)
      shelf.center(undefined)
      mark(undefined)
    }
    shelf.start(request, anchor)
  }
  useEffect(() => {
    if (pending && active) {
      startSite(pending)
      dismiss()
      resumePlacement.current = undefined
    } else if (active && resumePlacement.current) {
      startSite(resumePlacement.current)
      resumePlacement.current = undefined
    }
  }, [pending, active, world])
  // A friend's map renews itself while you look. That must not move it.
  const still = useRef<{ name: string; frame: ReturnType<typeof bounds> }>(undefined)
  const whole = useMemo(() => {
    const name = world.shared && world.shared + world.name
    if (name && still.current?.name === name) return still.current.frame
    const frame = bounds(world)
    still.current = name ? { name, frame } : undefined
    return frame
  }, [world])
  const factoryFrame = useMemo(
    () => (areas.current ? areaFrame(areas.current) : all && atlas ? atlasFrame(atlas) : whole),
    [whole, atlas, all, areas.current],
  )
  const fitSite = tool === 'site' && !!shelf.preview
  const storageStop = shelf.pickup?.place
  const stopAt = storageStop ? { x: storageStop.at[0], y: storageStop.at[1] } : undefined
  const frame = stopAt
    ? { ...stopAt, z: 0, width: 80, depth: 68, height: 32 }
    : fitSite
      ? siteFrame(shelf.preview!)
      : marker
        ? { ...marker, z: 0, width: 128, depth: 108, height: 32 }
        : (shelf.frame ?? factoryFrame)
  function centerMap(x: number, y: number, id?: string) {
    areas.focus(undefined)
    choose('map')
    showPicker(undefined)
    shelf.center(undefined)
    pick(null)
    select(id ?? null)
    mark({ x, y })
    filter({
      ...defaults,
      power: world.source === 'blueprint',
      foundations: world.source === 'blueprint' || undefined,
    })
  }
  function locate(id: string) {
    const p = world.places.find((p) => p.id === id)
    if (p) centerMap(p.at[0], p.at[1], id)
  }
  function position(spot: Cursor, near?: ResourceNode) {
    if (tool === 'area') {
      if (!measure[0]) {
        tape([spot])
        return
      }
      const area = rectangle(measure[0], spot, 'Factory ' + (areas.list.length + 1))
      if (area.east - area.west < 1 || area.south - area.north < 1) {
        fail('Select two corners at least a meter apart.')
        return
      }
      fail('')
      areas.review(area)
      tape([])
      selectTool('inspect')
      return
    }
    if (tool === 'plan') {
      plan.click(spot)
      return
    }
    if (tool === 'draw') {
      draw.click(spot)
      return
    }
    if (tool === 'go') {
      const z = elevation(atlas, spot.x, spot.y)
      if (atlas && z === undefined) {
        fail('There is no land there.')
        return
      }
      fail('')
      aim({ x: spot.x, y: spot.y, z })
      mark({ x: spot.x, y: spot.y })
      return
    }
    if (tool === 'site') {
      shelf.position(spot, near)
      return
    }
    if (tool === 'measure') {
      tape(measure.length === 1 ? [...measure, spot] : [spot])
      return
    }
    if (tool === 'walk') {
      if (!spot.known && atlas && bg !== 'plain') {
        fail('This area is unexplored. Choose an explored spot or turn off Explored only.')
        return
      }
      fail('')
      walk({ at: bg === 'plain' ? { ...spot, z: undefined } : spot })
      return
    }
    if (near) pickNode(near)
  }
  function setMap(v: string) {
    unasked.current = false
    changeBase(v as Basemap)
    if (world.source === 'sample') overview(v !== 'plain')
    choose('map')
  }
  const worker = useRef<AbortController | null>(null)
  const stats = useMemo(() => summarize(scope), [scope])
  const levels = useMemo(() => elevations(scope), [scope])
  const smoke = project.guide?.smoke ?? project.route?.smoke ?? 'vents'
  const vents = useMemo(() => ventReport(scope, smoke, world.bases), [world.bases, scope, smoke])
  const findingsAll = useMemo(() => diagnose(scope, vents), [scope, vents])
  // A chain can start outside the selected factory, so always read the whole world.
  const everyCause = useMemo(() => findCauses(world), [world])
  const causesAll = useMemo(() => {
    if (scope === world) return everyCause
    const inside = new Set(scope.places.map((p) => p.id))
    return everyCause.filter((c) => c.affected.some((id) => inside.has(id)))
  }, [everyCause, scope, world])
  const everything = useMemo(
    () => [...findingsAll, ...causesAll.map((c) => causeFinding(c))],
    [findingsAll, causesAll],
  )
  const canTry = world.source === 'save' || world.source === 'sample'
  // Worked out on first use. The desktop app asks Rust instead.
  const flows = useMemo(() => {
    let made: Flows | undefined
    return () => (canTry ? (made ??= readFlows(world)) : undefined)
  }, [canTry, world])
  const [removed, take] = useState<string[]>()
  useEffect(() => take(undefined), [world])
  const removal = useRemoval(world, flows, removed)
  const reading = mode === 'inventory' || (opened && !!selected)
  const forecasts = useForecasts(world, flows, reading && canTry)
  const review = useReview(world, world, everything, vents)
  const issues = useMemo(() => review.visible.filter((f) => f.code !== 'cause'), [review.visible])
  const causes = useMemo(() => {
    const open = new Set(review.visible.map((f) => f.reason + f.id))
    return causesAll.filter((c) => {
      const f = causeFinding(c)
      return open.has(f.reason + f.id)
    })
  }, [causesAll, review.visible])
  const checking = !!review.review
  function tryWithout(id?: string) {
    choose('map')
    open(false)
    areas.focus(undefined)
    take(id ? [id] : [])
    const p = world.places.find((v) => v.id === id)
    if (p) mark({ x: p.at[0], y: p.at[1] })
    if (id) expand(true)
  }
  function toggleRemoved(id: string) {
    take((list = []) => (list.includes(id) ? list.filter((v) => v !== id) : [...list, id]))
  }
  const reviewFrame = review.marker
    ? { ...review.marker, z: 0, width: 80, depth: 68, height: 32 }
    : undefined
  function startReview(rows: Finding[]) {
    const inside = new Set(scope.places.map((p) => p.id))
    if (rows.some((f) => f.story?.steps.some((s) => !inside.has(s.id)))) areas.focus(undefined)
    choose('map')
    open(false)
    review.start(rows)
    expand(true)
  }
  function backToFindings() {
    choose('inventory')
    flag(true)
    pick(null)
  }
  const findings = useMemo(
    () =>
      new globalThis.Map(
        issues
          .slice()
          .reverse()
          .map((i) => [i.id, i.evidence]),
      ),
    [issues],
  )
  const place = world.places.find((p) => p.id === selected)
  const checkCode = review.review?.finding.code
  const shown = useMemo(
    () =>
      selectLayer(
        scope,
        storageStop
          ? { ...defaults, height: String(Math.floor(storageStop.at[2] / 8) * 8) }
          : checking
            ? {
                ...defaults,
                height: review.height,
                foundations: checkCode === 'roof',
                power: checkCode === 'power',
              }
            : { ...filters, foundations: decked },
      ),
    [scope, filters, decked, checking, review.height, checkCode, storageStop],
  )
  // Paint the map the way it would run without the removed parts.
  const without = useMemo(() => {
    if (!removal || !removed) return undefined
    const gone = new Set(removed),
      after = new globalThis.Map(removal.effects.map((e) => [e.id, 100 * e.to]))
    return {
      world: {
        ...shown,
        places: shown.places.map((p) =>
          gone.has(p.id)
            ? { ...p, paused: true, efficiency: 0 }
            : after.has(p.id)
              ? { ...p, efficiency: after.get(p.id), running: after.get(p.id)! > 0 }
              : p,
        ),
      },
      traced: gone.size ? new Set([...gone, ...after.keys()]) : null,
    }
  }, [shown, removal, removed])
  const visible =
    shown.places.length + shown.bases.length + shown.paths.length + (shown.wires?.length ?? 0)
  const modelFrame = useMemo(
    () => (mode === 'model' ? bounds(shown, areas.current ? [] : shelf.placed) : undefined),
    [mode, shown, shelf.placed, areas.current],
  )
  const layout = useMemo(
    () =>
      survey
        ? surveyLayout(
            decked ? shown : { ...shown, bases: scope.bases },
            survey,
            terrain,
            restricted,
            grid,
            shelf.placed,
            art,
          )
        : modelFrame
          ? {
              ...worldLayout(shown, modelFrame, art),
              ground: groundOf(terrain, shown, modelFrame, restricted),
              focus: firstLook(shown, modelFrame),
              proposals: areas.current ? [] : shelf.placed.map((p) => projectToScene(p, modelFrame)),
            }
          : null,
    [
      modelFrame,
      shown,
      survey,
      grid,
      art,
      restricted,
      terrain.atlas,
      terrain.paint,
      terrain.detail,
      scope.bases,
      areas.current,
      decked,
      shelf.placed,
    ],
  )
  const traced = useMemo(
    () =>
      direction && selected
        ? new Set([selected, ...neighborhood(scope, selected, direction, 32, 1200).ids.map((o) => o.id)])
        : null,
    [scope, selected, direction],
  )
  function pick(id: string | null) {
    select(id)
    open(!!id)
    trace(null)
  }
  function choose(v: Mode) {
    review.stop()
    take(undefined)
    shelf.cancel()
    walk(undefined)
    selectTool('inspect')
    view(v)
    flag(false)
    expand(false)
    trace(null)
  }
  function next(w: World) {
    if (w.source === 'save' && shelf.draft) {
      const { project, module, options, fromGuide, blueprint } = shelf.draft
      resumePlacement.current = { project, module, options, fromGuide, blueprint }
    }
    if (!w.shared) onRecipes(w.source === 'save' && w.recipes?.length ? w.recipes : undefined)
    set(w)
    choose('map')
    pick(null)
    compare(null)
    fail('')
    mark(undefined)
    showPicker(undefined)
    changeBase(w.source === 'save' ? picture : 'plain')
    unasked.current = w.source === 'save'
    resources('')
    overview(!w.places.length && !w.bases.length)
    selectTool('inspect')
    tape([])
    pickNode(undefined)
    filter({
      ...defaults,
      power: w.source === 'blueprint',
      foundations: w.source === 'blueprint' || w.places.length === 0 || undefined,
    })
  }
  // Home hands over the save it has read already, and maybe a place to look at.
  const held = useRef<World>(undefined)
  const shownBy = useRef<Handover>(undefined)
  useEffect(() => {
    if (!active || !handed || handed.quiet) return
    // Asking for a friend's map again always brings it back.
    if (held.current !== handed.world || (handed.world.shared && shownBy.current !== handed)) {
      held.current = handed.world
      shownBy.current = handed
      next(handed.world)
    }
    if (handed.spot) centerMap(handed.spot[0], handed.spot[1])
  }, [handed, active])
  // A newer map of the same friend. What is on screen stays, and placing is not disturbed.
  const placing = !!shelf.draft
  useEffect(() => {
    if (!active || !handed?.quiet || placing || held.current === handed.world) return
    const w = handed.world
    if (!world.shared || world.shared !== w.shared || world.name !== w.name) return
    held.current = w
    set(w)
    if (selected && ![...w.places, ...w.paths].some((p) => p.id === selected)) pick(null)
  }, [handed, active, placing])
  useEffect(() => {
    exportData.current = () =>
      saveText(
        csv([
          [
            'ID',
            'Building',
            'Kind',
            'Recipe',
            'Clock (%)',
            'Rated output/min',
            'X (m)',
            'Y (m)',
            'Z (m)',
            'Productivity (%)',
            'Standby',
          ],
          ...scope.places.map((p) => [
            p.id,
            nameOfPlace(p),
            p.kind,
            p.recipe && nameOf(p.recipe),
            p.clock,
            nominalRate(p),
            ...p.at,
            p.efficiency,
            p.paused ? 'Yes' : '',
          ]),
          [],
          ['Stored item', 'Amount'],
          ...Object.entries(stats.contents).map(([k, v]) => [nameOf(k), v]),
          [],
          ['Finding', 'ID', 'Evidence', 'Reason', 'Next action'],
          ...everything.map((i) => [i.code, i.id, i.evidence, i.reason, i.next]),
        ]),
        scope.name + ' - Inventory.csv',
        'text/csv',
      )
    return () => {
      exportData.current = null
    }
  }, [scope, exportData, stats, everything])
  useEffect(() => () => worker.current?.abort(), [])
  function cancel() {
    worker.current?.abort()
    worker.current = null
    progressTo(null)
  }
  function load(file: Source | undefined, diff = false, stamp = false) {
    if (!file) return
    cancel()
    fail('')
    if (stamp && !/\.sbp$/i.test(file.name)) {
      fail('Choose an .sbp blueprint to place on the map.')
      return
    }
    if (
      !/\.(sav|sbp)$/i.test(file.name) ||
      (file instanceof File ? file.size : file.bytes) > 96 * 1024 * 1024
    ) {
      fail('Choose a Satisfactory .sav or .sbp file up to 96 MB.')
      return
    }
    progressTo(0)
    const job = (worker.current = new AbortController())
    readWorld(file, job.signal, progressTo).then(
      (read) => {
        if (worker.current !== job) return
        worker.current = null
        progressTo(null)
        if (!stamp) {
          diff ? compare(read) : next(read)
          return
        }
        try {
          startSite({ project, blueprint: siteGeometry(read) })
        } catch (e) {
          fail((e as Error).message)
        }
      },
      (e: Error) => {
        if (worker.current !== job) return
        worker.current = null
        progressTo(null)
        fail(e.message)
      },
    )
  }
  useEffect(() => {
    if (!active) return
    const drag = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
    }
    const drop = (e: DragEvent) => {
      if (e.dataTransfer?.files.length) {
        e.preventDefault()
        load(e.dataTransfer.files[0])
      }
    }
    window.addEventListener('dragover', drag)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', drag)
      window.removeEventListener('drop', drop)
    }
  }, [active])
  function focus(dir: Direction | null) {
    open(false)
    choose(dir ? 'map' : 'model')
    if (dir && place) mark({ x: place.at[0], y: place.at[1] })
    filter({
      ...defaults,
      power: world.source === 'blueprint',
      foundations: world.source === 'blueprint',
    })
    trace(dir)
  }
  return (
    <>
      {checking ? (
        <ReviewPanel
          reader={review}
          expanded={expanded}
          expand={expand}
          inspect={pick}
          close={backToFindings}
        />
      ) : removed && removal ? (
        <WhatIf
          world={world}
          removed={removed}
          change={take}
          result={removal}
          expanded={expanded}
          expand={expand}
          close={() => take(undefined)}
          show={(id) => {
            const p = world.places.find((v) => v.id === id)
            if (p) {
              select(id)
              mark({ x: p.at[0], y: p.at[1] })
              // On a phone the panel would cover it.
              expand(false)
            }
          }}
        />
      ) : (
        <Sidebar
          title="World"
          expanded={expanded}
          setExpanded={expand}
          actions={
            world.source !== 'sample' ? (
              <IconButton label="Load sample world" onClick={() => next(sampleWorld())}>
                <RotateCcw />
              </IconButton>
            ) : (
              <PackageOpen />
            )
          }
          preview={
            <>
              {progress === null ? (
                <label className="button full primary file-button">
                  <FolderOpen /> Open save or blueprint
                  <input
                    type="file"
                    accept=".sav,.sbp"
                    onChange={(e) => {
                      load(e.target.files?.[0])
                      e.target.value = ''
                    }}
                  />
                </label>
              ) : (
                <Button className="full" onClick={cancel}>
                  <X /> Cancel reading {progress > 0 && fmt(progress, 0) + '%'}
                </Button>
              )}
              {progress === null && (
                <Button className="full local-files" onClick={() => chooseLocal(true)}>
                  <FolderClock /> Local saves
                </Button>
              )}
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
            </>
          }
        >
          <section className="plan-section">
            <h2>{scope.name}</h2>
            {world.version !== undefined && (
              <p className="fine">
                {world.source === 'save'
                  ? fmt(world.hours ?? 0, 1) + ' h'
                  : world.dimensions?.join(' × ') + ' m'}{' '}
                · v{world.version} · build {world.build}
              </p>
            )}
            {world.source === 'save' && !!world.recipes?.length && (
              <p className="fine">
                {world.recipes.filter((k) => byRecipe.get(k)?.name.startsWith('Alternate: ')).length}{' '}
                alternate recipes available to Optimize
              </p>
            )}
            <button className="metric" onClick={() => choose('inventory')}>
              <Box />
              Machines<b>{fmt(stats.machines)}</b>
            </button>
            <div className="metric">
              <Rows3 />
              Belts<b>{fmt(stats.belts)}</b>
            </div>
            <button className="metric" onClick={() => showPicker('rail')}>
              <TrainFront />
              Rail network
              <b>
                {stats.railMeters < 1000
                  ? stats.railMeters + ' m'
                  : fmt(stats.railMeters / 1000) + ' km'}
              </b>
              <ChevronRight />
            </button>
            {world.source === 'blueprint' && (
              <div className="metric">
                <Container />
                Foundations<b>{stats.foundations}</b>
              </div>
            )}
            <button
              className="metric"
              aria-pressed={flagged}
              onClick={() => {
                choose('inventory')
                flag(true)
              }}
            >
              <TriangleAlert />
              Findings<b>{fmt(issues.length)}</b>
            </button>
          </section>
          {world.source !== 'blueprint' && (
            <AreaList areas={areas} begin={beginArea} select={selectArea} />
          )}
          <details
            className="plan-section home-fold"
            open={unfolded}
            onToggle={(e) => unfold(e.currentTarget.open)}
          >
            <summary>
              <ChevronRight /> Map options
            </summary>
            {world.source !== 'blueprint' && (
              <section className="plan-section base-options">
                <h2>Map background</h2>
                {atlas ? (
                  <>
                    <Select
                      label="Map background"
                      value={bg}
                      onChange={setMap}
                      options={[
                        ...(terrain.detail ? [['real', 'Realistic map'] as const] : []),
                        ['game', 'Game map'],
                        ['topo', 'Topographic'],
                        ['plain', 'Blueprint grid'],
                      ]}
                    />
                    {world.source === 'save' && (
                      <Toggle
                        value={limit}
                        onChange={(v) => {
                          setExploredOnly(v)
                          tape([])
                          pickNode(undefined)
                          if (v) {
                            choose('map')
                            mark(undefined)
                            shelf.center(undefined)
                          }
                        }}
                      >
                        <Compass />
                        Explored only
                      </Toggle>
                    )}
                    {restricted && !world.fog && (
                      <p className="fine">
                        This save has no exploration data. Turn off Explored only to see terrain.
                      </p>
                    )}
                    {base === 'topo' && (
                      <div className="relief-key">
                        <div />
                        <span>−100 m</span>
                        <span>20 m contours</span>
                        <span>400 m</span>
                      </div>
                    )}
                    <Select
                      label="Resources"
                      value={resource}
                      onChange={(v) => {
                        resources(v)
                        choose('map')
                      }}
                      options={[
                        ['', 'Resources off'],
                        ['all', 'All resources'],
                        ...nodeTypes.map((n) => [n, nameOf(n)] as const),
                        ['geyser', 'Geysers'],
                      ]}
                    />
                    <button className="metric" onClick={() => showPicker('resources')}>
                      <Mountain />
                      Resource survey
                      <ChevronRight />
                    </button>
                  </>
                ) : bare ? (
                  <Select
                    label="Map background"
                    value={bg}
                    onChange={setMap}
                    options={[
                      ['real', 'Realistic map'],
                      ['plain', 'Blueprint grid'],
                    ]}
                  />
                ) : (
                  <p className="fine">
                    {terrain.loading
                      ? 'Reading local map…'
                      : terrain.error || 'Use local game art for game and terrain maps.'}
                  </p>
                )}
                <Toggle
                  value={grid}
                  onChange={(v) => {
                    setGrid(v)
                    if (mode === 'inventory') view('map')
                  }}
                >
                  <Grid2X2 />
                  World grid
                </Toggle>
                <button className="metric" onClick={() => showPicker('coordinates')}>
                  <MapPinned /> Go to coordinates <ChevronRight />
                </button>
              </section>
            )}
            <section className="plan-section">
              <h2>Layers</h2>
              <Select
                label="Map detail"
                options={[
                  ['products', 'Product icons'],
                  ['efficiency', 'Productivity'],
                  ['findings', 'Finding markers'],
                  ['exhaust', 'Roof check'],
                  ['plain', 'Building footprints'],
                ]}
                value={detail}
                onChange={(v) => {
                  setDetail(v as MapDetail)
                  choose('map')
                }}
              />
              {detail === 'exhaust' && (
                <p className="fine">
                  {smoke === 'vents' ? 'Stacks and vents' : 'Including brief puffs'} · {vents.size}{' '}
                  buildings. Green dots mark outlets. Red rings mark possible overhead foundations.
                  Select a building to inspect it.
                </p>
              )}
              {detail === 'efficiency' && (
                <p className="fine">
                  Saved productivity · Green ≥ 95% · Gold ≥ 70% · Red below 70% or paused · Gray unknown
                </p>
              )}
              {detail === 'findings' && (
                <p className="fine">Red ! observed · Gold ? possible. Select a machine for details.</p>
              )}
              {layers.map(([id, label, Icon]) => (
                <Toggle
                  key={id}
                  value={!!(id === 'foundations' ? decked : filters[id])}
                  onChange={(v) => {
                    filter({ ...filters, [id]: v })
                    if (mode === 'inventory') view('map')
                  }}
                >
                  <Icon />
                  {label}
                </Toggle>
              ))}
            </section>
            <section className="plan-section">
              <h2>Height</h2>
              <Select
                label="Height"
                value={filters.height}
                onChange={(height) => {
                  filter({ ...filters, height })
                  if (mode === 'inventory') view('map')
                }}
                options={[
                  ['all', 'All levels'],
                  ...levels.map((z) => [z, `${z} to ${z + 8} m`] as const),
                ]}
              />
            </section>
          </details>
          {world.source !== 'blueprint' && (
            <SiteList
              stamp={(file) => load(file, false, true)}
              sites={shelf}
              project={project}
              begin={(input) => startSite(input)}
              map={() => {
                choose('map')
                areas.focus(undefined)
                mark(undefined)
              }}
              show={(p, i) => {
                choose('map')
                areas.focus(undefined)
                mark(undefined)
                shelf.center(p)
                selectTool('site')
                shelf.revisit(i)
              }}
            />
          )}
          {world.source !== 'sample' && (
            <section className="plan-section">
              <label className="button file-button full">
                <FileDiff /> Compare snapshots
                <input
                  type="file"
                  accept=".sav,.sbp"
                  onChange={(e) => {
                    load(e.target.files?.[0], true)
                    e.target.value = ''
                  }}
                />
              </label>
            </section>
          )}
        </Sidebar>
      )}
      <Tabs
        label="Explorer views"
        value={mode}
        onChange={choose}
        tabs={modes}
        className="view-tabs surface"
      />
      {areas.draft && (
        <AreaReport world={world} areas={areas} project={project} show={displayArea} onGuide={onGuide} />
      )}
      {!checking && !removed && mode !== 'inventory' && !survey && tool === 'inspect' && (
        <AreaBar areas={areas} clear={() => selectArea()} />
      )}
      {survey ? (
        active &&
        layout && (
          <Suspense fallback={<div className="loading">Opening street view…</div>}>
            <FactoryView
              name={world.name}
              layout={layout}
              onPick={pick}
              onFallback={() => walk(undefined)}
              onExitStreet={() => {
                walk(undefined)
                selectTool(shelf.draft ? 'site' : 'inspect')
              }}
            />
          </Suspense>
        )
      ) : mode === 'inventory' ? (
        <Inventory
          key={scope.name + String(flagged)}
          world={scope}
          flagged={flagged}
          onFilter={() => flag(false)}
          inspect={pick}
          issues={issues}
          causes={causes}
          forecasts={forecasts}
          review={startReview}
          hidden={review.hidden.length}
          manage={() => review.manage(true)}
        />
      ) : !visible &&
        !shelf.placed.length &&
        !(mode === 'map' && (atlas || areas.current || tool === 'area')) ? (
        <div className="surface loading">
          No supported objects in these layers.{' '}
          <Button onClick={() => filter({ ...defaults, foundations: true })}>Show all</Button>
        </div>
      ) : mode === 'map' ? (
        <>
          <FactoryMap
            vents={vents}
            fitSite={fitSite && !storageStop}
            detail={
              storageStop
                ? 'products'
                : checking
                  ? checkCode === 'roof'
                    ? 'exhaust'
                    : 'products'
                  : without
                    ? 'efficiency'
                    : detail
            }
            findings={findings}
            selected={storageStop?.id ?? review.step?.focusId ?? selected}
            traced={review.trace ?? (without ? without.traced : traced)}
            world={without?.world ?? shown}
            onPick={without ? (id) => id && toggleRemoved(id) : pick}
            onPath={without ? toggleRemoved : undefined}
            frame={reviewFrame ?? frame}
            marker={stopAt ?? review.marker ?? marker}
            grid={grid && tool !== 'plan'}
            background={bg}
            terrain={terrain}
            restricted={restricted}
            nodes={checking || storageStop ? [] : nodes}
            tool={storageStop ? 'inspect' : tool}
            measure={measure}
            onPosition={position}
            overlay={
              checking || storageStop
                ? undefined
                : areas.overlay(
                    (...now) => {
                      if (world.source !== 'blueprint') plan.overlay(...now)
                      ;(tool === 'draw' ? draw : shelf).overlay(...now)
                    },
                    tool === 'area' ? measure[0] : undefined,
                  )
            }
          />
          {!checking && !storageStop && !without && (
            <div className="map-tools surface">
              {areas.current ? null : marker || shelf.frame ? (
                <IconButton
                  label="Clear map focus"
                  onClick={() => {
                    mark(undefined)
                    shelf.center(undefined)
                    pick(null)
                  }}
                >
                  <Focus />
                </IconButton>
              ) : (
                atlas && (
                  <IconButton
                    label={all ? 'Fit to buildings' : 'Show whole map'}
                    onClick={() => {
                      shelf.center(undefined)
                      overview(!all)
                      if (!all && bg === 'plain') changeBase(picture)
                    }}
                  >
                    {all ? <Focus /> : <Earth />}
                  </IconButton>
                )
              )}
              {atlas && (
                <IconButton
                  label="Topographic map"
                  aria-pressed={base === 'topo'}
                  onClick={() => {
                    changeBase(base === 'topo' ? picture : 'topo')
                    if (world.source === 'sample' && bg === 'plain') overview(true)
                  }}
                >
                  <Mountain />
                </IconButton>
              )}
              {world.source !== 'blueprint' && (
                <IconButton
                  label="Select factory area"
                  aria-pressed={tool === 'area'}
                  onClick={() => (tool === 'area' ? choose('map') : beginArea())}
                >
                  <Scan />
                </IconButton>
              )}
              {world.source !== 'blueprint' && (
                <IconButton
                  label="Place plan on map"
                  aria-pressed={tool === 'site'}
                  onClick={() => {
                    if (tool === 'site') {
                      shelf.cancel()
                      selectTool('inspect')
                    } else startSite()
                  }}
                >
                  <MapPinned />
                </IconButton>
              )}
              {world.source !== 'blueprint' && (
                <IconButton
                  label="Plan the map in squares"
                  aria-pressed={tool === 'plan'}
                  onClick={() => {
                    if (tool === 'plan') {
                      selectTool('inspect')
                      return
                    }
                    shelf.cancel()
                    clearFrame()
                    areas.focus(undefined)
                    // The squares cover the whole world, so start with all of it.
                    if (atlas) overview(true)
                    if (bg === 'plain' && atlas) changeBase(picture)
                    selectTool('plan')
                  }}
                >
                  <LayoutGrid />
                </IconButton>
              )}
              {isDesktop && !world.shared && world.source !== 'blueprint' && (
                <IconButton
                  label="Draw a platform or road"
                  aria-pressed={tool === 'draw'}
                  onClick={() => {
                    shelf.cancel()
                    draw.clear()
                    setGrid(true)
                    selectTool(tool === 'draw' ? 'inspect' : 'draw')
                  }}
                >
                  <PenLine />
                </IconButton>
              )}
              {isDesktop && !world.shared && world.source === 'save' && (
                <IconButton
                  label="Go here in the game"
                  aria-pressed={tool === 'go'}
                  onClick={() => {
                    shelf.cancel()
                    aim(undefined)
                    selectTool(tool === 'go' ? 'inspect' : 'go')
                  }}
                >
                  <Navigation />
                </IconButton>
              )}
              <IconButton
                label="Street view"
                disabled={terrain.loading && bg !== 'plain'}
                aria-pressed={tool === 'walk'}
                onClick={() => {
                  shelf.cancel()
                  selectTool(tool === 'walk' ? 'inspect' : 'walk')
                }}
              >
                <Footprints />
              </IconButton>
              {canTry && (
                <IconButton label="Try removing something" onClick={() => tryWithout()}>
                  <Unplug />
                </IconButton>
              )}
              <IconButton
                label="Measure distance"
                aria-pressed={tool === 'measure'}
                onClick={() => {
                  shelf.cancel()
                  selectTool(tool === 'measure' ? 'inspect' : 'measure')
                  tape([])
                }}
              >
                <Ruler />
              </IconButton>
            </div>
          )}
          {tool === 'plan' && <PlanPanel plan={plan} onClose={() => selectTool('inspect')} />}
          {tool === 'draw' && <DrawPanel draw={draw} onClose={() => selectTool('inspect')} />}
          {tool === 'go' && (
            <GoHere
              target={target}
              onClose={() => {
                mark(undefined)
                selectTool('inspect')
              }}
            />
          )}
          {tool === 'area' && (
            <div className="trace-note surface row">
              {measure.length ? 'Select the opposite corner' : 'Select the first corner of your factory'}
              <IconButton label="Cancel area selection" onClick={() => selectTool('inspect')}>
                <X />
              </IconButton>
            </div>
          )}
          {tool === 'site' && (
            <SiteTools
              key={shelf.draft?.id}
              sites={shelf}
              atlas={bg === 'plain' ? undefined : atlas}
              fog={world.fog}
              limit={restricted}
              walk={walk}
              onClose={() => {
                shelf.cancel()
                selectTool('inspect')
              }}
            />
          )}
          {tool === 'walk' && (
            <div className="trace-note surface row">
              Click the ground to enter street view
              <IconButton label="Cancel street view" onClick={() => selectTool('inspect')}>
                <X />
              </IconButton>
            </div>
          )}
          {tool === 'measure' && (
            <div className="trace-note surface row">
              {measure.length === 0
                ? 'Click the start of your route'
                : measure.length === 1
                  ? 'Click the destination'
                  : 'Click to measure another route'}
              <IconButton label="Finish measuring" onClick={() => selectTool('inspect')}>
                <X />
              </IconButton>
            </div>
          )}
        </>
      ) : (
        active &&
        layout && (
          <Suspense fallback={<p className="loading">Opening 3D view…</p>}>
            <FactoryView
              layout={layout}
              name={world.name}
              selected={selected}
              onPick={pick}
              focusOnSelect
              onFallback={() => view('map')}
            />
          </Suspense>
        )
      )}
      {picker === 'resources' && (
        <ResourceSurvey
          world={world}
          nodes={discovered}
          near={marker ?? factoryFrame}
          limited={restricted}
          filter={resource}
          miner={project.miner}
          close={() => showPicker(undefined)}
          choose={showNode}
          inspect={(v) => {
            showPicker(undefined)
            pickNode(v)
          }}
        />
      )}
      {node && atlas && (
        <ResourceInfo
          node={node}
          preferences={project}
          source={source}
          world={world}
          atlas={atlas}
          close={() => pickNode(undefined)}
          planHere={() => startSite({ project }, node)}
          split={(p) => {
            pickNode(undefined)
            onGuide(p)
          }}
          find={() => showNode(node)}
        />
      )}

      {traced && tool === 'inspect' && place && (
        <div className="trace-note surface row">
          <span>
            {nameOfPlace(place)} · {traced.size - 1} {direction} links
          </span>
          <IconButton label="Clear trace" onClick={() => pick(null)}>
            <X />
          </IconButton>
        </div>
      )}
      {picker === 'rail' && (
        <Railway world={world} find={locate} onClose={() => showPicker(undefined)} />
      )}
      {picker === 'coordinates' && <GoTo find={centerMap} onClose={() => showPicker(undefined)} />}
      {review.managing && <SetAside reader={review} />}
      {place && opened && (
        <Inspector
          p={place}
          hidden={review.hidden}
          stock={forecasts.filter((f) => f.id === place.id)}
          remove={canTry && place.kind !== 'vehicle' ? () => tryWithout(place.id) : undefined}
          cause={causes.find((c) => c.affected.includes(place.id))}
          review={(f) => startReview([f])}
          outlets={vents.get(place.id)?.locations.length ?? 0}
          locate={() => locate(place.id)}
          issues={issues}
          onClose={() => open(false)}
          onPlan={onPlan}
          focus={() => focus(null)}
          trace={focus}
        />
      )}
      {local && (
        <LocalSaves
          canCompare={world.source === 'save'}
          onClose={() => chooseLocal(false)}
          onOpen={load}
        />
      )}
      {second && <Changes first={world} second={second} onClose={() => compare(null)} />}
    </>
  )
}
