import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Box, ChevronRight, Factory, Scan, Trash2, X } from 'lucide-react'
import { AmountInput, Button, IconButton, Modal, Select, Toggle } from '../components/UI'
import { fmt, nameOf, unit, type Amounts } from '../core/catalog'
import type { Project } from '../core/project'
import { areaBalance, areaWorld, rebuildArea, rectangle, type Area } from './areas'
import type { World } from './data'
import type { Cursor, Overlay } from './FactoryMap'

const storage = (w: World) => 'beltline.areas.v1:' + w.source + ':' + (w.session || w.name)
function restore(w: World): Area[] {
  try {
    const rows: Area[] = JSON.parse(localStorage.getItem(storage(w)) ?? '[]')
    return rows
      .filter(
        (a) =>
          a &&
          typeof a.name === 'string' &&
          a.name.length <= 48 &&
          [a.west, a.east, a.north, a.south].every(Number.isFinite) &&
          a.west < a.east &&
          a.north < a.south,
      )
      .slice(0, 64)
  } catch {
    return []
  }
}
export function useAreas(world: World) {
  const [list, set] = useState(() => restore(world))
  const [current, focus] = useState<Area>()
  const [draft, review] = useState<Area>()
  const [error, fail] = useState('')
  useEffect(() => {
    set(restore(world))
    focus(undefined)
    review(undefined)
    fail('')
    // A friend's map renews itself. That is still the same world.
  }, [world.shared ? world.shared + world.name : world])
  const scope = useMemo(() => (current ? areaWorld(world, current) : world), [current, world])
  function persist(rows: Area[]) {
    try {
      localStorage.setItem(storage(world), JSON.stringify(rows))
      set(rows)
      fail('')
      return true
    } catch {
      fail('Browser storage is full. Free up space to save this area.')
      return false
    }
  }
  function keep(next: Area) {
    if (!list.includes(draft!) && list.length >= 64) {
      fail('Remove an area before saving another.')
      return false
    }
    if (!persist(list.includes(draft!) ? list.map((a) => (a === draft ? next : a)) : [...list, next]))
      return false
    focus(next)
    review(undefined)
    return true
  }
  function remove(a: Area) {
    if (persist(list.filter((v) => v !== a)) && a === current) focus(undefined)
  }
  function overlay(parent: Overlay, first?: Cursor): Overlay {
    return (ctx, k, x, y, pointer) => {
      parent(ctx, k, x, y, pointer)
      const area = first && pointer ? rectangle(first, pointer) : current
      if (!area) return
      const width = k * (area.east - area.west),
        height = k * (area.south - area.north)
      ctx.save()
      ctx.translate(x + k * area.west, y + k * area.north)
      ctx.strokeStyle = '#102431'
      ctx.lineWidth = 4
      ctx.strokeRect(0, 0, width, height)
      ctx.strokeStyle = '#ffc275'
      ctx.lineWidth = 2
      ctx.setLineDash([8, 5])
      ctx.strokeRect(0, 0, width, height)
      if (first) {
        ctx.fillStyle = '#ffbe6829'
        ctx.fillRect(0, 0, width, height)
        ctx.font = '600 14px Inter, sans-serif'
        ctx.textBaseline = 'middle'
        ctx.textAlign = 'left'
        const text = fmt(width / k, 1) + ' × ' + fmt(height / k, 1) + ' m'
        ctx.fillStyle = '#182439'
        ctx.fillRect(-1, -33, ctx.measureText(text).width + 20, 31)
        ctx.fillStyle = '#fff'
        ctx.fillText(text, 9, -17)
      }
      ctx.restore()
    }
  }
  return { scope, list, current, focus, draft, keep, remove, review, error, overlay, fail }
}

type Regions = ReturnType<typeof useAreas>
export function AreaList({
  areas,
  begin,
  select,
}: {
  areas: Regions
  begin: () => void
  select: (v?: Area) => void
}) {
  return (
    <section className="plan-section factory-areas">
      <h2>
        My factories
        <IconButton label="Draw a factory area" onClick={begin}>
          <Scan />
        </IconButton>
      </h2>
      {!areas.list.length && (
        <button className="metric" onClick={begin}>
          <Factory />
          Select a factory
          <ChevronRight />
        </button>
      )}
      {areas.list.map((a) => (
        <div className="area-entry row" key={a.name + a.west + a.north + areas.list.indexOf(a)}>
          <button type="button" aria-pressed={a === areas.current} onClick={() => select(a)}>
            <Factory />
            {a.name}
          </button>
          <IconButton label={'Review ' + a.name} onClick={() => areas.review(a)}>
            <ChevronRight />
          </IconButton>
          <IconButton label={'Remove area ' + a.name} onClick={() => areas.remove(a)}>
            <Trash2 />
          </IconButton>
        </div>
      ))}
      {areas.current && (
        <Button className="full" onClick={() => select()}>
          Show entire save
        </Button>
      )}
      {areas.error && !areas.draft && <p role="alert">{areas.error}</p>}
    </section>
  )
}
function Net({ title, amounts }: { title: string; amounts: Amounts }) {
  const entries = Object.entries(amounts)
  if (!entries.length) return null
  return (
    <details className="route-list">
      <summary>
        {title} ({entries.length})
      </summary>
      {entries.map(([id, n]) => (
        <div key={id} className="metric">
          {nameOf(id)}
          <b>
            {fmt(n)} {unit(id)}
          </b>
        </div>
      ))}
    </details>
  )
}
export function AreaReport({
  world,
  areas,
  project,
  show,
  onGuide,
}: {
  world: World
  areas: Regions
  project: Project
  show: (three: boolean) => void
  onGuide: (p: Project) => void
}) {
  const b = areas.draft!
  const [label, rename] = useState(b.name)
  const scope = useMemo(() => areaWorld(world, b), [world, b])
  const report = useMemo(() => areaBalance(scope), [scope])
  const [product, choose] = useState(report.targets[0] ?? '')
  const [all, include] = useState(false)
  const [target, set] = useState(report.outputs[product] ?? report.made[product] ?? 1)
  const result = useMemo<Partial<ReturnType<typeof rebuildArea>> & { error?: string }>(() => {
    if (!product) return {}
    try {
      return rebuildArea(report, project, b.name, product, target, all)
    } catch (e) {
      return { error: (e as Error).message }
    }
  }, [report, project, b.name, product, target, all])
  const name = label.trim() || b.name
  function save(model: boolean) {
    if (areas.keep({ ...b, name })) show(model)
  }
  const hasContents = !!(scope.places.length || scope.paths.length || scope.bases.length)
  return (
    <Modal
      title="Factory area"
      wide
      onClose={() => {
        areas.review(undefined)
        areas.fail('')
      }}
      actions={
        <>
          <Button disabled={!hasContents} onClick={() => save(true)}>
            <Box />
            Open in 3D
          </Button>
          <Button className="primary" onClick={() => save(false)}>
            <Scan />
            Save & focus
          </Button>
        </>
      }
    >
      <label className="area-name">
        Name
        <div className="field">
          <input
            aria-label="Factory name"
            value={label}
            maxLength={48}
            onChange={(e) => rename(e.target.value)}
          />
        </div>
      </label>
      <p>
        {fmt(b.east - b.west, 1)} × {fmt(b.south - b.north, 1)} m ·{' '}
        {fmt((b.east - b.west) * (b.south - b.north), 0)} m² · all heights
      </p>
      <div className="metric">
        Active recipes<b>{report.active} machines</b>
      </div>
      <div className="metric">
        On standby<b>{report.standby}</b>
      </div>
      <div className="metric">
        Findings<b>{report.issues.length}</b>
      </div>
      {!hasContents && <p>No buildings in this area. You can save it as a future site.</p>}
      <Net title="Supply needed per minute" amounts={report.inputs} />
      <Net title="Spare output per minute" amounts={report.outputs} />
      <p className="fine">
        Based on configured clocks and recipes. Excludes standby, mining and unrecognized recipes. Actual
        throughput depends on connections and available supply.
      </p>
      {product && (
        <section className="plan-section area-rebuild">
          <h3>Split into micro factories</h3>
          <div className="row">
            <Select
              label="Area product"
              options={report.targets.map((id) => [id, nameOf(id)])}
              value={product}
              onChange={(id) => {
                choose(id)
                set(report.outputs[id] ?? report.made[id])
              }}
            />
            <div className="field">
              <AmountInput
                label="Area target"
                min={0.01}
                max={100000}
                value={target}
                onChange={(v) => set(v!)}
                suffix={unit(product)}
              />
            </div>
          </div>
          {report.targets.some((v) => v !== product && report.outputs[v] >= 0.01) && (
            <Toggle value={all} onChange={include}>
              Keep other spare products
            </Toggle>
          )}
          <p>
            Creates a new plan using the area’s recipes. The guide recalculates machines at up to 100%
            and puts exhaust on the roof.
            {report.mixed
              ? ' If recipes differ, it picks the one with the largest configured output.'
              : ''}
          </p>
          {result.g && result.project && (
            <>
              <div className="metric">
                {result.g.active.blocks.length} build blocks · {fmt(result.g.active.count)} machines
                <b>
                  {result.g.active.floors} {result.g.active.floors === 1 ? 'floor' : 'floors'}
                </b>
              </div>
              <Button
                className="full primary"
                onClick={() => {
                  if (!areas.keep({ ...b, name })) return
                  show(false)
                  onGuide({ ...result.project!, name })
                }}
              >
                Create micro guide
                <ArrowRight />
              </Button>
            </>
          )}
          {result.error && (
            <p role="alert" className="error">
              {result.error}
            </p>
          )}
        </section>
      )}
      <small>
        Area bounds · X {fmt(b.west, 1)} to {fmt(b.east, 1)} m · Y {fmt(b.north, 1)} to {fmt(b.south, 1)}{' '}
        m
      </small>
      {areas.error && (
        <p role="alert" className="error">
          {areas.error}
        </p>
      )}
    </Modal>
  )
}
export function AreaBar({ areas, clear }: { areas: Regions; clear: () => void }) {
  if (!areas.current) return null
  return (
    <div className="area-bar surface">
      <button type="button" onClick={() => areas.review(areas.current)}>
        <Factory />
        <span>{areas.current.name}</span>
        <ChevronRight />
      </button>
      <IconButton label="Leave factory area" onClick={clear}>
        <X />
      </IconButton>
    </div>
  )
}
