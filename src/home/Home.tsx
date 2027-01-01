import { useEffect, useMemo, useState } from 'react'
import {
  Blocks,
  Box,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  EyeOff,
  Map as MapIcon,
  PackageSearch,
  RotateCcw,
  Rows3,
  TriangleAlert,
  Zap,
} from 'lucide-react'
import { fmt, items, nameOf } from '../core/catalog'
import { nextGoal, saveGoals } from '../core/goals'
import { INITIAL, type Project } from '../core/project'
import { compareParts } from '../core/supplies'
import { useSupply } from '../inventory/useSupply'
import { Picture } from '../components/Picture'
import { isDesktop } from '../core/desktop'
import { Button, Modal, Select } from '../components/UI'
import { ItemPicker } from '../planner/Settings'
import { ago } from '../monitor/LiveMap'
import { useTerrain } from '../world/atlas'
import { nominalRate, productOf, type World } from '../world/data'
import { useExploredOnly } from '../world/explored'
import { FactoryMap } from '../world/FactoryMap'
import { useReport } from '../desktop/calculate'
import { offersFor, offerText, type Advice, type Offer, type Topic } from '../world/improve'
import { sampleWorld } from '../world/sample'
import { bounds } from '../world/spatial'
import { useNewest } from './useNewest'

const topics = [
  ['problem', 'Problems', TriangleAlert],
  ['spare', 'Spare parts', PackageSearch],
  ['belts', 'Belts', Rows3],
  ['power', 'Power lines', Zap],
] as const
const icons = Object.fromEntries(topics.map(([id, , Icon]) => [id, Icon])) as Record<
  Topic,
  (typeof topics)[number][2]
>
const NONE = new Map()
const EMPTY: never[] = []
const nothing = () => {}
const HIDDEN = 'beltline.hidden'
const CLOSE = 1000
const FIRST = 3,
  LIST = 10
type Shown = Omit<Advice, 'weight' | 'topic'> & { topic: Topic | 'need' }

const fromYou = (at: readonly number[], you: readonly number[]) => {
  const d = Math.hypot(at[0] - you[0], at[1] - you[1])
  return d < 50
    ? 'Right by you'
    : d < 1000
      ? `${fmt(d, 0)} m from you`
      : `${fmt(d / 1000, 1)} km from you`
}
function readHidden(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(HIDDEN) ?? '[]')
    return Array.isArray(list) ? list.filter((v) => typeof v === 'string') : []
  } catch {
    return []
  }
}
function Stat({ name, value, of, unit }: { name: string; value: number; of: number; unit: string }) {
  return (
    <div className="stat">
      <small>{name}</small>
      <p>
        <strong>{fmt(value, 0)}</strong> of {fmt(of, 0)} {unit}
      </p>
      <div
        className="meter"
        role="meter"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={Math.max(of, value)}
        aria-valuenow={value}
      >
        <i style={{ width: `${of ? Math.min(100, (100 * value) / of) : 0}%` }} />
      </div>
    </div>
  )
}
// What the next milestone still needs, from the same save.
function NextMilestone({ open }: { open: () => void }) {
  const { supply, player, inventory } = useSupply()
  const goal = useMemo(
    () => inventory && nextGoal(saveGoals(inventory), inventory.progress.active),
    [inventory],
  )
  if (!goal || !supply) return null
  const parts = compareParts(goal.need, supply, player?.id)
  const lacking = parts.filter((r) => r.missing).length
  return (
    <section className="surface home-card">
      <small>Next milestone · Tier {goal.tier}</small>
      <h2>{goal.name}</h2>
      <p>
        {lacking
          ? `You still need ${lacking} ${lacking === 1 ? 'kind' : 'kinds'} of part.`
          : 'You have all the parts.'}
      </p>
      {parts.map((r) => {
        const have = r.need - r.missing
        return (
          <div className="home-part" key={r.id}>
            <Picture id={r.id} size="tiny" />
            <span>{nameOf(r.id)}</span>
            <small>
              {fmt(have, 0)} of {fmt(r.need, 0)}
            </small>
            <div className="meter" aria-hidden="true">
              <i style={{ width: `${(100 * have) / r.need}%` }} />
            </div>
          </div>
        )
      })}
      <Button className="full" onClick={open}>
        Open Goals <ChevronRight />
      </Button>
    </section>
  )
}
export default function Home({
  active,
  onOpen,
  onWorld,
  onPlan,
  go,
}: {
  active: boolean
  onWorld: (world: World) => void
  onOpen: (world: World, spot?: [number, number]) => void
  onPlan: (p: Project) => void
  go: (page: 'planner' | 'builder' | 'explorer' | 'goals') => void
}) {
  const { files, read, loading, error, chosen, choose, refresh } = useNewest(active)
  const [example, tryExample] = useState(false)
  const [opened, unfold] = useState('')
  const [all, seeAll] = useState(false)
  const [topic, filter] = useState<Topic>()
  const [limit, more] = useState(FIRST)
  const [shown, show] = useState<Shown>()
  const [wanted, want] = useState('')
  const [picking, pick] = useState(false)
  const [hidden, setHidden] = useState(readHidden)
  const sample = useMemo(() => (example ? sampleWorld() : undefined), [example])
  const source = read?.world ?? sample
  useEffect(() => {
    if (read) onWorld(read.world)
  }, [read])
  // Autosaves of one world share its name, so a new one does not move the map.
  const world = useMemo(() => source && { ...source, name: source.session ?? source.name }, [source])
  const report = useReport(source, world)
  const terrain = useTerrain(world?.fog)
  const only = useExploredOnly()
  const background =
    world?.source !== 'save' || !terrain.atlas ? 'plain' : terrain.detail ? 'real' : 'game'
  const you = world?.landmarks?.find((m) => m.kind === 'player')?.at
  const whole = useMemo(
    () => (world ? bounds(world) : { x: 0, y: 0, z: 0, width: 80, depth: 60, height: 10 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [world?.name],
  )
  const frame = useMemo(
    () =>
      shown
        ? {
            x: shown.at[0],
            y: shown.at[1],
            z: 0,
            width: Math.max(96, shown.reach * 2.6),
            depth: Math.max(81, shown.reach * 2.2),
            height: 32,
          }
        : whole,
    [shown, whole],
  )
  const traced = useMemo(() => (shown ? new Set(shown.trail) : null), [shown])
  const marker = useMemo(() => (shown ? { x: shown.at[0], y: shown.at[1] } : undefined), [shown])
  // Power lines cover everything else, so they only show when they matter.
  const drawn = useMemo(
    () => world && (shown?.topic === 'power' ? world : { ...world, wires: undefined }),
    [world, shown?.topic],
  )
  const open = useMemo(
    () => report?.advice.filter((a) => !hidden.includes(a.key)) ?? [],
    [report, hidden],
  )
  const count = (t: Topic) => open.filter((a) => a.topic === t).length
  // One kind should not crowd out the others.
  const rows = useMemo(() => {
    if (topic) return open.filter((a) => a.topic === topic)
    const seen: Record<string, number> = {}
    return [
      ...open.filter((a) => (seen[a.topic] = (seen[a.topic] ?? 0) + 1) <= 3),
      ...open.filter((a) => {
        seen['-' + a.topic] = (seen['-' + a.topic] ?? 0) + 1
        return seen['-' + a.topic] > 3
      }),
    ]
  }, [open, topic])
  // Every part that leaves a machine now, most machines first.
  const made = useMemo(() => {
    const list = new Map<string, { item: string; rate: number; machines: number }>()
    for (const p of world?.places ?? []) {
      const item = p.kind === 'machine' && !p.paused && productOf(p)
      const rate = ((nominalRate(p) ?? 0) * (p.efficiency ?? 100)) / 100
      if (!item || rate <= 0) continue
      const row = list.get(item) ?? { item, rate: 0, machines: 0 }
      list.set(item, { item, rate: row.rate + rate, machines: row.machines + 1 })
    }
    return [...list.values()].sort((a, b) => b.machines - a.machines || b.rate - a.rate)
  }, [world])
  const map = {
    vents: NONE,
    findings: NONE,
    detail: 'efficiency',
    selected: null,
    onPick: nothing,
    grid: background === 'plain',
    background,
    terrain,
    restricted: only && !!world?.fog,
    nodes: EMPTY,
    tool: 'inspect',
    measure: EMPTY,
    onPosition: nothing,
  } as const
  const offers = useMemo(() => {
    if (!world || !report || !wanted) return []
    const near = offersFor(world, report.lines, wanted, you, CLOSE)
    return (near.length ? near : offersFor(world, report.lines, wanted, you, Infinity)).slice(0, 4)
  }, [world, report, wanted, you])
  const stored = useMemo(
    () =>
      wanted && world
        ? world.places.reduce((n, p) => n + (p.kind === 'storage' ? (p.output?.[wanted] ?? 0) : 0), 0)
        : 0,
    [world, wanted],
  )
  function lookAt(o: Offer, item: string) {
    show({
      key: 'offer',
      topic: 'need',
      title: nameOf(o.line.item) + ' to spare',
      text: offerText(o, item),
      fix: '',
      item: o.line.item,
      at: o.line.at,
      reach: 48,
      trail: o.line.makers.map((m) => m.id),
    })
  }
  function hide(keys: string[]) {
    setHidden(keys)
    unfold('')
    try {
      localStorage.setItem(HIDDEN, JSON.stringify(keys))
    } catch {
      /* Session only */
    }
  }
  const offerRow = (o: Offer, item: string, n: number) => (
    <button className="whatif-row" key={n} onClick={() => lookAt(o, item)}>
      <Picture id={o.machine ?? o.line.item} />
      <span>{offerText(o, item)}</span>
      <ChevronRight />
    </button>
  )
  if (!world || !report)
    return (
      <section className="document surface home-start">
        {loading ? (
          <>
            <h1>Reading your newest save…</h1>
            <p>Your world shows up here in a moment.</p>
          </>
        ) : (
          <>
            <h1>Welcome to Beltline</h1>
            <p>
              {error ||
                (isDesktop
                  ? 'The desktop app cannot find your saves by itself yet. Open a save yourself, or look around first.'
                  : 'No Satisfactory saves were found on this computer. Open a save yourself, or look around first.')}
            </p>
            <div className="home-choices">
              <Button className="primary" onClick={() => go('explorer')}>
                <MapIcon /> Open a save
              </Button>
              <Button onClick={() => tryExample(true)}>
                <PackageSearch /> Show an example world
              </Button>
              <Button onClick={() => go('planner')}>
                <Box /> Plan a factory
              </Button>
              <Button onClick={() => go('builder')}>
                <Blocks /> Build a blueprint
              </Button>
            </div>
            {error && (
              <Button onClick={refresh}>
                <RotateCcw /> Try again
              </Button>
            )}
          </>
        )}
      </section>
    )
  return (
    <>
      <div className="home-page">
        <header className="home-head">
          <div>
            <h1>{read ? world.name : 'Example world'}</h1>
            <p className="home-when">
              {!read
                ? 'This is not your world. It only shows how the page works.'
                : loading
                  ? 'Reading a newer save…'
                  : `Saved ${ago(Date.now() - read.time).replace(/(min|h.*)$/, '$1 ago')}${world.hours ? ` · ${fmt(world.hours, 0)} h played` : ''}`}
            </p>
            {error && <p className="error">{error}</p>}
          </div>
          <div className="home-tools">
            {files && files.length > 1 && (
              <Select
                label="Save"
                value={chosen}
                onChange={choose}
                options={[
                  ['', 'Always the newest save'],
                  ...files.slice(0, 60).map((f) => [f.name, f.name] as const),
                ]}
              />
            )}
          </div>
        </header>
        <div className="stats">
          <Stat
            name="Machines running well"
            value={report.machines.well}
            of={report.machines.all}
            unit=""
          />
          <Stat
            name="Power in use"
            value={Math.round(report.power.used)}
            of={Math.round(report.power.made)}
            unit="MW"
          />
        </div>
        <div className="home-columns">
          <section className="surface home-card home-advice">
            <h2>{all ? 'What to improve' : 'Do next'}</h2>
            {all && (
              <div className="home-topics" role="group" aria-label="Kind of suggestion">
                {topics.map(([id, name, Icon]) => (
                  <button
                    type="button"
                    key={id}
                    aria-pressed={topic === id}
                    onClick={() => {
                      filter(topic === id ? undefined : id)
                      more(LIST)
                    }}
                  >
                    <Icon />
                    <span>{name}</span>
                    <b>{count(id)}</b>
                  </button>
                ))}
              </div>
            )}
            {rows.slice(0, limit).map((a) => {
              const Icon = icons[a.topic]
              const unfolded = opened === a.key
              return (
                <div className="advice" key={a.key} data-open={unfolded || undefined}>
                  <button
                    className="whatif-row"
                    aria-expanded={unfolded}
                    onClick={() => unfold(unfolded ? '' : a.key)}
                  >
                    {a.item ? <Picture id={a.item} /> : <Icon />}
                    <span>
                      <b>{a.title}</b>
                      <small>
                        {[
                          a.offers?.length && 'You can fix this with spare parts',
                          a.by && a.by !== a.item && 'By ' + nameOf(a.by),
                          you && fromYou(a.at, you),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </span>
                    <ChevronDown />
                  </button>
                  {unfolded && (
                    <div className="advice-more">
                      <p>
                        {a.text} {a.fix}
                      </p>
                      {!!a.offers?.length && (
                        <>
                          <h3>Use what you already have</h3>
                          {a.offers.map((o, n) => offerRow(o, a.item!, n))}
                        </>
                      )}
                      <div className="row">
                        <Button className="primary" onClick={() => show(a)}>
                          <MapIcon /> Show on map
                        </Button>
                        <Button onClick={() => hide([...hidden, a.key])}>
                          <EyeOff /> Hide this
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
            {!rows.length && (
              <p className="row">
                <CircleCheck /> Nothing to improve here.
              </p>
            )}
            <div className="row">
              {!all
                ? rows.length > FIRST && (
                    <Button
                      onClick={() => {
                        seeAll(true)
                        more(LIST)
                      }}
                    >
                      See all {rows.length}
                    </Button>
                  )
                : rows.length > limit && <Button onClick={() => more(limit + 20)}>Show more</Button>}
              {all && (
                <Button
                  onClick={() => {
                    seeAll(false)
                    filter(undefined)
                    more(FIRST)
                  }}
                >
                  Show less
                </Button>
              )}
              {all && hidden.length > 0 && (
                <Button onClick={() => hide([])}>Bring back hidden suggestions</Button>
              )}
            </div>
          </section>
          <div className="home-side">
            <section className="surface home-card">
              <h2>Need more of something?</h2>
              <Button className="full" onClick={() => pick(true)}>
                {wanted ? <Picture id={wanted} size="tiny" /> : <PackageSearch />}
                {wanted ? nameOf(wanted) : 'Choose a part'}
              </Button>
              {wanted && (
                <>
                  {stored > 0 && <p>You have {fmt(stored, 0)} in storage.</p>}
                  {offers.map((o, n) => offerRow(o, wanted, n))}
                  {!offers.length && <p>No line in your world has parts to spare for this.</p>}
                  <Button
                    className="full"
                    onClick={() =>
                      onPlan({ ...INITIAL, name: nameOf(wanted).slice(0, 64), product: wanted })
                    }
                  >
                    <Box /> Plan a new line
                  </Button>
                </>
              )}
            </section>
            {read && !chosen && <NextMilestone key={read.time} open={() => go('goals')} />}
          </div>
        </div>
        {made.length > 0 && (
          <details className="home-fold">
            <summary>
              <ChevronRight /> What your machines make
            </summary>
            <div className="home-made">
              {made.map((m) => (
                <div key={m.item}>
                  <Picture id={m.item} size="tiny" />
                  <span>{nameOf(m.item)}</span>
                  <small>
                    {fmt(m.rate, 1)} {items[m.item]?.fluid ? 'm³' : ''}/min
                  </small>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
      {shown && drawn && (
        <Modal
          title={shown.title}
          onClose={() => show(undefined)}
          wide
          actions={
            <Button className="primary" onClick={() => onOpen(source!, [shown.at[0], shown.at[1]])}>
              <MapIcon /> Open in World
            </Button>
          }
        >
          <div className="home-spot">
            <FactoryMap {...map} world={drawn} frame={frame} traced={traced} marker={marker} />
          </div>
          <p>
            {shown.text} {shown.fix}
          </p>
        </Modal>
      )}
      {picking && (
        <ItemPicker
          current={wanted}
          onClose={() => pick(false)}
          onSelect={(id) => {
            want(id)
            pick(false)
          }}
        />
      )}
    </>
  )
}
