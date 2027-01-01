import { useMemo, useState } from 'react'
import { ArrowRight, MapPin, Truck } from 'lucide-react'
import { AmountInput, Button, Modal, Select } from '../components/UI'
import { Picture } from '../components/Picture'
import { belts, fmt, items, nameOf, primary, unit, type Amounts } from '../core/catalog'
import {
  destinations,
  receivingMachine,
  supportedRate,
  type Account,
  type Delivery,
  type Depot,
  type Feed,
} from '../core/delivery'
import { START_GUIDE } from '../core/guideConfig'
import type { Project } from '../core/project'
import { designBlueprint } from '../core/blueprint'
import { plan } from '../core/plan'
import { cargoMethod, connected, routeText } from './deliveries'
import type { SiteRequest } from './Siting'

export function Service({ route }: { route: Delivery }) {
  return (
    <div className="delivery-service">
      {route.lines.map((l) => (
        <div key={l.item}>
          <b>{routeText(l)}</b>
          <small>
            {fmt(l.distance, 1)} m
            {Math.abs(l.rise) > 0.01
              ? ' · ' + (l.rise > 0 ? '↑ ' : '↓ ') + fmt(Math.abs(l.rise), 1) + ' m'
              : ''}{' '}
            · {cargoMethod(l, route.feed)}
          </small>
        </div>
      ))}
      {!route.lines.length && <p className="problem">No matching supply is left on this route.</p>}
    </div>
  )
}
export function Shortage({ account }: { account: Account }) {
  return (
    <>
      {Object.entries(account.short).map(([id, n]) => (
        <p key={id} className="problem">
          Short {fmt(n, 3)} {nameOf(id)} {unit(id)}
        </p>
      ))}
    </>
  )
}
export function Remainder({ account }: { account: Account }) {
  const spare = amount(account.left)
  return (
    <details className="spare-supply">
      <summary>Unassigned at source</summary>
      {spare.length ? (
        spare.map(([id, n]) => (
          <small key={id}>
            {nameOf(id)} · {fmt(n, 3)} {unit(id)}
          </small>
        ))
      ) : (
        <small>All outputs assigned</small>
      )}
    </details>
  )
}
type Props = {
  nodes: Depot[]
  project: Project
  edit?: Delivery
  close: () => void
  begin: (p: SiteRequest) => void
  save: (id: string, feeds: Feed[]) => boolean
}
const amount = (v: Amounts) => Object.entries(v).filter(([, q]) => q > 0.00001)
function linkFeeds(node: Depot, feed: Feed) {
  const previous = node.feeds.find((f) => f.source === feed.source)
  return [
    ...node.feeds.filter((f) => f.source !== feed.source),
    { ...feed, priority: previous?.priority ?? feed.priority },
  ]
}
function receiver(r: ReturnType<typeof receivingMachine>) {
  const p = plan(r.project)
  // Only offer a receiving module if it really contains this whole machine.
  const options = { tier: 3, gap: 2 }
  const design = designBlueprint(p, options)
  if (p.count !== 1 || design.placed !== 1 || design.excluded.length) return
  return { project: r.project, module: 1, options }
}

export default function Connection({ nodes, project, edit, close, begin, save }: Props) {
  const original = useMemo(() => connected(nodes), [nodes])
  const active = nodes.filter((n) => amount(original.accounts.get(n.id)!.left).length)
  const [from, chooseSource] = useState(edit?.source ?? active[0]?.id ?? nodes[0].id)
  const [to, chooseTarget] = useState(edit?.target ?? '')
  const sender = nodes.find((n) => n.id === from) ?? nodes[0]
  const destination = nodes.find((n) => n.id === to)
  const available = original.accounts.get(sender.id)!.left
  const [recipe, chooseRecipe] = useState('')
  const choices = useMemo(() => destinations(available), [available])
  const selected = choices.find((r) => r.id === recipe) ?? choices[0]
  const [target, setTarget] = useState<number>()
  const [prefs, set] = useState<Omit<Feed, 'source'>>(() => {
    const g = project.guide ?? START_GUIDE
    return (
      edit?.feed ?? {
        threshold: g.threshold,
        via: g.transfer,
        belt: project.belt,
        roundTrip: g.roundTrip,
        priority: Date.now(),
      }
    )
  })
  const feed = { ...prefs, source: sender.id }
  const candidate = selected && !destination ? receivingMachine(selected, available, target) : undefined
  const request = candidate && receiver(candidate)
  const adjusted = candidate && supportedRate(candidate.supported, candidate.full)
  const feeds = destination ? linkFeeds(destination, feed) : [feed]
  const trial = destination
    ? connected(nodes.map((n) => (n === destination ? { ...n, feeds } : n)))
    : undefined
  const route = trial?.routes.find((t) => t.source === sender.id && t.target === to)
  const account = trial?.accounts.get(to)
  const canPlace = candidate && request && candidate.clock >= 1
  const canSave = destination ? !!route?.lines.length : canPlace
  const options = (list: Depot[]) =>
    list.map((n) => [n.id, nodes.indexOf(n) + 1 + ' · ' + n.title] as const)
  function submit() {
    if (!canSave) return
    if (destination) {
      if (save(destination.id, feeds)) close()
    } else if (request) {
      close()
      begin({ ...request, feeds })
    }
  }
  return (
    <Modal
      wide
      title={edit ? 'Edit supply route' : 'Link production sites'}
      onClose={close}
      actions={
        <>
          {edit && destination && (
            <Button
              onClick={() => {
                if (
                  save(
                    destination.id,
                    feeds.filter((f) => f.source !== sender.id),
                  )
                )
                  close()
              }}
            >
              Unlink
            </Button>
          )}
          <Button onClick={close}>Cancel</Button>
          <Button className="primary" disabled={!canSave} onClick={submit}>
            {destination ? (
              <>
                <Truck />
                Save route
              </>
            ) : (
              <>
                <MapPin />
                Place receiver
              </>
            )}
          </Button>
        </>
      }
    >
      <div className="delivery-form">
        {edit ? (
          <div className="row">
            <b>{sender.title}</b>
            <ArrowRight />
            <b>{destination?.title}</b>
          </div>
        ) : (
          <>
            <label>
              Send from
              <Select
                label="Send from"
                value={from}
                options={options(nodes)}
                onChange={(id) => {
                  chooseSource(id)
                  chooseTarget('')
                  chooseRecipe('')
                  setTarget(undefined)
                }}
              />
            </label>
            <label>
              Deliver to
              <Select
                label="Deliver to"
                value={to}
                options={[
                  ['', 'New receiving machine'],
                  ...options(nodes.filter((n) => n.id !== from && amount(n.inputs).length)),
                ]}
                onChange={chooseTarget}
              />
            </label>
          </>
        )}
        {candidate && selected ? (
          <div className="delivery-candidate">
            <div className="row">
              <Picture id={primary(selected)} />
              <Select
                label="Receiving recipe"
                value={selected.id}
                options={choices.map((r) => [r.id, r.name])}
                onChange={(id) => {
                  chooseRecipe(id)
                  setTarget(undefined)
                }}
              />
            </div>
            <div className="metric">
              Target per minute
              <div className="field guide-qty">
                <AmountInput
                  label="Receiving target"
                  value={Number(candidate.project.rate.toFixed(5))}
                  onChange={(n) => setTarget(n ?? undefined)}
                  min={0.01}
                  max={candidate.full}
                />
              </div>
            </div>
            <p>
              1 × {nameOf(selected.machine)} · {fmt(candidate.clock, 4)}% clock
            </p>
            <div className="capacity-readout" role="status">
              <b>
                Supply supports {fmt(Math.min(candidate.supported, candidate.project.rate), 3)} /{' '}
                {fmt(candidate.project.rate, 3)} {nameOf(candidate.product)} {unit(candidate.product)}
              </b>
              {Object.entries(candidate.inputs).map(([id, rate]) => (
                <div key={id} className="between">
                  <span>{nameOf(id)}</span>
                  <span>
                    {fmt(available[id] ?? 0, 3)} available · {fmt(rate, 3)} needed
                  </span>
                </div>
              ))}
              {amount(candidate.missing).map(([k, n]) => (
                <p key={k} className="problem">
                  Short {fmt(n, 3)} {nameOf(k)} {unit(k)}
                </p>
              ))}
              {amount(candidate.recycled).map(([k, n]) => (
                <p key={k}>
                  Recycle {fmt(n, 3)} {nameOf(k)} {unit(k)} locally. Prime the loop before starting.
                </p>
              ))}
              {adjusted !== undefined && Math.abs(adjusted - candidate.project.rate) > 0.00001 && (
                <Button onClick={() => setTarget(adjusted)}>Use available supply</Button>
              )}
              {candidate.clock < 99.999 && (
                <Button onClick={() => setTarget(undefined)}>Full machine</Button>
              )}
            </div>
            {!request && (
              <p className="problem">No single receiving module fits. Choose another recipe.</p>
            )}
            {candidate.clock < 1 && <p className="problem">Select a target at or above a 1% clock.</p>}
          </div>
        ) : !destination ? (
          <p className="problem">This site has no unassigned products for another machine.</p>
        ) : null}
        {trial?.warning && <p className="problem">{trial.warning}</p>}
        {route && (
          <div className="capacity-readout">
            <Service route={route} />
            {account && (
              <>
                <p>
                  All connected inputs cover {fmt(account.coverage * 100, 1)}% of this site’s target.
                </p>
                <Shortage account={account} />
                <Remainder account={trial!.accounts.get(sender.id)!} />
              </>
            )}
          </div>
        )}
        <div className="metric">
          Transport
          <Select
            label="Route transport"
            value={prefs.via}
            onChange={(via) => set({ ...prefs, via: via as Feed['via'] })}
            options={[
              ['auto', 'By distance'],
              ['belt', 'Belts'],
              ['truck', 'Trucks'],
            ]}
          />
        </div>
        {prefs.via === 'auto' && (
          <div className="metric">
            Use trucks from
            <div className="field guide-qty">
              <AmountInput
                label="Truck distance cutoff"
                suffix="m"
                value={prefs.threshold}
                min={1}
                max={50000}
                onChange={(n) => set({ ...prefs, threshold: n! })}
              />
            </div>
          </div>
        )}
        {prefs.via !== 'truck' && (
          <div className="metric">
            Belt
            <Select
              label="Route belt tier"
              value={prefs.belt}
              onChange={(tier) => set({ ...prefs, belt: +tier })}
              options={belts.map((rate, i) => [i + 1, 'Mk.' + (i + 1) + ' · ' + rate + '/min'])}
            />
          </div>
        )}
        {prefs.via !== 'belt' && (
          <div className="metric">
            Round trip with stops
            <div className="field guide-qty">
              <AmountInput
                label="Route round trip"
                suffix="min"
                value={prefs.roundTrip}
                min={0.1}
                max={10000}
                onChange={(n) => set({ ...prefs, roundTrip: n! })}
              />
            </div>
          </div>
        )}
        <p className="fine">
          Each link reserves inputs up to the target, even when another input is short. Straight-line
          estimates use belt ends where known and site centers elsewhere. Each solid product gets its own
          truck or belt. Allow for roads, fuel, buffers and elevation.
          {Object.keys(sender.outputs).some((k) => items[k]?.fluid) && ' Fluids stay in pipes.'}
        </p>
      </div>
    </Modal>
  )
}
