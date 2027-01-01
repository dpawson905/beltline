import { useEffect, useMemo, useState } from 'react'
import {
  Route as RouteIcon,
  PackageCheck,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  ScanSearch,
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  Footprints,
  MapPinned,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react'
import { fmt, IRON_ORE, nameOf, unit } from '../core/catalog'
import { readProject, type Project } from '../core/project'
import type { BlueprintOptions } from '../core/blueprint'
import Connection, { Remainder, Service, Shortage } from './Connection'
import { readFeeds, type Delivery, type Feed } from '../core/delivery'
import { connected, depot, withDeliveries } from './deliveries'
import { saveText } from '../core/export'
import { Packing } from './PackingPanel'
import { stores, type Pickup } from './packing'
import { Button, IconButton, Select } from '../components/UI'
import type { World } from './data'
import { floorPreview, iconFor, landing, siteLevels } from './siteFloor'
import { useMapIcons, type Cursor } from './FactoryMap'
import { type Atlas, type ResourceNode, pointer } from './land'
import {
  ironFeed,
  initialPin,
  placeTemplate,
  siteOverlay,
  siteTemplate,
  turnPin,
  type Pin,
  type Site,
  type Preview,
} from './site'
import { blueprintTemplate, siteGeometry } from './blueprintSite'
import { useArt, type ArtCatalog } from '../core/art'
import { DEFAULT_SMOKE } from '../core/roof'
import { screenSites } from './screen'
import type { Survey } from './survey'

export type SiteRequest = {
  feeds?: Feed[]
  blueprint?: World
  fromGuide?: boolean
  project: Project
  module?: number
  options?: BlueprintOptions
}
type Draft = SiteRequest & { id: string; pin?: Pin; turn: number; editIndex?: number }
const key = (w: World) => 'beltline.sites.v1:' + w.source + ':' + (w.session || w.name)
function restore(world: World): Site[] {
  try {
    const list = JSON.parse(localStorage.getItem(key(world)) ?? '[]')
    if (!Array.isArray(list)) return []
    const ids = new Set<string>()
    return list.slice(0, 64).flatMap((r) => {
      try {
        const p = r.pin
        if (!p || ![p.x, p.y, p.z, p.turn, r.module].every(Number.isFinite)) return []
        const id =
          typeof r.id === 'string' && r.id.length <= 120 && r.id && !ids.has(r.id)
            ? r.id
            : crypto.randomUUID()
        ids.add(id)
        const entry = {
          id,
          feeds: readFeeds(r.feeds),
          blueprint: r.blueprint ? siteGeometry(r.blueprint) : undefined,
          fromGuide: r.fromGuide === true,
          pin: p,
          project: readProject(r.project),
          module: r.module,
          options: r.options,
        }
        return prepare(entry).template ? [entry] : []
      } catch {
        return []
      }
    })
  } catch {
    return []
  }
}
export function siteFrame(p: Preview) {
  const xs = p.tiles.map((t) => t.x),
    ys = p.tiles.map((t) => t.y)
  for (const m of p.layout.machines) {
    xs.push(m.x)
    ys.push(m.z)
  }
  for (const l of p.layout.lines)
    for (const [x, , z] of l.points) {
      xs.push(x)
      ys.push(z)
    }
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys)
  return {
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    z: p.pin.z,
    width: Math.max(64, right - left + 32),
    depth: Math.max(60, bottom - top + 32),
    height: p.layout.height,
  }
}
function routeFrame(a: Preview, b: Preview) {
  const first = siteFrame(a),
    last = siteFrame(b)
  return {
    ...first,
    x: (first.x + last.x) / 2,
    y: (first.y + last.y) / 2,
    width: Math.abs(first.x - last.x) + Math.max(first.width, last.width) + 32,
    depth: Math.abs(first.y - last.y) + Math.max(first.depth, last.depth) + 32,
  }
}
function prepare(draft?: SiteRequest, art?: ArtCatalog | null) {
  if (!draft) return {}
  try {
    if (draft.blueprint)
      return {
        template: blueprintTemplate(draft.blueprint, draft.project.route?.smoke ?? DEFAULT_SMOKE, art),
      }
    return { template: siteTemplate(draft.project, draft.module, draft.options, draft.fromGuide) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Could not place this plan.' }
  }
}
export function useSites(world: World, atlas: Atlas | undefined, limit: boolean, project: Project) {
  const art = useArt()
  const storage = useMemo(() => stores(world, atlas, limit), [world, atlas, limit])
  const [pickup, showPickup] = useState<Pickup>()
  const [session, load] = useState(() => ({ world, list: restore(world) }))
  const [draft, change] = useState<Draft>()
  const [floor, level] = useState(1)
  const [error, fail] = useState('')
  const [advice, suggest] = useState('')
  const [focus, setFocus] = useState<ReturnType<typeof siteFrame>>()
  const center = (p?: Preview) => setFocus(p ? siteFrame(p) : undefined)
  const list = session.world === world ? session.list : []
  useEffect(() => {
    load({ world, list: restore(world) })
    center(undefined)
    change(undefined)
    fail('')
    showPickup(undefined)
  }, [world])
  const positioned = useMemo(() => {
    const all: Preview[] = []
    for (const p of list) {
      const { template } = prepare(p, art)
      if (template) all.push(placeTemplate(template, p.pin, world, atlas, limit, all))
    }
    return all
  }, [list, atlas, limit, world, art])
  const { template, error: invalid } = useMemo(
    () => prepare(draft, art),
    [art, draft?.blueprint, draft?.project, draft?.module, draft?.options, draft?.fromGuide],
  )
  const pin = draft?.pin
  const others = useMemo(
    () =>
      draft?.editIndex === undefined ? positioned : positioned.filter((_, i) => i !== draft.editIndex),
    [positioned, draft?.editIndex],
  )
  const preview = useMemo(
    () => (template && pin ? placeTemplate(template, pin, world, atlas, limit, others) : undefined),
    [template, pin, world, atlas, limit, others],
  )
  const placed = useMemo(() => (preview ? [...others, preview] : others), [others, preview])
  const cut = useMemo(() => (preview ? floorPreview(preview, floor) : undefined), [preview, floor])
  const keys = useMemo(
    () =>
      cut && (floor || cut.floorCount === 1)
        ? Array.from(new Set(cut.layout.machines.map(iconFor).filter((id): id is string => !!id)))
        : [],
    [cut, floor],
  )
  const icons = useMapIcons(keys)
  const nodes = useMemo(() => positioned.map((value, i) => depot(value, list[i])), [positioned, list])
  const active = useMemo(() => {
    if (!draft || !preview) return nodes
    const next = depot(preview, draft)
    return draft.editIndex === undefined ? [...nodes, next] : nodes.with(draft.editIndex, next)
  }, [nodes, draft, preview])
  const network = useMemo(() => connected(active), [active])
  const overlay = useMemo(() => {
    const hidden = new Set(
      active
        .filter((s, i) => (s.id === draft?.id ? !!preview?.hidden : !!positioned[i]?.hidden))
        .map((s) => s.id),
    )
    return withDeliveries(
      siteOverlay(
        cut ? [...others, cut] : others,
        !preview ? template : undefined,
        draft?.turn,
        icons,
        cut,
      ),
      network.routes,
      hidden,
    )
  }, [others, template, preview, cut, icons, draft?.turn, active, draft?.id, network, positioned])
  function update(rows: Site[]) {
    try {
      localStorage.setItem(key(world), JSON.stringify(rows))
    } catch {
      fail('Browser storage is full. Export your existing sites and free up space before saving.')
      return false
    }
    load({ world, list: rows })
    fail('')
    return true
  }
  function start(input: SiteRequest = { project }, node?: ResourceNode) {
    level(1)
    showPickup(undefined)
    const shape = prepare(input).template
    const pin = node
      ? shape?.feed
        ? initialPin({ ...node, known: true }, 0, node, shape)
        : initialPin({ x: node.x + 24, y: node.y, z: node.z, known: true })
      : undefined
    if (pin && shape) {
      const test = placeTemplate(shape, pin, world, atlas, limit)
      if (test.high !== undefined) pin.z = Math.ceil(test.high + 1)
    }
    suggest('')
    const guide =
      input.fromGuide && input.project.guide ? { ...input.project.guide, done: [] } : undefined
    const snapshot = { ...input.project, notes: '', checked: [], guide, otherGuide: undefined }
    change({ ...input, id: crypto.randomUUID(), project: snapshot, turn: 0, pin })
    fail('')
  }
  function position(spot: Cursor, n?: ResourceNode) {
    if (!draft || !template) return
    suggest('')
    if (atlas && limit && !spot.known) {
      fail('Choose an explored spot.')
      return
    }
    const node =
      n?.item === IRON_ORE && template.layout.machines.some((m) => m.id === 'mine') ? n : undefined
    const pin = initialPin(spot, draft.turn, node, template)
    const test = placeTemplate(template, pin, world, atlas, limit)
    if (test.high !== undefined) pin.z = Math.ceil(test.high + 1)
    fail('')
    change({ ...draft, pin })
  }
  function improve() {
    if (!template || !draft || !atlas || !pin) return
    const candidates = screenSites(template, world, atlas, limit, pin, 2, others, pin.node)
    const best = candidates[0]
    if (!best) {
      fail('No complete site with clear exhaust here. Try another explored area.')
      return
    }
    fail('')
    const turn = best.clockwiseDegrees / 90
    change({ ...draft, turn, pin: { x: best.x, y: best.y, z: best.deckZ, turn, node: pin.node } })
    suggest(
      'Best of ' +
        candidates.length +
        ' positions · ' +
        fmt(best.distance, 1) +
        ' m from your pin. Checked overlaps first, then slope and distance.',
    )
  }
  function adjust(i: number) {
    suggest('')
    if (!draft || !pin) return
    change({ ...draft, pin: { ...pin, z: pin.z + i } })
  }
  function rotate() {
    suggest('')
    if (!draft) return
    const next = pin ? turnPin(pin, template) : undefined
    change({ ...draft, turn: (draft.turn + 1) % 4, pin: next })
  }
  function save() {
    if (!draft || !preview || !pin) return
    if (draft.editIndex === undefined && list.length >= 64) {
      fail('This map already has 64 site plans. Remove one to continue.')
      return
    }
    const { project, options } = draft
    const entry = {
      id: draft.id,
      feeds: draft.feeds ?? [],
      project,
      options,
      pin,
      blueprint: draft.blueprint,
      fromGuide: draft.fromGuide,
      module: draft.module ?? 0,
    }
    const success = update(
      draft.editIndex === undefined
        ? [...list, entry]
        : list.map((s, i) => (i === draft.editIndex ? entry : s)),
    )
    const sender = positioned[list.findIndex((s) => s.id === entry.feeds[0]?.source)]
    if (success && sender) setFocus(routeFrame(sender, preview))
    return success
  }
  function revisit(index: number) {
    const target = list[index]
    if (!target) return
    level(1)
    suggest('')
    fail('')
    showPickup(undefined)
    change({ ...target, editIndex: index, turn: target.pin.turn })
  }
  function remove(index: number) {
    if (draft?.editIndex !== undefined) cancel()
    const id = list[index].id
    update(
      list
        .filter((_, i) => index !== i)
        .map((s) => ({ ...s, feeds: s.feeds.filter((f) => f.source !== id) })),
    )
    center(undefined)
  }
  function cancel() {
    change(undefined)
    fail('')
    suggest('')
    showPickup(undefined)
  }
  function setFeeds(id: string, feeds: Feed[]) {
    const fresh = connected(nodes.map((n) => (n.id === id ? { ...n, feeds } : n)))
    if (fresh.warning) {
      fail(fresh.warning)
      return false
    }
    return update(list.map((s) => (s.id === id ? { ...s, feeds } : s)))
  }
  function focusRoute(route: Delivery) {
    const source = positioned[list.findIndex((s) => s.id === route.source)]
    const target = positioned[list.findIndex((s) => s.id === route.target)]
    if (source && target) setFocus(routeFrame(source, target))
  }
  const frame = focus
  const exportSites = () =>
    saveText(
      JSON.stringify(
        {
          format: 'beltline.sites',
          version: 1,
          world: world.name,
          units: 'm, X east, Y south, Z up',
          transfers: connected(nodes).routes,
          sites: list.map((s, i) => ({ ...s, layout: positioned[i]?.layout })),
        },
        null,
        2,
      ),
      world.name + ' - Sites.json',
      'application/json',
    )
  return {
    storage,
    pickup,
    showPickup,
    nodes,
    network,
    setFeeds,
    focusRoute,
    list,
    positioned,
    placed,
    draft,
    cut,
    floor,
    level,
    revisit,
    preview,
    template,
    overlay,
    adjust,
    improve,
    advice,
    position,
    start,
    remove,
    rotate,
    save,
    cancel,
    frame,
    center,
    exportSites,
    select: (index: number) => {
      if (draft) change({ ...draft, module: index, pin: undefined })
    },
    error: invalid || error,
  }
}
type Shelf = ReturnType<typeof useSites>
export function SiteList({
  sites,
  project,
  begin,
  show,
  stamp,
  map,
}: {
  stamp: (f: File | undefined) => void
  sites: Shelf
  project: Project
  begin: (request?: SiteRequest) => void
  show: (p: Preview, i: number) => void
  map: () => void
}) {
  const [link, connect] = useState<Delivery | 'new'>()
  const available = sites.nodes.some((n) => Object.keys(n.outputs).length)
  const locate = (r: Delivery) => {
    map()
    sites.focusRoute(r)
  }
  return (
    <section className="plan-section site-list">
      <h2>
        Site plans <span>{sites.positioned.length}</span>
      </h2>
      <Button className="full" onClick={() => begin()}>
        <MapPinned />
        Place current plan
      </Button>
      <small>
        {project.name} · {nameOf(project.product)}
      </small>
      <label className="button file-button full">
        <MapPinned />
        Place a blueprint
        <input
          type="file"
          accept=".sbp"
          aria-label="Place a blueprint on this map"
          onChange={(e) => {
            stamp(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </label>
      {sites.error && !sites.draft && (
        <p role="alert" className="error">
          {sites.error}
        </p>
      )}
      {sites.positioned.map((s, i) => (
        <div key={i} className="pinned-site row">
          <button onClick={() => show(s, i)}>
            {sites.nodes.length > 1 ? i + 1 + ' · ' : ''}
            {s.title}
            <small>
              X {s.pin.x} · Y {s.pin.y} · Z {s.pin.z}
            </small>
          </button>
          <IconButton label={'Remove site ' + (i + 1)} onClick={() => sites.remove(i)}>
            <Trash2 />
          </IconButton>
        </div>
      ))}
      {!sites.draft && available && (
        <Button className="full" onClick={() => connect('new')}>
          <RouteIcon />
          Link production sites
        </Button>
      )}
      {!sites.draft && sites.network.warning && <p className="problem">{sites.network.warning}</p>}
      {!sites.draft &&
        sites.network.routes.map((r, i) => {
          const a = sites.nodes.findIndex((n) => n.id === r.source),
            b = sites.nodes.findIndex((n) => n.id === r.target)
          const account = sites.network.accounts.get(r.target)!
          return (
            <div className="saved-delivery" key={r.source + '-' + r.target}>
              <div className="row">
                <button
                  className="focus-delivery"
                  aria-label={'Show route ' + (i + 1)}
                  onClick={() => locate(r)}
                >
                  <RouteIcon />
                  Site {a + 1} → Site {b + 1}
                </button>
                <IconButton label={'Edit route ' + (i + 1)} onClick={() => connect(r)}>
                  <SlidersHorizontal />
                </IconButton>
              </div>
              <Service route={r} />
              <Shortage account={account} />
              <Remainder account={sites.network.accounts.get(r.source)!} />
            </div>
          )
        })}
      {link && sites.nodes.length > 0 && (
        <Connection
          nodes={sites.nodes}
          project={project}
          begin={begin}
          edit={link === 'new' ? undefined : link}
          close={() => connect(undefined)}
          save={(id, feeds) => {
            if (!sites.setFeeds(id, feeds)) return false
            const f = feeds.at(-1)
            if (f) locate({ source: f.source, target: id, lines: [], feed: f })
            return true
          }}
        />
      )}
      {sites.positioned.length > 0 && (
        <Button className="full" onClick={sites.exportSites}>
          <Download />
          Export sites
        </Button>
      )}
    </section>
  )
}
export function SiteTools({
  sites,
  onClose,
  walk,
  atlas,
  fog,
  limit,
}: {
  sites: Shelf
  onClose: () => void
  walk: (s: Survey) => void
  atlas?: Atlas
  fog?: Uint8Array
  limit: boolean
}) {
  const { template: t, draft, preview: p } = sites
  const [folded, fold] = useState(false)
  const [packing, pack] = useState(false)
  if (!draft) return null
  if (packing && t?.supplies && p)
    return (
      <div className="site-tools surface">
        <Packing
          supplies={t.supplies}
          title={t.title}
          storage={sites.storage}
          origin={p.anchor}
          pickup={sites.pickup}
          focus={sites.showPickup}
          limit={limit}
          close={() => {
            pack(false)
            sites.showPickup(undefined)
          }}
        />
      </div>
    )
  const levels = p ? siteLevels(p) : []
  const spot = p ? landing(p, sites.floor) : undefined
  if (folded)
    return (
      <div className="site-tools surface site-folded">
        <Button onClick={() => fold(false)}>
          <ChevronDown /> Site controls
        </Button>
      </div>
    )
  const supply = p?.locked && p.pin.node && ironFeed(p.feed, p.pin.node.purity)
  const conflict = p && (p.conflicts || p.hidden || (p.high !== undefined && p.high > p.pin.z - 1))
  function inspect() {
    if (!p) return
    const spot = landing(p, sites.floor)
    const at = pointer(spot.x, spot.y, atlas, fog, limit)
    if (!at.known && atlas) return
    walk({ at, heading: p.anchor, deck: spot.deck })
  }
  return (
    <div className="site-tools surface">
      <div className="row">
        <h3>{t?.title ?? 'Place current plan'}</h3>
        <IconButton label="Collapse site controls" onClick={() => fold(true)}>
          <ChevronUp />
        </IconButton>
        <IconButton label="Close site preview" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      {sites.error && <p className="error">{sites.error}</p>}
      {t && (
        <>
          {t.moduleCount > 1 && (
            <Select
              label="Blueprint module"
              value={draft.module || 1}
              options={Array.from({ length: t.moduleCount }, (_, i) => [
                i + 1,
                'Module ' + (i + 1) + ' of ' + t.moduleCount,
              ])}
              onChange={(v) => sites.select(+v)}
            />
          )}
          <p>
            {t.nx} × {t.ny} tiles · {t.floorCount} {t.floorCount === 1 ? 'floor' : 'floors'} ·{' '}
            {90 * draft.turn}°
          </p>
          {p && levels.length > 1 && (
            <Select
              label="Preview floor"
              value={sites.floor}
              onChange={(v) => sites.level(Number(v))}
              options={[
                [0, 'All floors'],
                ...levels.map(
                  (h, i) =>
                    [
                      i + 1,
                      'F' +
                        (i + 1) +
                        (i === levels.length - 1 ? ' · Roof' : '') +
                        ' · Z ' +
                        fmt(h) +
                        ' m',
                    ] as const,
                ),
              ]}
            />
          )}
          {!!draft.feeds?.length && (
            <div className="draft-delivery">
              <b>
                {t.single
                  ? nameOf(t.single.machine) + ' · ' + fmt(t.single.clock, 4) + '% clock'
                  : 'Receiving site'}
              </b>
              {t.single && <small>{nameOf(t.single.recipe)} recipe</small>}
              {Object.entries(t.trade.outputs).map(([k, v]) => (
                <small key={k}>
                  {fmt(v * (p ? sites.network.accounts.get(draft.id)!.coverage : 1), 3)} {nameOf(k)}{' '}
                  {unit(k)}
                </small>
              ))}
              {p ? (
                <>
                  {sites.network.routes
                    .filter((r) => r.target === draft.id)
                    .map((r) => (
                      <Service key={r.source} route={r} />
                    ))}
                  <Shortage account={sites.network.accounts.get(draft.id)!} />
                  <small>Direct distances only. Survey the route in game.</small>
                </>
              ) : (
                <small>Pick a site to compare transfers.</small>
              )}
            </div>
          )}
          {!!draft.blueprint && (
            <small>
              Designer footprint · Machines, routes and foundations. Check any walls or supports in game.
            </small>
          )}
          {p ? (
            <>
              <small>
                First tile · X {fmt(p.pin.x, 0)} · Y {fmt(p.pin.y, 0)}
              </small>
              <div className="row pin-height">
                Base Z {fmt(p.pin.z)} m
                <IconButton label="Lower deck" onClick={() => sites.adjust(-1)}>
                  <ArrowDown />
                </IconButton>
                <IconButton label="Raise deck" onClick={() => sites.adjust(1)}>
                  <ArrowUp />
                </IconButton>
              </div>
              {p.high !== undefined && (
                <small>
                  Surface ≈ {fmt(p.low!, 1)} to {fmt(p.high, 1)} m
                </small>
              )}
              {sites.cut?.terminals?.length ? (
                <details className="site-ends">
                  <summary>{sites.cut.terminals.length} belt ends · In / Out</summary>
                  {sites.cut.terminals.map((v, i) => (
                    <small key={i}>
                      {v.entry ? 'Input' : 'Output'}
                      {v.item ? ' · ' + nameOf(v.item) : ''}
                      {v.rate ? ' · ' + fmt(v.rate, 3) + '/min' : ''} · X {fmt(v.x, 1)} · Y {fmt(v.y, 1)}{' '}
                      · Z {fmt(v.z, 1)}
                    </small>
                  ))}
                </details>
              ) : null}
              {p.locked && <small>Miner anchored to iron node</small>}
              {p.feedLiftMeters && (
                <small className={p.feedLiftMeters > 48 ? 'danger' : ''}>
                  Ore feed · {p.feedLiftMeters} m lift
                  {p.feedLiftMeters > 48 ? ' · Use stages or two lift floor holes.' : ''}
                </small>
              )}
              {supply && <small className={supply.warning ? 'danger' : ''}>{supply.text}</small>}
              <small className={conflict ? 'danger' : ''}>
                {p.internal
                  ? 'An internal foundation may cap a vent. Edit the blueprint before placing.'
                  : p.exhaust
                    ? 'A deck may cover ' +
                      p.exhaust +
                      ' exhaust vent' +
                      (p.exhaust === 1 ? '' : 's') +
                      '. Move the site to keep them open.'
                    : p.hidden
                      ? 'Part of this site has unknown terrain.'
                      : p.conflicts
                        ? p.conflicts + ' possible overlaps with buildings or routes.'
                        : conflict
                          ? 'Raise the deck above the surface.'
                          : 'Check belt clearance and obstacles in game.'}
              </small>
              {atlas && (
                <Button className="full nearby" onClick={sites.improve}>
                  <ScanSearch />
                  {p.locked ? 'Best rotation' : 'Find nearby fit'}
                </Button>
              )}
              {t.supplies && (
                <Button className="full nearby" onClick={() => pack(true)}>
                  <PackageCheck />
                  Pack for this site
                </Button>
              )}
              <small>{sites.advice || 'Click again to move the preview.'}</small>
            </>
          ) : (
            <p>Pick the first foundation on the map. The center snaps to the 8 m grid.</p>
          )}
          <div className="row">
            <IconButton label="Rotate site 90 degrees" onClick={sites.rotate}>
              <RotateCw />
            </IconButton>
            {p && (
              <>
                <IconButton
                  label="Walk the site"
                  disabled={!!atlas && !!spot && !pointer(spot.x, spot.y, atlas, fog, limit).known}
                  onClick={inspect}
                >
                  <Footprints />
                </IconButton>
                <Button
                  className="primary"
                  onClick={() => {
                    if (sites.save()) onClose()
                  }}
                >
                  <Check />
                  {draft.editIndex !== undefined ? 'Update site' : 'Keep site'}
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  )
}
