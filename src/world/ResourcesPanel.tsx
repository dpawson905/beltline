import { useMemo, useState } from 'react'
import { ChevronRight, MapPinned, Split } from 'lucide-react'
import { Button, Modal, Select, Toggle } from '../components/UI'
import { Picture } from '../components/Picture'
import { IRON_ORE, fmt, nameOf, unit } from '../core/catalog'
import type { Project } from '../core/project'
import { type World } from './data'
import { elevation, nodeTitle, purity, type ResourceNode, type Atlas, type XY } from './land'
import { ironFeed, type Template } from './site'
import { canSplit, projectAtNode, surveyNodes, resourceTotals, yieldAt } from './resources'

const tiers = [
  [1, 'Miner Mk.1'],
  [2, 'Miner Mk.2'],
  [3, 'Miner Mk.3'],
] as const
export function ResourceSurvey({
  world,
  nodes,
  near,
  limited,
  miner: initial,
  filter,
  close,
  choose,
  inspect,
}: {
  world: World
  nodes: ResourceNode[]
  near: XY
  limited: boolean
  miner: number
  filter: string
  close: () => void
  choose: (n: ResourceNode) => void
  inspect: (n: ResourceNode) => void
}) {
  const [miner, tier] = useState(initial)
  const [openOnly, toggle] = useState(false)
  const all = useMemo(() => surveyNodes(world, nodes, miner, near), [world, nodes, near, miner])
  const stats = useMemo(() => resourceTotals(all), [all])
  const [kind, set] = useState(() => stats.find((t) => t.item === filter) || undefined)
  const selected = stats.find((t) => t.item === kind?.item && t.kind === kind?.kind)
  const matching = all.filter(
    (t) =>
      t.node.item === selected?.item && t.node.kind === selected?.kind && (!openOnly || !t.extractor),
  )
  return (
    <Modal
      title={
        selected
          ? nameOf(selected.item) + ' ' + (selected.kind === 'satellite' ? 'satellites' : 'nodes')
          : 'Resource survey'
      }
      onClose={close}
      actions={selected ? <Button onClick={() => set(undefined)}>All resources</Button> : undefined}
    >
      <div className="row survey-controls">
        <strong>{limited ? 'Explored area' : 'Full map'}</strong>
        <Select label="Survey miner" options={tiers} value={miner} onChange={(v) => tier(+v)} />
      </div>
      {!selected ? (
        <>
          <p>
            Pick a resource to see nearby sites. The rate shown is potential supply on nodes with no
            matching extractor, at 100% clock.
          </p>
          {stats.map((g) => (
            <button className="pick-row survey-choice" key={g.item + g.kind} onClick={() => set(g)}>
              <Picture id={g.item} />
              <span>
                {nameOf(g.item)}
                {g.kind === 'satellite' ? ' · Well' : ''}
                <small>
                  {g.tapped} of {g.count} matched
                </small>
              </span>
              <b>
                {fmt(g.spare)} {unit(g.item)}
              </b>
              <ChevronRight />
            </button>
          ))}
          {!stats.length && <p>No matching resources are visible in this area.</p>}
        </>
      ) : (
        <>
          <div className="metric">
            Impure / Normal / Pure
            <b>
              {selected.impure} / {selected.normal} / {selected.pure}
            </b>
          </div>
          <div className="metric">
            Extractors matched
            <b>
              {selected.tapped} of {selected.count}
            </b>
          </div>
          {selected.installed !== undefined && (
            <div className="metric">
              Rated at saved clocks
              <b>
                {fmt(selected.installed)} {unit(selected.item)}
              </b>
            </div>
          )}
          <div className="metric">
            Untapped at 100%
            <b>
              {fmt(selected.spare)} {unit(selected.item)}
            </b>
          </div>
          <p>
            {selected.kind === 'satellite' ? 'Well satellites require a shared pressurizer. ' : ''}Sites
            sorted by distance from X {fmt(near.x, 0)}, Y {fmt(near.y, 0)}.
          </p>
          <Toggle value={openOnly} onChange={toggle}>
            Hide matched extractors
          </Toggle>
          {matching.map(({ node: n, extractor, nominal, installed, distance }) => (
            <div className="row survey-choice" key={n.id}>
              <button className="pick-row" onClick={() => inspect(n)}>
                <span>
                  {purity(n.purity)} · {fmt(distance ?? 0, 0)} m
                  <small>
                    {extractor ? (extractor.paused ? 'Standby' : nameOf(extractor.type)) : 'No match'} ·
                    X {fmt(n.x, 0)}, Y {fmt(n.y, 0)}
                  </small>
                </span>
                <b>
                  {fmt(installed ?? nominal)} {unit(selected.item)}
                </b>
                <ChevronRight />
              </button>
              <button
                className="icon-button"
                aria-label={'Show node on map ' + n.id}
                title="Show node on map"
                onClick={() => choose(n)}
              >
                <MapPinned />
              </button>
            </div>
          ))}
          {!matching.length && <p>No unmatched nodes in this area.</p>}
        </>
      )}
      <p className="fine">
        Estimated from nearby extractors. Check occupancy and elevation in game. Saved rates omit
        standby, transport limits and downtime. Miner tier affects solid nodes only.
      </p>
    </Modal>
  )
}

export function ResourceInfo({
  world,
  node: n,
  atlas,
  preferences,
  source,
  close,
  planHere,
  split,
  find,
}: {
  world: World
  node: ResourceNode
  atlas: Atlas
  preferences: Project
  source: Template['feed']
  close: () => void
  planHere: () => void
  split: (p: Project) => void
  find: () => void
}) {
  const { extractor, installed } = useMemo(() => surveyNodes(world, [n])[0], [world, n])
  const [miner, tier] = useState(Number(extractor?.type.match(/MinerMk(\d)/)?.[1]) || preferences.miner)
  const [error, fail] = useState('')
  const nodeAdvice = n.item === IRON_ORE && ironFeed(source, n.purity)
  const surface = elevation(atlas, n.x, n.y)
  const can = canSplit(n)
  return (
    <Modal
      title={nodeTitle(n)}
      onClose={close}
      actions={
        <>
          <Button onClick={find}>
            <MapPinned />
            Show on map
          </Button>
          {can && (
            <Button
              className="primary"
              onClick={() => {
                try {
                  split(projectAtNode(n, miner, preferences))
                } catch (e) {
                  fail((e as Error).message)
                }
              }}
            >
              <Split />
              Split this node
            </Button>
          )}
        </>
      }
    >
      <div className="detail-top">
        {n.item && <Picture id={n.item} size="large" />}
        <div>
          <h3>{n.kind === 'well' ? 'Resource well' : purity(n.purity)}</h3>
          <p>
            X {fmt(n.x)} · Y {fmt(n.y)} · Z {fmt(n.z)} m
          </p>
        </div>
      </div>
      <div className="metric">
        Map surface<b>≈ {fmt(surface ?? n.z, 1)} m</b>
      </div>
      {extractor && (
        <div className="metric">
          Nearby {nameOf(extractor.type)}
          <b>
            {extractor.paused
              ? 'Standby'
              : installed !== undefined
                ? fmt(installed) + ' ' + unit(n.item!)
                : 'Matched'}
          </b>
        </div>
      )}
      {(surface ?? n.z) - n.z > 12 && (
        <p className="problem">The node is below the mapped surface. Check for a cave or overhang.</p>
      )}
      {can && (
        <>
          <div className="metric">
            Split supply at 100%<b>{fmt(yieldAt(n, miner))} /min</b>
          </div>
          <Select label="Split miner" options={tiers} value={miner} onChange={(v) => tier(+v)} />
          <p>
            Start a new micro factory with{' '}
            {n.item === IRON_ORE ? 'equal branches for plates, rods and screws' : 'starter branches'} at
            this purity. Your current project stays in the list.
          </p>
        </>
      )}
      {nodeAdvice && <p className={nodeAdvice.warning ? 'problem' : ''}>{nodeAdvice.text}</p>}
      {n.item === IRON_ORE && source && (
        <Button className="full" onClick={planHere}>
          <MapPinned />
          Plan reinforced plates here
        </Button>
      )}
      {error && <p className="problem">{error}</p>}
      <p className="fine">
        Node location from your installed game. Confirm access and occupancy on site.
      </p>
    </Modal>
  )
}
