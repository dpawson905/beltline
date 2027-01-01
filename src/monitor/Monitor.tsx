import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Backpack,
  Box,
  ChevronRight,
  LayoutDashboard,
  Map as MapIcon,
  Radio,
  RotateCcw,
  TrainFront,
  TriangleAlert,
  Trophy,
  Zap,
} from 'lucide-react'
import type { PageProps } from '../App'
import { fmt, nameOf, unit } from '../core/catalog'
import { csv, saveText } from '../core/export'
import { Button, Modal, SearchField, Select, Sidebar, Status, Tabs, Toggle } from '../components/UI'
import { Picture } from '../components/Picture'
import type { Amounts } from '../core/catalog'
import type { LiveSupply } from '../inventory/useSupply'
import {
  alertSummary,
  demoMilestones,
  demoSnapshot,
  demoStock,
  demoWorld,
  fromRecipe,
  monitorOrigin,
  powerTotals,
  readMilestones,
  readExtras,
  readMonitor,
  readStock,
  running,
  outputRates,
  stockRows,
  supplyOf,
  type Extras,
  type LiveMachine,
  type LiveMilestone,
  type Stock,
} from './frm'

import { findCauses } from '../world/causes'
import { isDesktop } from '../core/desktop'
import { nameOfPlace } from '../world/data'
import { begin, raise, record, steadyOf, trendOf, type Alert, type Watch } from './alerts'
import { GiveItems } from './GiveItems'
import { ago, AlertList, LiveMap } from './LiveMap'
import { liveWorld, type LiveWorld } from './liveWorld'
import { useBase } from './useBase'

// Reading every machine costs the game some time, so slower data is read less often.
const EVERY = 5000,
  STOCK_EVERY = 15000,
  MILESTONES_EVERY = 60000
const panes = [
  ['board', 'Dashboard', LayoutDashboard],
  ['map', 'Live map', MapIcon],
] as const
const NOTIFY = 'beltline.notify'
type View = 'machines' | 'trains' | 'items' | 'milestones'
type Reading = { time: number; load: number; capacity: number }
const prettyTime = (n: number) =>
  new Date(n).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
function Chart({ readings }: { readings: Reading[] }) {
  const max = Math.max(1, ...readings.map((r) => Math.max(r.capacity, r.load)))
  const first = readings[0],
    last = readings.at(-1)!
  const span = Math.max(last.time - first.time, 1000)
  const points = readings.map(
    (r) => `${(1000 * (r.time - first.time)) / span},${120 - (117 * r.load) / max}`,
  )
  return (
    <div className="chart" aria-label="Power consumption history">
      <div className="y-labels">
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i}>{fmt(((5 - i) * max) / 5, 1)} MW</span>
        ))}
      </div>
      <div className="plot">
        <svg
          preserveAspectRatio="none"
          viewBox="0 0 1000 120"
          width="100%"
          height="100%"
          role="img"
          aria-label={'Latest power draw ' + fmt(last.load, 1) + ' MW'}
        >
          <polyline
            vectorEffect="non-scaling-stroke"
            fill="none"
            strokeWidth="2.6"
            strokeLinejoin="round"
            stroke="var(--orange)"
            points={points.join(' ')}
          />
          {readings.length === 1 && (
            <circle r="4" cy={120 - (117 * last.load) / max} cx={0} fill="var(--orange)" />
          )}
        </svg>
        <div className="x-labels">
          {Array.from({ length: Math.min(readings.length, 6) }, (_, i) => {
            const idx = Math.round(
              (i * (readings.length - 1)) / Math.max(1, Math.min(readings.length, 6) - 1),
            )
            return <span key={i}>{prettyTime(readings[idx].time)}</span>
          })}
        </div>
      </div>
    </div>
  )
}
const demoHistory = () => {
  const t = Date.now()
  return Array.from({ length: 55 }, (_, i) => {
    const s = demoSnapshot(t - (54 - i) * 3000)
    return { time: s.time, ...powerTotals(s) }
  })
}
type Feed = 'demo' | 'connecting' | 'live' | 'disconnected'
function status(m: LiveMachine) {
  return running(m) ? 'good' : m.status === 'Fuse tripped' || m.status === 'No power' ? 'bad' : 'warn'
}
export default function Monitor({
  active,
  onPlan,
  exportData,
  setRemote,
  setLive,
  onAlerts,
}: PageProps & {
  onAlerts: (alerts: Alert[]) => void
  setRemote: (url: string) => void
  setLive: (live?: LiveSupply) => void
}) {
  const [snapshot, set] = useState(() => demoSnapshot())
  const [readings, log] = useState<Reading[]>(demoHistory)
  const [feed, source] = useState<Feed>('demo')
  const [address, input] = useState('http://localhost:8080'),
    [server, connect] = useState('')
  const [useIcons, setIcons] = useState(true)
  const [error, fail] = useState(''),
    [search, query] = useState(''),
    [attention, filter] = useState(false)
  const [view, see] = useState<View>('machines')
  const rail = view === 'trains'
  const setRail = (on: boolean) => see(on ? 'trains' : 'machines')
  const [stock, setStock] = useState<Stock | undefined>(demoStock)
  const [goals, setGoals] = useState<LiveMilestone[] | undefined>(demoMilestones)
  const [playerId, pickPlayer] = useState('')
  const [making, setMaking] = useState<Amounts>()
  const [expanded, expand] = useState(false),
    [selected, select] = useState('')
  const [limit, setLimit] = useState(100)
  const [pane, show] = useState<(typeof panes)[number][0]>('board')
  const [extras, setExtras] = useState<Extras>()
  const [watch, keep] = useState<Watch>()
  const [laid, lay] = useState<LiveWorld>()
  const [focused, focus] = useState('')
  const [notify, setNotify] = useState(() => {
    try {
      return localStorage.getItem(NOTIFY) === 'on' && Notification.permission === 'granted'
    } catch {
      return false
    }
  })
  const notifying = useRef(notify)
  notifying.current = notify
  const sample = useMemo(demoWorld, [])
  const { base, refresh } = useBase(feed === 'live', snapshot)
  const state = useRef<Watch>(undefined)
  const machines = snapshot.machines
  const selectedMachine = [...machines, ...(extras?.miners ?? [])].find((m) => m.id === selected)
  const crate = selectedMachine ? undefined : laid?.world.places.find((p) => p.id === selected)
  const alert = watch?.alerts.find((a) => a.key + a.from === focused)
  const candidate = selectedMachine && fromRecipe(selectedMachine.recipeId, selectedMachine.target)
  const counts = machines.filter(running).length
  const visible = useMemo(
    () =>
      machines.filter(
        (m) =>
          !(attention && running(m)) &&
          [m.name, m.id, m.recipe, m.status].some((v) =>
            v.toLowerCase().includes(search.trim().toLowerCase()),
          ),
      ),
    [machines, attention, search],
  )
  const player = stock?.players?.find((p) => p.id === playerId) ?? stock?.players?.[0]
  const rows = useMemo(
    () =>
      (stock ? stockRows(stock, playerId) : []).filter((r) =>
        r.name.toLowerCase().includes(search.trim().toLowerCase()),
      ),
    [stock, playerId, search],
  )
  const missing = stock
    ? [
        !stock.players && 'player inventory',
        !stock.storage && 'storage',
        !stock.depot && 'the Dimensional Depot',
      ].filter(Boolean)
    : []
  const power = powerTotals(snapshot)
  const alerts = alertSummary(snapshot)
  const demo = feed === 'demo'
  const connected = feed === 'live'
  const busy = feed === 'connecting'
  // Each reading goes through once: remember it, explain it, then raise alerts.
  useEffect(() => {
    if (busy || (feed !== 'demo' && snapshot.sample)) return
    const world = snapshot.sample ? sample : base.world
    let w = state.current ?? begin(snapshot.time)

    if (w.time !== snapshot.time) w = record(w, snapshot, extras)
    const next = liveWorld(world, snapshot, extras, steadyOf(w), snapshot.sample ? [] : stock?.players)
    const places = new Map(next.world.places.map((p) => [p.id, p])),
      leads = new Set(next.known?.links.map(([a]) => a))
    const { watch, fresh } = raise(
      w,
      snapshot,
      next.known ? findCauses(next.known, true) : [],
      (id) => (places.has(id) ? nameOfPlace(places.get(id)!) : undefined),
      (id) => !next.known || leads.has(id),
    )
    state.current = watch
    keep(watch)
    lay(next)
    const news = fresh.filter((a) => !a.early)
    if (news.length && !snapshot.sample) {
      onAlerts(news)
      if (notifying.current)
        new Notification(news[0].title, {
          body: news.length > 1 ? `And ${news.length - 1} more. ${news[0].fix}` : news[0].fix,
          tag: 'beltline',
        })
    }
  }, [snapshot, base.world]) // Slower readings wait for the next snapshot.
  function restart() {
    state.current = undefined
    keep(undefined)
    setExtras(undefined)
    focus('')
  }
  async function toggleNotify(on: boolean) {
    if (on && (!('Notification' in window) || (await Notification.requestPermission()) !== 'granted')) {
      fail('Your browser did not allow notifications. Allow them in its site settings.')
      return
    }
    setNotify(on)
    try {
      localStorage.setItem(NOTIFY, on ? 'on' : 'off')
    } catch {
      /* Session only */
    }
  }
  function openAlert(a: Alert) {
    focus(a.key + a.from)
    show('map')
    expand(false)
  }
  useEffect(() => {
    setRemote(connected && useIcons ? server : '')
  }, [connected, server, useIcons, setRemote])
  useEffect(() => {
    setLive(
      connected ? { supply: stock && supplyOf(stock), playerId, milestones: goals, making } : undefined,
    )
  }, [connected, stock, playerId, goals, making, setLive])
  useEffect(() => {
    if (!active || !demo) return
    const t = setInterval(() => {
      const snap = demoSnapshot()
      set(snap)
      log((prev) => [...prev.slice(-89), { time: snap.time, ...powerTotals(snap) }])
    }, 3000)
    return () => clearInterval(t)
  }, [active, demo])
  useEffect(() => {
    if (!server) return
    const abort = new AbortController()
    let timer: number | undefined,
      first = true,
      stockAt = 0,
      goalsAt = 0,
      extrasAt = 0
    async function read() {
      // Alerts are for when you look elsewhere, so those keep reading.
      if (document.hidden && !first && !notifying.current) {
        timer = window.setTimeout(read, 1000)
        return
      }
      try {
        const snap = await readMonitor(server, abort.signal)
        if (abort.signal.aborted) return
        const entry = { ...powerTotals(snap), time: snap.time }
        if (first) log([entry])
        else log((prev) => [...prev.slice(-89), entry])
        first = false
        set(snap)
        source('live')
        fail('')
        if (Date.now() - stockAt >= STOCK_EVERY) {
          const next = await readStock(server, abort.signal)
          setStock(next)
          setMaking(outputRates(snap))
          stockAt = Date.now()
        }
        if (Date.now() - extrasAt >= STOCK_EVERY) {
          const next = await readExtras(server, abort.signal)
          setExtras(next)
          extrasAt = Date.now()
        }
        if (Date.now() - goalsAt >= MILESTONES_EVERY) {
          const next = await readMilestones(server, abort.signal)
          setGoals(next)
          goalsAt = Date.now()
        }
        timer = window.setTimeout(read, EVERY)
      } catch (e) {
        if (abort.signal.aborted) return
        fail(
          (e instanceof Error ? e.message + '. ' : '') +
            'Check the address, the FRM web server and browser network permissions.',
        )
        source('disconnected')
        connect('')
      }
    }
    void read()
    return () => {
      abort.abort()
      window.clearTimeout(timer)
    }
  }, [server])
  useEffect(() => {
    exportData.current = () =>
      saveText(
        csv([
          [
            'ID',
            'Machine',
            'Recipe',
            'Output/min',
            'Max/min',
            'Efficiency (%)',
            'Status',
            'MW',
            'Reason',
          ],
          ...machines.map((m) => [
            m.id,
            m.name,
            m.recipe,
            m.rate,
            m.target,
            m.efficiency ?? '',
            m.status,
            m.power,
            m.reason,
          ]),
        ]),
        `${snapshot.sample ? 'Demo' : 'Monitor'} - ${snapshot.time}.csv`,
        'text/csv',
      )
    return () => {
      exportData.current = null
    }
  }, [exportData, snapshot, machines])
  function submit() {
    fail('')
    select('')
    if (connected || busy) {
      source('disconnected')
      connect('')
      return
    }
    try {
      connect(monitorOrigin(address))
      restart()
      setStock(undefined)
      setGoals(undefined)
      setMaking(undefined)
      pickPlayer('')
      source('connecting')
      query('')
      filter(false)
      expand(false)
      setRail(false)
    } catch (e) {
      fail((e as Error).message)
    }
  }
  function useDemo() {
    restart()
    source('demo')
    connect('')
    fail('')
    log(demoHistory())
    set(demoSnapshot())
    setStock(demoStock())
    setGoals(demoMilestones())
    pickPlayer('')
    select('')
    query('')
    filter(false)
    setRail(false)
  }
  return (
    <>
      <Sidebar
        title="Live monitor"
        expanded={expanded}
        setExpanded={expand}
        actions={
          <Status
            text={demo ? 'Demo' : connected ? 'Live' : busy ? 'Connecting' : 'Offline'}
            kind={demo ? 'warn' : connected ? 'good' : 'inactive'}
          />
        }
        preview={
          <div className="live-preview">
            <label>
              Ficsit Remote Monitoring
              <input
                type="url"
                className="field"
                aria-label="FRM server"
                disabled={busy || connected}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submit()
                }}
                value={address}
                onChange={(e) => input(e.target.value)}
              />
            </label>
            <Button onClick={submit} className={'full ' + (busy || connected ? '' : 'primary')}>
              {busy ? 'Cancel' : connected ? 'Disconnect' : 'Connect'}
            </Button>
          </div>
        }
      >
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {isDesktop && <GiveItems />}
        <section className="plan-section live-alerts">
          <h2>Alerts</h2>
          <AlertList alerts={watch?.alerts ?? []} now={snapshot.time} open={openAlert} />
          <Toggle value={notify} onChange={(v) => void toggleNotify(v)}>
            Notify me outside Beltline
          </Toggle>
        </section>
        <section className="plan-section">
          <h2>Overview</h2>
          <button
            className="metric"
            onClick={() => {
              setRail(false)
              filter(false)
              query('')
              expand(false)
            }}
          >
            <Box />
            Machines<b>{fmt(machines.length)}</b>
          </button>
          <div className="metric">
            <Zap />
            Producing<b>{fmt(counts)}</b>
          </div>
          <button
            className="metric"
            aria-pressed={attention && !rail}
            onClick={() => {
              setRail(false)
              filter(!attention)
              query('')
              expand(false)
            }}
          >
            <TriangleAlert />
            Needs attention<b>{fmt(machines.length - counts)}</b>
          </button>
          <button
            className="metric"
            aria-pressed={rail}
            onClick={() => {
              setRail(!rail)
              expand(false)
            }}
          >
            <TrainFront />
            Trains<b>{snapshot.trainError ? '—' : fmt(snapshot.trains.length)}</b>
          </button>
          <button
            className="metric"
            aria-pressed={view === 'items'}
            onClick={() => {
              see('items')
              query('')
              expand(false)
            }}
          >
            <Backpack />
            Items<b>{stock ? fmt(stockRows(stock, playerId).length) : '—'}</b>
          </button>
          <button
            className="metric"
            aria-pressed={view === 'milestones'}
            onClick={() => {
              see('milestones')
              query('')
              expand(false)
            }}
          >
            <Trophy />
            Milestones
            <b>{goals ? `${fmt(goals.filter((g) => g.done).length)} / ${fmt(goals.length)}` : '—'}</b>
          </button>
        </section>
        <section className="plan-section">
          <Toggle value={useIcons} onChange={setIcons}>
            Use FRM icons
          </Toggle>
          {demo ? (
            <p>
              Showing a local demo. Start FRM with <code>/frm http start</code> in game chat and connect
              above to see your factory.
            </p>
          ) : (
            <p className="row">
              <Radio />
              {busy
                ? 'Contacting your server…'
                : connected
                  ? 'Reading machines every 5 seconds and items every 15.'
                  : 'Polling stopped.'}
            </p>
          )}
          {connected && (
            <p>
              {base.state === 'reading'
                ? 'Looking for a save of this world…'
                : base.world
                  ? `Belts and pipes come from your save of ${new Date(base.time!).toLocaleString()}.`
                  : 'No save of this world was found, so the map shows buildings without belts.'}
            </p>
          )}
          {connected && base.state !== 'reading' && (!base.world || (laid?.added ?? 0) > 0) && (
            <Button className="full" onClick={refresh}>
              <RotateCcw /> Read the newest save
            </Button>
          )}
          {!demo && !busy && !connected && (
            <Button className="full" onClick={useDemo}>
              Load demo
            </Button>
          )}
        </section>
      </Sidebar>
      <Tabs label="Live views" value={pane} onChange={show} tabs={panes} className="view-tabs surface" />
      {pane === 'map' && laid && active && (
        <LiveMap
          demo={demo}
          world={laid.world}
          frameKey={
            (snapshot.sample ? 'demo' : (base.world?.name ?? 'live')) + !laid.world.places.length
          }
          alert={alert}
          clear={() => focus('')}
          onPick={select}
        />
      )}
      <div className="document surface monitor-data" hidden={pane === 'map'}>
        <div className="row between">
          <h2>Power grid</h2>
          <h3>
            {fmt(power.load, 1)} / {fmt(power.capacity, 1)} MW
          </h3>
        </div>
        {!demo && !connected && (
          <p className="problem" role="status">
            {error || 'Disconnected.'}{' '}
            {snapshot.sample
              ? 'Showing sample data.'
              : 'Last reading at ' + prettyTime(snapshot.time) + '.'}
          </p>
        )}
        <Chart readings={readings} />
        {alerts.map((message) => (
          <p className="problem" key={message}>
            <TriangleAlert />
            {message}
          </p>
        ))}
        <div className="doc-heading">
          <h2>
            {view === 'items'
              ? 'Items'
              : view === 'milestones'
                ? 'Milestones'
                : rail
                  ? 'Trains'
                  : attention
                    ? 'Needs attention'
                    : 'Machines'}
          </h2>
          <div className="row">
            {view === 'items' && (stock?.players?.length ?? 0) > 1 && (
              <Select
                label="Player"
                value={player!.id}
                onChange={pickPlayer}
                options={stock!.players!.map((p) => [p.id, p.name] as const)}
              />
            )}
            {(view === 'machines' || view === 'items') && (
              <SearchField
                label={view === 'items' ? 'Search items…' : 'Search machines…'}
                value={search}
                onChange={(v) => {
                  query(v)
                  setLimit(100)
                }}
              />
            )}
            {(attention || view !== 'machines') && (
              <Button
                onClick={() => {
                  filter(false)
                  setRail(false)
                  query('')
                }}
              >
                All machines
              </Button>
            )}
          </div>
        </div>
        {view === 'items' ? (
          !stock ? (
            <p className="empty">{busy || connected ? 'Reading items…' : 'No item reading yet.'}</p>
          ) : (
            <>
              {player && (
                <p>
                  {player.name}
                  {player.online ? '' : ' (offline)'} · {fmt(player.health, 0)} HP
                  {player.location && ` · at ${player.location.map((n) => fmt(n, 0)).join(', ')} m`}
                </p>
              )}
              {!!missing.length && (
                <p className="problem">
                  <TriangleAlert />
                  FRM did not report {missing.join(' or ')}.
                </p>
              )}
              <div className="stock-row table-head">
                <span>Item</span>
                <span>Carrying</span>
                <span>Storage</span>
                <span>Depot</span>
              </div>
              {rows.map((r) => (
                <div className="stock-row" key={r.id}>
                  <span className="row">
                    <Picture id={r.id} />
                    {r.name}
                  </span>
                  <span>{stock.players ? fmt(r.carried) : '—'}</span>
                  <span>{stock.storage ? fmt(r.stored) : '—'}</span>
                  <span>
                    {stock.depot ? fmt(r.depot) : '—'}
                    {!!r.limit && <small>of {fmt(r.limit)}</small>}
                  </span>
                </div>
              ))}
              {!rows.length && <p className="empty">No items match this view.</p>}
            </>
          )
        ) : view === 'milestones' ? (
          !goals ? (
            <p className="empty">
              {busy || (connected && !stock)
                ? 'Reading milestones…'
                : 'FRM has not reported milestones.'}
            </p>
          ) : (
            [...new Set(goals.map((g) => g.tier))].map((tier) => (
              <section key={tier} className="milestone-tier">
                <h2>Tier {tier}</h2>
                {goals
                  .filter((g) => g.tier === tier)
                  .map((g) => (
                    <div className="metric" key={g.id}>
                      <span>
                        {g.name}
                        {!g.done && !!g.cost.length && (
                          <small>{g.cost.map((c) => `${fmt(c.remaining)} ${c.name}`).join(' · ')}</small>
                        )}
                      </span>
                      <Status text={g.done ? 'Unlocked' : 'To do'} kind={g.done ? 'good' : 'inactive'} />
                    </div>
                  ))}
              </section>
            ))
          )
        ) : rail ? (
          <>
            <div className="train-row table-head">
              <span>Train</span>
              <span>Station</span>
              <span>Speed</span>
              <span>Status</span>
            </div>
            {snapshot.trains.map((t) => (
              <div className="train-row" key={t.id}>
                <span>
                  {t.name}
                  <small>
                    {fmt(t.mass)} / {fmt(t.capacity)} kg
                  </small>
                </span>
                <span>
                  {t.station || 'Unknown'}
                  <small>{t.stops.join(' → ')}</small>
                </span>
                <span>{fmt(t.speed, 1)} km/h</span>
                <span>{t.state}</span>
              </div>
            ))}
            {!snapshot.trains.length && (
              <p className="empty">{snapshot.trainError ?? 'No trains reported.'}</p>
            )}
          </>
        ) : (
          <>
            <div className="monitor-row table-head">
              <span>Machine</span>
              <span>Recipe</span>
              <span>Efficiency</span>
              <span>Status</span>
            </div>
            {visible.slice(0, limit).map((m) => (
              <button key={m.id} className="monitor-row" onClick={() => select(m.id)}>
                <span className="row">
                  <Picture id={m.machine} size="machine" />
                  {m.name}
                </span>
                <span>{m.recipe}</span>
                <span>{m.efficiency === null ? '—' : fmt(m.efficiency, 1) + '%'}</span>
                <Status text={m.status} kind={status(m)} />
                <ChevronRight />
              </button>
            ))}
            {!visible.length && <p className="empty">No machines match this view.</p>}
            {visible.length > limit && (
              <Button className="full" onClick={() => setLimit(limit + 100)}>
                Show more machines
              </Button>
            )}
          </>
        )}
      </div>
      {crate && (
        <Modal title={nameOfPlace(crate)} onClose={() => select('')}>
          {Object.entries(crate.output ?? {}).map(([id, n]) => {
            const t = watch && trendOf(watch, crate.id, id)
            return (
              <div className="metric" key={id}>
                <Picture id={id} />
                <span>
                  {nameOf(id)}
                  {t && Math.abs(t.rate) >= 0.5 && (
                    <small>
                      {t.rate > 0 ? 'Gaining' : 'Losing'} {fmt(Math.abs(t.rate), 1)}/min
                      {t.rate < 0 && `, lasts about ${ago((60000 * t.have) / -t.rate)}`}
                    </small>
                  )}
                </span>
                <b>{fmt(n, 1)}</b>
              </div>
            )
          })}
          {!Object.keys(crate.output ?? {}).length && <p className="empty">Nothing inside.</p>}
          <p className="fine">{crate.id}</p>
        </Modal>
      )}
      {selectedMachine && (
        <Modal
          title={selectedMachine.name}
          onClose={() => select('')}
          actions={
            <>
              <Button onClick={() => select('')}>Close</Button>
              {candidate && (
                <Button
                  className="primary"
                  onClick={() => {
                    select('')
                    onPlan(candidate)
                  }}
                >
                  Plan this recipe
                </Button>
              )}
            </>
          }
        >
          <Status text={selectedMachine.status} kind={status(selectedMachine)} />
          <p>{selectedMachine.reason}</p>
          <div className="metric">
            <span>{selectedMachine.recipe}</span>
            <b>
              {fmt(selectedMachine.rate)} / {fmt(selectedMachine.target)} {unit(selectedMachine.item)}
            </b>
          </div>
          <div className="metric">
            <span>Clock</span>
            <b>{fmt(selectedMachine.clock)}%</b>
          </div>
          <div className="metric">
            <span>Power</span>
            <b>{fmt(selectedMachine.power, 1)} MW</b>
          </div>
          {selectedMachine.location && (
            <div className="metric">
              <span>Location (m)</span>
              <b>{selectedMachine.location.map((x) => fmt(x, 1)).join(', ')}</b>
            </div>
          )}
          <p className="fine">
            {snapshot.sample ? 'Demo machine · ' : ''}
            {selectedMachine.id}
          </p>
        </Modal>
      )}
    </>
  )
}
