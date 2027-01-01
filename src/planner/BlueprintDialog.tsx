import { lazy, Suspense, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, Download, MapPinned, PackageOpen } from 'lucide-react'
import {
  designBlueprint,
  DEFAULT_DESIGN,
  type BlueprintOptions,
  type Placement,
} from '../core/blueprint'
import { designers, fmt, nameOf, unit, type Amounts } from '../core/catalog'
import type { Plan } from '../core/plan'
import type { Project } from '../core/project'
import { Button, IconButton, Modal, Select, AmountInput } from '../components/UI'
import { Picture } from '../components/Picture'
import { saveText } from '../core/export'
import { requestRows, stepBatches } from '../core/nativeRows'
import type { Route } from '../core/routing'
import type { SiteRequest } from '../world/Siting'

const GameRows = lazy(() => import('./GameRows'))
export function padSizes() {
  return designers.map((side, i) => [i + 1, `Mk.${i + 1} · ${side} m`] as const)
}
function Drawing({
  side,
  placements,
  pick,
  active,
}: {
  side: number
  placements: Placement[]
  pick: (index: number) => void
  active: number
}) {
  return (
    <div
      className="blueprint-board"
      style={{ backgroundSize: 800 / side + '% ' + 800 / side + '%' }}
      aria-label="Machine placement by foundation"
    >
      {placements.map((b, i) => (
        <button
          type="button"
          key={b.id}
          className="bp-machine"
          title={nameOf(b.item)}
          aria-label={`Machine ${i + 1} · ${nameOf(b.item)}`}
          aria-pressed={i === active}
          style={{
            top: ((b.y - b.depth / 2) * 100) / side + '%',
            left: ((b.x - b.width / 2) * 100) / side + '%',
            width: (b.width * 100) / side + '%',
            height: (b.depth * 100) / side + '%',
          }}
          onClick={() => pick(i)}
        >
          <Picture id={b.item} />
          <span>{i + 1}</span>
          <ArrowRight style={{ transform: 'rotate(' + (90 + b.yaw) + 'deg)' }} />
        </button>
      ))}
    </div>
  )
}
export function Digits({ amounts, units = true }: { amounts: Amounts; units?: boolean }) {
  return (
    <>
      {Object.entries(amounts).map(([id, n]) => (
        <div className="metric" key={id}>
          <Picture id={id} size="tiny" />
          {nameOf(id)}
          <b>
            {fmt(n, 3)}
            {units ? ' ' + unit(id) : ''}
          </b>
        </div>
      ))}
    </>
  )
}
export function BlueprintDialog({
  project,
  route,
  solution,
  initial = DEFAULT_DESIGN,
  onClose,
  onPlace,
}: {
  project?: Project
  route?: Route
  solution: Pick<Plan, 'steps' | 'counts' | 'required'>
  initial?: BlueprintOptions
  onClose: () => void
  onPlace?: (s: SiteRequest) => void
}) {
  const [opts, set] = useState(initial)
  const [native, open] = useState(false)
  const [index, select] = useState(0),
    [active, pick] = useState(0)
  const { design, error } = useMemo(() => {
    try {
      return { design: designBlueprint(solution, opts) }
    } catch (e) {
      return { error: (e as Error).message }
    }
  }, [opts, solution])
  const m = design?.modules[index]
  const selected = m?.placements[active]
  function choose(n: number) {
    select(n)
    pick(0)
  }
  function change(patch: Partial<BlueprintOptions>) {
    set({ ...opts, ...patch })
    choose(0)
  }
  if (native)
    return (
      <Suspense fallback={<div className="loading surface">Opening game blueprints…</div>}>
        <GameRows
          onPlace={project && onPlace ? (blueprint) => onPlace({ project, blueprint }) : undefined}
          settings={route?.settings ?? project?.route}
          request={requestRows(stepBatches(solution.steps, route), opts.tier, project)}
          onClose={() => open(false)}
        />
      </Suspense>
    )
  return (
    <Modal
      title="Blueprint layout"
      onClose={onClose}
      wide
      actions={
        <>
          {m && project && onPlace && (
            <Button onClick={() => onPlace({ project, options: opts, module: index + 1 })}>
              <MapPinned />
              Place on map
            </Button>
          )}
          <Button
            disabled={!design}
            className="primary"
            onClick={() =>
              saveText(
                JSON.stringify(design, null, 2),
                (project?.name ?? 'Module') + ' - Placement.json',
                'application/json',
              )
            }
          >
            <Download />
            Placement JSON
          </Button>
        </>
      }
    >
      <div className="bp-config">
        <label>
          Blueprint Designer
          <Select
            value={opts.tier}
            onChange={(v) => change({ tier: +v })}
            label="Blueprint Designer"
            options={padSizes()}
          />
        </label>
        <label>
          Aisle
          <div className="field">
            <AmountInput
              label="Aisle"
              value={opts.gap}
              min={0}
              max={8}
              onChange={(v) => change({ gap: v! })}
              suffix="m"
            />
          </div>
        </label>
      </div>
      <Button
        className="full game-download"
        disabled={!solution.steps.some((s) => s.recipe)}
        onClick={() => open(true)}
      >
        <PackageOpen />
        Game blueprints
      </Button>
      {error && <p className="error">{error} Try a smaller block from Factory guide.</p>}
      {design && m && (
        <>
          <div className="between bp-pager">
            <h3>
              Module {m.number} of {design.modules.length} · {m.placements.length} machines
            </h3>
            <div className="row">
              <IconButton label="Previous module" disabled={!index} onClick={() => choose(index - 1)}>
                <ArrowLeft />
              </IconButton>
              <IconButton
                label="Next module"
                disabled={index === design.modules.length - 1}
                onClick={() => choose(index + 1)}
              >
                <ArrowRight />
              </IconButton>
            </div>
          </div>
          <div className="bp-detail">
            <Drawing side={design.size} placements={m.placements} pick={pick} active={active} />
            {selected && (
              <div className="bp-selection">
                <Picture id={selected.machine} size="machine" />
                <h3>
                  {active + 1} · {nameOf(selected.machine)}
                </h3>
                <p>
                  {nameOf(selected.recipe)}
                  <br />
                  {fmt(selected.clock, 4)}% clock{selected.boost > 1 ? ' · 2× output' : ''}
                </p>
                <small>Center in meters</small>
                <b>
                  X {fmt(selected.x)} · Y {fmt(selected.y)}
                </b>
                <small>Game origin in meters</small>
                <b>
                  X {fmt(selected.origin[0])} · Y {fmt(selected.origin[1])}
                </b>
                <small>
                  Yaw {selected.yaw}° clockwise
                  <br />
                  {fmt(selected.width)} × {fmt(selected.depth)} × {fmt(selected.height)} m
                </small>
              </div>
            )}
          </div>
          <p className="fine">
            Select a machine to see its position. Measure from the top left, X right and Y down. Each
            square is an 8 m foundation.
          </p>
          <details className="route-list">
            <summary>Inputs, outputs and machine costs</summary>
            <h4>Bring in</h4>
            <Digits amounts={m.inputs} />
            <h4>Send out</h4>
            <Digits amounts={m.outputs} />
            <h4>Build with</h4>
            <Digits amounts={m.materials} units={false} />
          </details>
        </>
      )}
      {design && design.excluded.length > 0 && (
        <>
          <h3>Build separately</h3>
          {design.excluded.map((e) => (
            <div key={e.item + e.machine} className="metric">
              <Picture id={e.machine ?? e.item} size="tiny" />
              <span>
                {fmt(e.count)} × {nameOf(e.machine ?? e.item)}
                <small>{e.reason}</small>
              </span>
            </div>
          ))}
        </>
      )}
      {design && (
        <p className="fine">
          {design.trialCount} layouts compared for module count and supplier distance. This placement
          guide leaves belts, power, pipes and access for in-game verification. Choose Game blueprints to
          export separate wired rows.
        </p>
      )}
    </Modal>
  )
}
