import { isDesktop } from '../core/desktop'
import { makeRows } from './makeRows'
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Download, Zap, MapPinned, Map as MapIcon } from 'lucide-react'
import type { TowerFile, TowerMode } from '../core/nativeRows'
import { useArt } from '../core/art'
import { fmt, nameOf } from '../core/catalog'
import { Sheets } from '../components/Sheets'
import { towerRoute } from '../core/tower'
import { towerZip } from '../core/rowArchive'
import { download } from '../core/export'
import { towerLayout } from '../world/towerLayout'
import { siteGeometry } from '../world/blueprintSite'
import { nameOfPlace, type World } from '../world/data'
import { Button, Modal, Select } from '../components/UI'
import FactoryView from '../components/FactoryView'

type Props = {
  onPlace?: (bp: World) => void
  initial: TowerMode
  backLabel?: string
  back: () => void
  onClose: () => void
}
export default function TowerPreview({ initial, back, backLabel = 'Rows', onClose, onPlace }: Props) {
  const [distribution, change] = useState(initial)
  const [data, show] = useState<TowerFile>()
  const [issue, report] = useState('')
  const [floor, level] = useState(0)
  const [drawing, draw] = useState(false)
  const [selected, pick] = useState<string | null>(null)
  const art = useArt()
  const starter = distribution === 'starter',
    dedicated = distribution === 'dedicated'
  const row = data?.distribution === distribution ? data : undefined
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    void makeRows<TowerFile>('tower', distribution, signal)
      .then((result) => {
        if (!signal.aborted) show(result)
      })
      .catch(() => {
        if (!signal.aborted)
          report(
            isDesktop
              ? 'The tower could not be made. Try again.'
              : 'The tower could not be verified. Start the local server with npm run dev and try again.',
          )
      })
    return () => controller.abort()
  }, [distribution])
  const preview = useMemo(() => {
    if (!row) return
    try {
      return towerLayout(row, floor, art)
    } catch {
      return null
    }
  }, [row, floor, art])
  const focus = preview?.world.places.find((p) => p.id === selected)
  const flow = focus?.kind === 'machine' ? preview?.flows.get(focus.id) : undefined
  function save() {
    if (!row) return
    try {
      download(
        new Blob([Uint8Array.from(towerZip(row))], { type: 'application/zip' }),
        row.name + '.zip',
      )
    } catch {
      report('The ZIP could not be created.')
    }
  }
  if (row && drawing && preview) {
    const { route, clocks } = towerRoute(preview.full, row.distribution)
    return (
      <Sheets
        name={row.name}
        route={route}
        clocks={clocks}
        initial={floor}
        close={() => draw(false)}
        show={(n) => {
          pick(null)
          level(n)
          draw(false)
        }}
      />
    )
  }
  return (
    <Modal
      wide
      title={starter ? 'Iron starter tower' : 'Compact iron tower'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={back}>
            <ArrowLeft />
            {backLabel}
          </Button>
          <Button disabled={!preview} className="primary" onClick={save}>
            <Download />
            Tower ZIP
          </Button>
        </>
      }
    >
      <div className="row between export-designer">
        {starter ? (
          <>
            <strong>20 / 20 / 20</strong>
            <span>Three separate outputs</span>
          </>
        ) : (
          <>
            <strong>5 reinforced plates/min</strong>
            <Select
              label="Tower distribution"
              value={distribution}
              onChange={(v) => {
                change(v as TowerMode)
                pick(null)
                report('')
              }}
              options={[
                ['balanced', 'Load balance'],
                ['manifold', 'Manifold'],
                ['dedicated', 'Keep 3 smelters'],
              ]}
            />
          </>
        )}
      </div>
      <div className="tower-levels" role="group" aria-label="Tower floor">
        {['All', 'F1', 'F2', 'F3 · Roof'].map((label, n) => (
          <button
            key={n}
            aria-pressed={floor === n}
            onClick={() => {
              level(n)
              pick(null)
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {!row && !issue && <p role="status">Reopening the blueprint and tracing its belts…</p>}
      {preview === null && (
        <p className="error" role="alert">
          This file could not be verified. Try reopening the tower.
        </p>
      )}
      {issue && (
        <p className="error" role="alert">
          {issue}
        </p>
      )}
      {row && preview && (
        <>
          <div className="row-model tower-model">
            <FactoryView
              name={row.name}
              layout={preview.layout}
              selected={selected}
              onPick={pick}
              focusOnSelect
            />
            {focus && (
              <span className="surface">
                {focus.id === preview.pole.id ? 'Connect power here' : nameOfPlace(focus)}
                {flow && (
                  <>
                    {' '}
                    · {fmt(focus.clock)}%<br />
                    {fmt(flow.rate)} {nameOf(flow.item)}/min
                  </>
                )}
              </span>
            )}
          </div>
          <div className="tower-desc">
            {starter ? (
              <>
                <b>
                  {
                    [
                      'Mk.2 · 40 × 40 m · 12 m between floors',
                      'Plate, rod and screw outputs',
                      'Two independent rod lines',
                      'Open smelting roof',
                    ][floor]
                  }
                </b>
                <p>
                  {
                    [
                      'Feed 60 ore/min at the arrow edge. Take plates and rods from that edge. The opposite edge supplies 80 screws/min on Mk.2.',
                      'Measured from the top center of the drawing, plates leave 5 m left, rods 10 m left. Collect screws at the bottom, 10 m right of center.',
                      'Set all four constructors to 66.667%. Send the left pair’s 20 rods/min to storage via L5. The right pair feeds screws via L6.',
                      'Split 60 evenly. Set all three smelters to 66.667%. Each sends 20 ingots/min down its own lift. Keep the roof open.',
                    ][floor]
                  }
                </p>
              </>
            ) : (
              <>
                {floor === 0 && (
                  <>
                    <b>Mk.2 · 40 × 40 m · 12 m between floors</b>
                    <p>
                      Feed 60 ore/min into the center of the arrow edge. Take plates from the belt 7 m to
                      the side. Add your miner, access and power.
                    </p>
                  </>
                )}
                {floor === 1 && (
                  <>
                    <b>Final assembly</b>
                    <p>
                      Two screw constructors at 75% feed 60 screws/min. The other belt brings 30
                      plates/min from F2.
                    </p>
                  </>
                )}
                {floor === 2 && (
                  <>
                    <b>Plates and rods</b>
                    <p>
                      45 ingots/min feed two plate constructors at 75%. The other 15 go into the rod
                      constructor at 100%.
                    </p>
                  </>
                )}
                {floor === 3 && dedicated && (
                  <>
                    <b>Three smelters on the roof</b>
                    <p>
                      Set the left and center smelters to 75%, the right to 50%. Once the right input
                      fills, the others get 22.5 ore/min each.
                    </p>
                  </>
                )}
                {floor === 3 && !dedicated && (
                  <>
                    <b>Open smelting roof</b>
                    <p>
                      Each smelter gets 30 ore/min.{' '}
                      {distribution === 'balanced'
                        ? 'Half of one output joins the other to feed plates.'
                        : 'Let the rod line fill so 45 ingots/min can reach plates.'}
                    </p>
                  </>
                )}
              </>
            )}
            <div className="row tower-actions">
              <Button onClick={() => draw(true)}>
                <MapIcon />
                Drawings
              </Button>
              <Button
                onClick={() => {
                  level(1)
                  pick(preview.pole.id)
                }}
              >
                <Zap />
                Find power pole
              </Button>
              {onPlace && (
                <Button onClick={() => onPlace(siteGeometry(preview.full))}>
                  <MapPinned />
                  Place on map
                </Button>
              )}
            </div>
          </div>
          <details className="route-list">
            <summary>
              {row.foundations} foundations · {row.lifts} lifts · Materials
            </summary>
            {Object.entries(row.cost).map(([k, n]) => (
              <div className="metric" key={k}>
                {nameOf(k)}
                <b>{n}</b>
              </div>
            ))}
          </details>
          <p className="fine">
            These drawings match this blueprint. Hand-built layouts use separate drawings. Choose All to
            see full lift heights.
          </p>
        </>
      )}
      <p className="fine">
        <b>Experimental</b> · In-game placement is unverified. Try the pair in a separate test world
        first.
      </p>
    </Modal>
  )
}
