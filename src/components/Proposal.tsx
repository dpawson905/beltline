import { lazy, Suspense, useEffect, useState } from 'react'
import { Copy, Check, FolderPlus, Layers, Box } from 'lucide-react'
import { Button, Modal, Toggle } from './UI'
import { Picture } from './Picture'
import { type Proposal, decodeProposal, encodeProposal } from '../core/share'
import { type Project } from '../core/project'
import { plan } from '../core/plan'
import { plannerRoute } from '../core/plannerRoute'
import { towerPlan } from '../core/examples'
import type { TowerMode } from '../core/nativeRows'
import type { World } from '../world/data'
import { guide } from '../core/guide'
import { fmt, nameOf, unit } from '../core/catalog'
import { Digits } from '../planner/BlueprintDialog'

export function CopyPlan({ project, view }: { project: Project; view: Proposal['view'] }) {
  const [progress, include] = useState(false)
  const [fallback, set] = useState(''),
    [copied, done] = useState(false)
  async function copy() {
    let code = ''
    try {
      const target = new URL(location.pathname, location.origin)
      target.hash = 'plan=' + encodeProposal(project, undefined, view, progress)
      code = target.href
      await navigator.clipboard.writeText(code)
      done(true)
    } catch {
      set(code || 'This plan is too large for a link. Export a JSON file.')
    }
  }
  return (
    <div className="copy-plan">
      {view === 'guide' && !!project.guide?.done.length && (
        <Toggle
          value={progress}
          onChange={(v) => {
            include(v)
            set('')
            done(false)
          }}
        >
          Include completed guide steps
        </Toggle>
      )}
      <Button className="full" onClick={() => void copy()}>
        {copied ? <Check /> : <Copy />}
        {copied ? 'Plan link copied' : 'Copy plan link for AI'}
      </Button>
      <small>
        Includes the plan name, settings and active guide. Leaves out saves, notes, sites
        {progress ? '.' : ' and checkmarks.'}
      </small>
      {fallback && (
        <textarea
          className="field"
          readOnly
          aria-label="Plan link"
          value={fallback}
          onFocus={(e) => e.target.select()}
        />
      )}
    </div>
  )
}
const ConnectionPreview = lazy(() => import('./ConnectionPreview'))
const TowerPreview = lazy(() => import('../planner/TowerPreview'))
export function ReviewProposal({
  accept,
  onPlace,
}: {
  accept: (p: Proposal) => void
  onPlace: (project: Project, w: World) => void
}) {
  const [tower, preview] = useState<TowerMode>()
  const [focusPreview, focus] = useState(false)
  const [revision, next] = useState(0)
  const [data, set] = useState<Proposal>()
  const [example, starter] = useState(false)
  const [error, fail] = useState('')
  useEffect(() => {
    const load = () => {
      const target = window.location.hash.match(
        /^#tower=(starter|dedicated|balanced|manifold)$/,
      )?.[1] as TowerMode | undefined
      const isExample = !!target || window.location.hash.startsWith('#kit=')
      if (!isExample && !window.location.hash.startsWith('#plan=')) return
      starter(isExample)
      preview(target)
      try {
        const p: Proposal = target
          ? { project: towerPlan(target), view: 'guide' }
          : decodeProposal(window.location.hash)
        plan(p.project)
        if (p.view === 'guide') guide(p.project)
        set(p)
        focus(!!p.focus || p.preview === 'stack')
        next((n) => n + 1)
        fail('')
      } catch {
        set(undefined)
        fail(
          'This link is damaged or uses incompatible settings. Ask for a new link or import a Beltline JSON plan.',
        )
      }
      window.history.replaceState(null, '', location.pathname + location.search)
    }
    load()
    window.addEventListener('hashchange', load)
    return () => window.removeEventListener('hashchange', load)
  }, [])
  const close = () => {
    set(undefined)
    fail('')
    preview(undefined)
  }
  if (error)
    return (
      <Modal title="Cannot read plan" onClose={close}>
        <p>{error}</p>
      </Modal>
    )
  if (!data) return null
  const project = data.project
  if (tower)
    return (
      <Suspense fallback={<div className="surface loading">Opening tower…</div>}>
        <TowerPreview
          key={tower}
          initial={tower}
          backLabel="Hand guide"
          back={() => preview(undefined)}
          onClose={close}
          onPlace={(w) => {
            onPlace(project, w)
            close()
          }}
        />
      </Suspense>
    )
  if (focusPreview)
    return (
      <Suspense fallback={<div className="surface loading">Opening connection…</div>}>
        <ConnectionPreview key={revision} data={data} details={() => focus(false)} close={close} />
      </Suspense>
    )
  const q = plan(project)
  const g = data.view === 'guide' ? guide(project) : undefined
  const routed = !g && project.route ? plannerRoute(project, q) : undefined
  const previewable =
    !data.design && (g ? g.config.growth === 'up' && !g.active.fitProblem : !!routed?.route)
  const compareTower = example && (g || project.rate === 5)
  return (
    <Modal
      title={example ? 'Open iron guide' : 'Review shared plan'}
      onClose={close}
      actions={
        <>
          <Button onClick={close}>Dismiss</Button>
          <Button
            className="primary"
            onClick={() => {
              accept(data)
              close()
            }}
          >
            <FolderPlus />
            Add as new plan
          </Button>
        </>
      }
    >
      <div className="detail-top proposal-name">
        <Picture id={g?.config.source === 'split' ? g.config.resource : project.product} size="large" />
        <div>
          <h3>{project.name}</h3>
          <p>
            {g
              ? g.active.blocks.length +
                ' blocks · ' +
                (g.config.style === 'micro' ? 'Micro factories' : 'Mega factory')
              : fmt(project.rate) + ' ' + nameOf(project.product) + ' ' + unit(project.product)}
          </p>
        </div>
      </div>
      {(previewable || data.focus) && (
        <Button className="full preview-stack" onClick={() => focus(true)}>
          <Layers />
          {data.focus ? 'View ' + data.focus.key + ' in 3D' : 'Preview this stack'}
        </Button>
      )}
      {compareTower && (
        <Button
          className="full compare-tower"
          onClick={() =>
            preview(
              !g
                ? 'balanced'
                : !g.config.goals.length
                  ? 'starter'
                  : g.config.shared
                    ? (g.config.distribution ?? 'balanced')
                    : 'dedicated',
            )
          }
        >
          <Box /> Compare separate 5 × 5 blueprint
        </Button>
      )}
      {g && (
        <>
          <h3 className="section-spacer">Targets</h3>
          <Digits amounts={g.targets} />
        </>
      )}
      {data.design && (
        <p>
          Blueprint Designer Mk.{data.design.tier} · {data.design.gap} m aisle
        </p>
      )}
      {routed?.route && (
        <p>
          {routed.route.decks.length} open {routed.route.decks.length === 1 ? 'floor' : 'floors'} ·{' '}
          {routed.route.tiles} foundations · {routed.route.lifts.length} lifts
          {routed.general
            ? ' · Local belts still needed'
            : routed.route.settings.distribution === 'balanced'
              ? ' · Load balance'
              : ' · Manifold'}
          {routed.route.runs.some((l) => l.bridge) ? ' · Raised crossing' : ''}
        </p>
      )}
      {routed?.error && <p className="problem">{routed.error}</p>}
      <div className="metric">
        Machines<b>{fmt(g?.active.count ?? q.count)}</b>
      </div>
      <div className="metric">
        Average power<b>{fmt(g?.active.power ?? q.power, 1)} MW</b>
      </div>
      <h3 className="section-spacer">Raw inputs</h3>
      <Digits amounts={g?.active.required ?? q.required} />
      {g
        ? g.notes.map((note, i) => (
            <p className="fine" key={i}>
              {note}
            </p>
          ))
        : q.issues.map((v, i) => (
            <p className="problem" key={i}>
              {v.message}
            </p>
          ))}
      <p className="fine">Adding a copy keeps your current plan unchanged.</p>
    </Modal>
  )
}
