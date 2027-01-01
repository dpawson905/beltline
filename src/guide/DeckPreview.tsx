import { lazy, Suspense, useMemo, useState } from 'react'
import { Map as MapIcon, ArrowLeft, ArrowRight, Download, MapPin, PackageOpen } from 'lucide-react'
import { Button, IconButton, Select, Sidebar, Toggle } from '../components/UI'
import { Sheets } from '../components/Sheets'
import { onFloor } from '../core/routing'
import { sheetClocks } from '../core/sheet'
import { Picture } from '../components/Picture'
import { belts, fmt, nameOf } from '../core/catalog'
import type { Guide } from '../core/guide'
import type { GuideDrawing } from '../core/guideRoute'
import { saveText } from '../core/export'
import type { World } from '../world/data'
import type { Project } from '../core/project'
import { guideBatches, requestRows } from '../core/nativeRows'
import type { Patch } from './Controls'
import { routeLayout } from '../scene/routeLayout'

const GameRows = lazy(() => import('../planner/GameRows'))
const FactoryView = lazy(() => import('../components/FactoryView'))

type Props = {
  apply: Patch
  project: Project
  g: Guide
  drawing: GuideDrawing
  view: number
  change: (n: number) => void
  back: () => void
  select: (id: string) => void
  onPlace: (blueprint?: World) => void
}
export default function DeckPreview({
  apply,
  project,
  g,
  drawing,
  view,
  change,
  back,
  select,
  onPlace,
}: Props) {
  const { route: r, mode } = drawing
  const [sheets, draw] = useState(false)
  const [spread, setSpread] = useState(false)
  const [native, open] = useState(false)
  const [expanded, expand] = useState(false)
  const current = r.decks.find((d) => d.floor === view)
  const floor = current?.floor ?? 0
  const scene = useMemo(() => routeLayout(r, project.belt, floor), [r, project.belt, floor])
  const deck = current ?? r.decks[0]
  const visible = r.machines.filter((m) => !floor || m.floor === floor)
  const counts = new Map<string, number>()
  for (const m of visible) counts.set(m.type, (counts.get(m.type) ?? 0) + 1)
  const pipes = r.runs.filter((l) => l.pipe && onFloor(floor, l.floor, l.toFloor))
  const peak = Math.max(
    0,
    ...scene.lines.filter((l) => !l.pipe).map((l) => l.rate),
    ...(scene.lifts?.map((l) => l.rate) ?? []),
  )
  const minTier = peak ? belts.findIndex((v) => v >= peak - 1e-5) + 1 : 0
  const name = mode === 'three-way' ? 'Three-way iron split' : project.name
  const instructions =
    mode === 'three-way' && current && !g.active.fit
      ? floor === 1
        ? r.notes[2]
        : r.notes[1]
      : mode === 'transfers'
        ? 'The preview shows machine space and vertical transfers. Connect the local ports in game. Extractors stay at their nodes.'
        : r.notes[0]
  function download() {
    saveText(
      JSON.stringify(
        {
          title: name,
          units:
            'Metres from the layout origin. X east, Y up, Z south. Yaw in degrees clockwise from east. Rates per minute.',
          ...drawing,
          blocks: g.active.blocks.map((b) => ({
            id: b.id,
            name: b.name,
            repeat: b.repeat,
            steps: b.steps.map((s) => ({
              machine: s.machine,
              item: s.item,
              recipe: s.recipe,
              clock: s.clock,
              count: s.count,
            })),
          })),
        },
        null,
        2,
      ),
      name + ' floors.json',
      'application/json',
    )
  }
  return (
    <div className="deck-preview">
      <Sidebar
        title="Floor preview"
        className="deck-sidebar"
        expanded={expanded}
        setExpanded={expand}
        actions={
          <IconButton label="Download floor plan JSON" onClick={download}>
            <Download />
          </IconButton>
        }
        preview={
          <div className="row">
            <IconButton label="Back to guide" className="deck-back" onClick={back}>
              <ArrowLeft />
            </IconButton>
            <Select
              label="Visible floor"
              value={floor}
              onChange={(v) => {
                change(+v)
                expand(false)
              }}
              options={[
                [0, 'All floors'],
                ...r.decks.map((d) => [d.floor, 'F' + d.floor + ' · ' + d.name] as const),
              ]}
            />
          </div>
        }
      >
        <section className="plan-section">
          <h2>
            {current
              ? 'F' + floor + ' · ' + fmt(current.y) + ' m above base'
              : r.decks.length + (r.decks.length === 1 ? ' open floor' : ' open floors')}
          </h2>
          {!floor && r.decks.length > 1 && (
            <Toggle value={spread} onChange={setSpread}>
              Spread floors in preview
            </Toggle>
          )}
          <div className="metric">
            Footprint
            <b>
              {deck.width / 8} × {deck.depth / 8} tiles
            </b>
          </div>
          <div className="metric">
            Foundations
            <b>{fmt(current ? (deck.width * deck.depth) / 64 - (deck.holes?.length ?? 0) : r.tiles)}</b>
          </div>
          {!!scene.lifts?.length && (
            <div className="metric">
              Conveyor lifts<b>{scene.lifts.length}</b>
            </div>
          )}
          {!!pipes.length && (
            <div className="metric">
              Vertical pipes<b>{pipes.length}</b>
            </div>
          )}
          {minTier > 0 && (
            <div className="metric">
              {mode === 'transfers' ? 'Transfer belt' : 'Fastest belt needed'}
              <b>Mk.{minTier}</b>
            </div>
          )}
          {minTier > project.belt && (
            <p className="error">
              Your Mk.{project.belt} belt is too slow. Upgrade the busiest line to Mk.{minTier}.
            </p>
          )}
          {g.shortage > 0 && (
            <p className="error">
              You need {fmt(g.shortage)}/min more{' '}
              {nameOf(g.config.source === 'split' ? g.config.resource : project.product)}.
            </p>
          )}
          {!!g.active.issues.length && <p className="error">{g.active.issues[0]}</p>}
        </section>
        {g.active.fit && (
          <p>
            Leave the gray shaft tiles in the floor drawings open. Check lift segments over 48 m and pipe
            head lift.
          </p>
        )}
        {mode === 'reinforced' && (
          <section className="plan-section">
            <div className="metric">
              Distribution
              <Select
                label="Distribution"
                value={r.settings.distribution}
                options={[
                  ['manifold', 'Manifold'],
                  ['balanced', 'Load balance'],
                ]}
                onChange={(mode) =>
                  apply({ distribution: mode === 'balanced' ? 'balanced' : 'manifold' })
                }
              />
            </div>
            <Toggle value={r.settings.bridge} onChange={(bridge) => apply({ bridge })}>
              {r.decks.length > 3 ? 'Raise every screw feed' : 'Lift screws over plates'}
            </Toggle>
            {r.decks.length > 3 && <p>{r.notes[2]}</p>}
          </section>
        )}
        <section className="plan-section">
          <h2>
            Machines <small>{visible.length} total</small>
          </h2>
          {[...counts].map(([id, count]) => (
            <div className="metric" key={id}>
              <Picture id={id} size="tiny" />
              {nameOf(id)}
              <b>× {count}</b>
            </div>
          ))}
          {!counts.size && <p>This deck receives the inputs from off-site extractors.</p>}
          <p>{instructions}</p>
        </section>
        <div className="add-product">
          <Button className="primary full" onClick={() => onPlace()}>
            <MapPin />
            Place on map
          </Button>
          <Button className="full" onClick={() => draw(true)}>
            <MapIcon />
            Floor drawings
          </Button>
          <Button className="full" onClick={() => open(true)}>
            <PackageOpen />
            Game blueprints
          </Button>
          <Button className="full" onClick={back}>
            Back to factory guide
            <ArrowRight />
          </Button>
        </div>
        <p className="explain">Select a machine in 3D to open its build step.</p>
        {mode !== 'transfers' &&
          r.notes
            .filter(
              (v) =>
                v !== instructions && !(mode === 'reinforced' && r.decks.length > 3 && v === r.notes[2]),
            )
            .map((note) => <p key={note}>{note}</p>)}
      </Sidebar>
      <Suspense fallback={<div className="surface loading">Loading floor preview…</div>}>
        <FactoryView
          layout={scene}
          spread={!floor && spread}
          route={r}
          floor={floor}
          showFloor={change}
          share={{ project, view: 'guide' }}
          name={name}
          onPick={(id) => {
            if (id) select(id)
          }}
          onFallback={back}
        />
      </Suspense>
      {sheets && (
        <Sheets
          name={name}
          route={r}
          initial={floor}
          clocks={sheetClocks(r, g)}
          close={() => draw(false)}
          show={(n) => {
            change(n)
            expand(false)
            draw(false)
          }}
        />
      )}
      {native && (
        <Suspense fallback={<div className="loading surface">Opening game blueprints…</div>}>
          <GameRows
            onPlace={onPlace}
            guideSettings={g.config}
            settings={{ ...r.settings, distribution: g.config.distribution ?? r.settings.distribution }}
            request={requestRows(guideBatches(g), g.config.tier, project)}
            onClose={() => open(false)}
          />
        </Suspense>
      )}
    </div>
  )
}
