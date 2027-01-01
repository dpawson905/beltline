import { isDesktop } from '../core/desktop'
import { makeRows } from './makeRows'
import { lazy, Suspense, useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Box, Check, Download, Layers3 } from 'lucide-react'
import { Button, Modal, Select } from '../components/UI'
import { Picture } from '../components/Picture'
import { byRecipe, fmt, nameOf, primary, designers } from '../core/catalog'
import type { World } from '../world/data'
import type { GuideSettings } from '../core/guideConfig'
import { towerOption } from '../core/tower'
import { ROUTING, type Arrangement } from '../core/routing'
import type { RowRequest, RowResult, BlueprintRow } from '../core/nativeRows'
import { blueprintZip, readings } from '../core/rowArchive'
import { download } from '../core/export'

const TowerPreview = lazy(() => import('./TowerPreview'))
const RowModel = lazy(() => import('./RowModel'))
function Details({ row: r }: { row: BlueprintRow }) {
  return (
    <>
      <Suspense fallback={<p role="status">Opening the generated .sbp…</p>}>
        <RowModel row={r} />
      </Suspense>
      <h3>
        {nameOf(r.recipe)} · {fmt(r.clock, 3)}%
      </h3>
      <p>
        {r.count} × {nameOf(byRecipe.get(r.recipe)!.machine)} · {r.size} m Designer · {r.links} checked
        links
      </p>
      {r.roof && <p className="roof-notice">Keep the space above the exhaust clear.</p>}
      <p>
        <b>In</b> · {readings(r.inputs)}
        <br />
        <b>Out</b> · {readings(r.outputs)}
      </p>
      <details className="route-list">
        <summary>Estimated materials per copy</summary>
        {Object.entries(r.cost).map(([k, n]) => (
          <div className="metric" key={k}>
            {nameOf(k)}
            <b>{n}</b>
          </div>
        ))}
      </details>
    </>
  )
}

export default function GameRows({
  request,
  onClose,
  onPlace,
  guideSettings,
  settings = ROUTING,
}: {
  guideSettings?: GuideSettings
  onPlace?: (bp: World) => void
  request: RowRequest
  settings?: Arrangement
  onClose: () => void
}) {
  const [tier, change] = useState(request.tier)
  const [tower, openTower] = useState(false)
  const pad = guideSettings?.pad
  const outside = !!(
    (pad && (pad.width < 5 || pad.depth < 5)) ||
    (guideSettings && guideSettings.floorLimit < 3)
  )
  const offerTower =
    settings.smoke === 'vents' ? towerOption(request.batches, settings.distribution) : undefined
  const [data, set] = useState<RowResult>()
  const [issue, report] = useState('')
  const [current, pick] = useState<BlueprintRow>()
  const payload = JSON.stringify({ ...request, tier })
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    set(undefined)
    report('')
    pick(undefined)
    if (!request.batches.length) {
      report('This step has no production machines. Place resource extractors on their nodes.')
      return
    }
    if (request.batches.length > 80) {
      report('Open a smaller block in Factory guide. Each export covers up to 80 recipe steps.')
      return
    }
    void makeRows<RowResult>('rows', JSON.parse(payload), signal)
      .then((result) => {
        if (!signal.aborted) set(result)
      })
      .catch(() => {
        if (!signal.aborted)
          report(
            isDesktop
              ? 'These rows could not be made. Try again.'
              : 'The row generator is unavailable. Run Beltline locally with npm run dev and try again.',
          )
      })
    return () => controller.abort()
  }, [payload, request.batches.length])
  function save() {
    if (!data?.rows.length) return
    const result = current ? { rows: [current], skipped: [] } : data
    try {
      const contents = Uint8Array.from(blueprintZip(result))
      download(
        new Blob([contents], { type: 'application/zip' }),
        (current?.name ?? 'Beltline - Production rows') + '.zip',
      )
    } catch {
      report('Could not make the ZIP. Try downloading one row.')
    }
  }
  if (tower)
    return (
      <Suspense fallback={<div className="loading surface">Opening tower…</div>}>
        <TowerPreview
          onPlace={onPlace}
          initial={offerTower ?? settings.distribution}
          onClose={onClose}
          back={() => openTower(false)}
        />
      </Suspense>
    )
  return (
    <Modal
      wide
      title="Game blueprints"
      onClose={onClose}
      actions={
        <>
          <Button onClick={() => (current ? pick(undefined) : onClose())}>
            <ArrowLeft />
            {current ? 'All rows' : 'Back'}
          </Button>
          <Button className="primary" disabled={!data?.rows.length} onClick={save}>
            <Download />
            {current ? 'Row ZIP' : 'Download ZIP'}
          </Button>
        </>
      }
    >
      {current ? (
        <Details row={current} />
      ) : (
        <>
          <div className="row between export-designer">
            <strong>Designer limit</strong>
            <Select
              label="Row designer size"
              options={designers.map((size, i) => [i + 1, 'Mk.' + (i + 1) + ' · ' + size + ' m'])}
              value={tier}
              onChange={(n) => {
                set(undefined)
                change(+n)
              }}
            />
          </div>
          {offerTower && (
            <button type="button" className="tower-choice" onClick={() => openTower(true)}>
              <Layers3 />
              <span>
                {offerTower === 'starter' ? 'Preview starter tower' : 'Preview compact tower'}
                <small>
                  Mk.2 · 5 × 5 · 3 floors ·{' '}
                  {offerTower === 'starter'
                    ? '3 roof smelters · 6 lifts'
                    : offerTower === 'dedicated'
                      ? '3 roof smelters · 5 lifts'
                      : '2 roof smelters · 5 lifts'}
                  {outside && ' · Exceeds guide limits'}
                </small>
              </span>
              <ArrowRight />
            </button>
          )}
          <p>
            Each reusable row has its own manifold and power connections. Join the rows, foundations and
            miners in game.{' '}
            {pad
              ? 'The rows use a separate layout. Check their size against your ' +
                pad.width +
                ' × ' +
                pad.depth +
                ' footprint.'
              : 'The spacing differs from the floor preview.'}
          </p>
          {!data && !issue && <p role="status">Building and reopening each .sbp…</p>}
          {data && (
            <>
              {!!data.rows.length && (
                <div className="native-caption">
                  <Check />
                  {data.rows.length} {data.rows.length === 1 ? 'row' : 'rows'} checked · Select to view
                  in 3D
                </div>
              )}
              {data.rows.map((r) => (
                <button className="row-choice" key={r.name} onClick={() => pick(r)}>
                  <Picture id={primary(byRecipe.get(r.recipe)!)} />
                  <span>
                    {r.floor ? 'F' + r.floor + ' · ' : ''}
                    {nameOf(r.recipe)}
                    {r.roof ? ' · Open air' : ''}
                    <small>
                      {r.count} × {nameOf(byRecipe.get(r.recipe)!.machine)} · {fmt(r.clock, 3)}% ·{' '}
                      {r.size} m{r.repeat > 1 ? ' · Place ' + r.repeat + ' copies' : ''}
                    </small>
                  </span>
                  <Box />
                </button>
              ))}
              {data.skipped.length > 0 && (
                <div className="problem">
                  <b>
                    {data.skipped.length} {data.skipped.length === 1 ? 'step needs' : 'steps need'}{' '}
                    manual work
                  </b>
                  {data.skipped.map(({ batch: b, reason }, i) => (
                    <p key={i}>
                      {b.count} × {nameOf(b.recipe)} · {reason}
                    </p>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
      {issue && (
        <p className="error" role="alert">
          {issue}
        </p>
      )}
      <p className="fine">
        <b>Experimental</b> · Files pass a read-back and connection check. In-game placement is
        unverified. Try the .sbp and .sbpcfg pair in a separate test world first. The ZIP includes
        instructions.
      </p>
    </Modal>
  )
}
