import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Box,
  Cable,
  Check,
  Copy,
  Grid2X2,
  Hammer,
  LayoutGrid,
  Lock,
  PencilRuler,
  Plus,
  Redo2,
  RotateCw,
  Trash2,
  Undo2,
  Zap,
} from 'lucide-react'
import { belts, fmt, nameOf } from '../core/catalog'
import { Picture } from '../components/Picture'
import { Button, IconButton, Select } from '../components/UI'
import type { useSupply } from '../inventory/useSupply'
import { BuildFactory } from './BuildFactory'
import type { Design } from './designs'
import type { Factories } from './factories'
import {
  addBlock,
  addLink,
  autoLink,
  factoryLocks,
  FAN,
  flowOf,
  keyOf,
  makersOf,
  MAX_BLOCKS,
  overlaps,
  refuse,
  REACH,
  removeBlock,
  review,
  sameEnd,
  sideText,
  type Gate,
  type Placed,
} from './join'
import { factoryLayout } from './model'
import { grade } from './simulate'
import { SitePlan } from './SitePlan'
import { beltLength, type Board } from './workshop'

const FactoryView = lazy(() => import('../components/FactoryView'))

export function FactoryPage({
  active,
  factories,
  designs,
  supply,
  unlocks,
  openDesign,
  goHome,
  say,
  toast,
}: {
  active: boolean
  factories: Factories
  designs: Design[]
  supply: ReturnType<typeof useSupply>
  unlocks?: string[]
  openDesign: (id: string) => void
  goHome: () => void
  say: (text: string) => void
  toast: React.ReactNode
}) {
  const { edit, undo, redo } = factories
  const site = factories.site!
  const [selected, select] = useState(''),
    [floor, setFloor] = useState(1),
    [view, setView] = useState<'plan' | '3d'>('plan'),
    [building, build] = useState(false)
  const find = (id: string) => designs.find((d) => d.id === id)?.board
  // Renaming must not work out every belt again.
  const { blocks, links } = site
  const f = useMemo(
    () => review({ blocks, links }, (id) => designs.find((d) => d.id === id)?.board),
    [blocks, links, designs],
  )
  const layout = useMemo(
    () => (view === '3d' && f.placed.length ? factoryLayout(f) : undefined),
    [f, view],
  )
  const floors = Math.max(1, ...f.placed.map((k) => k.board.floors))
  const level = Math.min(floor, floors)
  const done = supply.inventory?.progress.done
  const locks = useMemo(() => (done ? factoryLocks(f, done, unlocks) : []), [f, done, unlocks])
  // Solved lessons are real blueprints too.
  const usable = designs.filter((d) => !d.board.lesson || grade(d.board, flowOf(d.board)).works)

  const add = (id: string, board: Board, beside?: Placed, left = false, wire = false) => {
    if (site.blocks.length >= MAX_BLOCKS) {
      say(`A factory holds up to ${MAX_BLOCKS} blueprints.`)
      return
    }
    const next = addBlock(site, f.placed, id, board, beside, left)
    const ready = wire ? autoLink(next.site, review(next.site, find).placed).site : next.site
    edit(ready)
    select(next.id)
  }
  const connect = (from: Gate, to: Gate) => {
    const why = refuse(site, from, to)
    if (why) say(why)
    else edit(addLink(site, from, to))
  }
  const connectAll = () => {
    const { site: next, added } = autoLink(site, f.placed)
    if (added) edit(next)
    say(
      added
        ? `Connected ${added} belt${added === 1 ? '' : 's'}.`
        : 'Nothing left to connect. No free output matches an input that still needs parts.',
    )
  }
  const change = (id: string, patch: Partial<Placed>) => {
    const { x, z, turn } = { ...site.blocks.find((k) => k.id === id)!, ...patch }
    edit({ ...site, blocks: site.blocks.map((k) => (k.id === id ? { ...k, x, z, turn } : k)) })
  }
  const unlink = (id: string) => {
    edit({ ...site, links: site.links.filter((l) => l.id !== id) })
    if (id === selected) select('')
  }
  const block = f.placed.find((k) => k.id === selected),
    link = f.links.find((l) => l.id === selected)
  const turn = () => block && change(block.id, { turn: (block.turn + 1) % 4 })
  const remove = () => {
    if (block) {
      edit(removeBlock(site, block.id))
      select('')
    } else if (link) unlink(link.id)
  }
  useEffect(() => {
    if (!active) return
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || document.querySelector('dialog[open]')) return
      const mod = e.ctrlKey || e.metaKey,
        k = e.key.toLowerCase()
      if (mod && (k === 'z' || k === 'y')) {
        e.preventDefault()
        if (k === 'y' || e.shiftKey) redo()
        else undo()
      } else if (mod || e.altKey) return
      else if (k === 'r') turn()
      else if (k === 'delete' || k === 'backspace') remove()
      else if (k === 'escape') select('')
      else if (k.startsWith('arrow') && block) {
        e.preventDefault()
        const keep = (v: number) => Math.max(-REACH, Math.min(REACH, v))
        const x = keep(block.x + (k === 'arrowright' ? 1 : k === 'arrowleft' ? -1 : 0)),
          z = keep(block.z + (k === 'arrowdown' ? 1 : k === 'arrowup' ? -1 : 0))
        const size = block.size / 8
        // Step over a neighbor instead of stopping against it.
        if (f.placed.some((o) => o.id !== block.id && overlaps({ ...block, x, z }, o)))
          say(`Something is in the way. ${block.name} needs ${size} × ${size} free foundations.`)
        else change(block.id, { x, z })
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const nameFor = (id: string) => f.placed.find((k) => k.id === id)?.name ?? ''
  const gate = (e: Gate['end']) => f.gates.find((g) => sameEnd(g.end, e))!
  const describe = (g: Gate) =>
    `${nameFor(g.end.block)}: ${g.item ? nameOf(g.item) : 'empty'} (${sideText(g)})`
  const trouble = f.notes.filter((n) => n.bad)
  return (
    <div className="bp">
      <aside className="bp-tray surface" aria-label="Your blueprints">
        <h2>Blueprints</h2>
        {usable.map((d) => {
          const made = Object.keys(flowOf(d.board).made)[0]
          return (
            <button
              key={d.id}
              className="bp-tool site-add"
              title={'Add ' + d.board.name}
              onClick={() => add(d.id, d.board)}
            >
              {made ? <Picture id={made} size="machine" /> : <LayoutGrid className="site-blank" />}
              <span>
                {d.board.name}
                <small>Mk.{d.board.tier}</small>
              </span>
              <Plus className="site-plus" />
            </button>
          )
        })}
        {!usable.length && <p>You have no blueprints yet. Build one first, then join it here.</p>}
      </aside>
      <div className="bp-stage">
        <div className="bp-bar surface">
          <IconButton label="All blueprints and lessons" onClick={goHome}>
            <LayoutGrid />
          </IconButton>
          <input
            className="bp-name"
            aria-label="Factory name"
            value={site.name}
            maxLength={40}
            onChange={(e) => edit({ ...site, name: e.target.value || ' ' })}
            onBlur={(e) => !e.target.value.trim() && edit({ ...site, name: 'My factory' })}
          />
          {floors > 1 && (
            <div className="bp-floors" role="group" aria-label="Floors">
              {Array.from({ length: floors }, (_, i) => i + 1).map((n) => (
                <button key={n} aria-pressed={level === n} onClick={() => setFloor(n)}>
                  F{n}
                </button>
              ))}
            </div>
          )}
          <i className="bp-gap" />
          <Button className="subtle" disabled={f.placed.length < 2} onClick={connectAll}>
            <Cable /> Connect matching
          </Button>
          <IconButton label="Undo change" disabled={!factories.canUndo} onClick={undo}>
            <Undo2 />
          </IconButton>
          <IconButton label="Redo change" disabled={!factories.canRedo} onClick={redo}>
            <Redo2 />
          </IconButton>
          <Button
            className="subtle"
            aria-pressed={view === '3d'}
            disabled={!f.placed.length}
            onClick={() => setView(view === '3d' ? 'plan' : '3d')}
          >
            {view === '3d' ? <Grid2X2 /> : <Box />}
            {view === '3d' ? 'Edit' : '3D'}
          </Button>
        </div>
        <div className="bp-area">
          {view === '3d' && layout ? (
            <Suspense fallback={<div className="loading">Opening 3D…</div>}>
              <FactoryView
                layout={layout}
                name={site.name}
                onPick={(id) => {
                  const k = f.placed.find((v) => id?.startsWith(v.id + '/'))
                  select(k?.id ?? '')
                }}
                fallbackLabel="Back to the plan"
                onFallback={() => setView('plan')}
              />
            </Suspense>
          ) : (
            <SitePlan
              factory={f}
              floor={level}
              selected={selected}
              select={select}
              move={(id, x, z) => change(id, { x, z })}
              connect={connect}
              say={say}
            />
          )}
          {!f.placed.length && (
            <div className="site-empty">
              <h2>Join your blueprints into one factory</h2>
              <p>
                {usable.length
                  ? 'Pick a blueprint from the list to add it. Then add the next one and connect them.'
                  : 'Build a blueprint first. Then you can add it here.'}
              </p>
              {!usable.length && (
                <Button className="primary" onClick={goHome}>
                  Build a blueprint
                </Button>
              )}
            </div>
          )}
          {toast}
        </div>
      </div>
      <aside className="bp-side surface" aria-label="Factory status">
        {block && (
          <section className="bp-details" aria-label="Selected blueprint">
            <div className="bp-title">
              <h2>{block.name}</h2>
            </div>
            <p className="fine">
              Mk.{block.board.tier} · {block.size / 8} × {block.size / 8} foundations
            </p>
            {f.gates
              .filter((g) => g.end.block === block.id)
              .map((g) => {
                const own = f.links.filter((l) => sameEnd(g.out ? l.from : l.to, g.end))
                const options = f.gates.filter(
                  (o) =>
                    o.out !== g.out &&
                    o.end.block !== block.id &&
                    !own.some((l) => sameEnd(g.out ? l.to : l.from, o.end)),
                )
                options.sort((a, b) => Number(b.item === g.item) - Number(a.item === g.item))
                const label = `${g.out ? 'Sends' : 'Needs'} ${g.item ? nameOf(g.item) : 'nothing yet'}`
                return (
                  <div className="site-gate" key={keyOf(g.end)}>
                    <div className="metric">
                      {g.item && <Picture id={g.item} size="tiny" />}
                      <span>{label}</span>
                      <b>{fmt(g.rate)}/min</b>
                    </div>
                    {own.map((l) => (
                      <div className="site-joined" key={l.id}>
                        <button onClick={() => select(l.id)}>
                          {g.out ? 'to' : 'from'} {nameFor((g.out ? l.to : l.from).block)}
                        </button>
                        <IconButton
                          label={`Disconnect ${nameFor((g.out ? l.to : l.from).block)}`}
                          onClick={() => unlink(l.id)}
                        >
                          <Trash2 />
                        </IconButton>
                      </div>
                    ))}
                    {own.length < FAN && options.length > 0 && (
                      <Select
                        label={label + ' connects to'}
                        value=""
                        options={[
                          ['', own.length ? 'Add another…' : 'Connect to…'],
                          ...options.map((o) => [keyOf(o.end), describe(o)] as const),
                        ]}
                        onChange={(v) => {
                          const o = options.find((q) => keyOf(q.end) === v)
                          if (o) connect(...((g.out ? [g, o] : [o, g]) as [Gate, Gate]))
                        }}
                      />
                    )}
                  </div>
                )
              })}
            <div className="bp-buttons">
              <Button onClick={turn}>
                <RotateCw /> Turn
              </Button>
              <Button onClick={() => add(block.design, find(block.design)!, block)}>
                <Copy /> Copy
              </Button>
              <Button onClick={() => openDesign(block.design)}>
                <PencilRuler /> Edit
              </Button>
              <Button onClick={remove}>
                <Trash2 /> Remove
              </Button>
            </div>
          </section>
        )}
        {link && (
          <section className="bp-details" aria-label="Selected belt">
            <div className="bp-title">
              {gate(link.from).item && <Picture id={gate(link.from).item!} />}
              <h2>{gate(link.from).item ? nameOf(gate(link.from).item!) : 'Empty belt'}</h2>
            </div>
            <p>
              {nameFor(link.from.block)} → {nameFor(link.to.block)}
            </p>
            <div className="bp-line">
              <span>Moving now</span>
              <b>
                {fmt(f.flow.rate[link.id] ?? 0)} of {fmt(belts[link.tier - 1])}/min
              </b>
            </div>
            <div className="bp-line">
              <span>Belt</span>
              <Select
                label="Belt speed"
                value={link.tier}
                options={belts.map((n, i) => [i + 1, `Mk.${i + 1} · ${n}/min`] as const)}
                onChange={(v) =>
                  edit({
                    ...site,
                    links: site.links.map((l) => (l.id === link.id ? { ...l, tier: +v } : l)),
                  })
                }
              />
            </div>
            {f.lanes[link.id] && (
              <p className="fine">About {fmt(beltLength(f.lanes[link.id].path), 0)} m</p>
            )}
            <div className="bp-buttons">
              <Button onClick={remove}>
                <Trash2 /> Remove
              </Button>
            </div>
          </section>
        )}
        {f.placed.length > 0 && !block && !link && (
          <>
            <section>
              <h2>{trouble.length ? 'To fix' : 'Flow check'}</h2>
              {f.notes.slice(0, 8).map((n) => (
                <button
                  key={n.id + n.text}
                  className={'bp-issue' + (n.bad ? ' bad' : '')}
                  onClick={() => {
                    setView('plan')
                    select(n.id)
                  }}
                >
                  <AlertTriangle />
                  <span>{n.text}</span>
                </button>
              ))}
              {!trouble.length && (
                <p className="bp-good">
                  <Check /> {f.links.length ? 'Everything connected flows.' : 'No problems so far.'}
                </p>
              )}
            </section>
            <section>
              <h2>Still to bring in</h2>
              {f.needs.map((n) => {
                const makers = makersOf(n.item, usable).slice(0, 2)
                const beside = f.placed.find((k) => k.id === n.gates[0].end.block)
                return (
                  <div className="site-gate" key={n.item}>
                    <div className="metric">
                      <Picture id={n.item} size="tiny" />
                      <span>{nameOf(n.item)}</span>
                      <b>{fmt(n.rate)}/min</b>
                    </div>
                    {makers.map((d) => (
                      <Button
                        className="subtle"
                        key={d.id}
                        onClick={() => add(d.id, d.board, beside, true, true)}
                      >
                        <Plus /> Add {d.board.name}
                      </Button>
                    ))}
                  </div>
                )
              })}
              {!f.needs.length && <p>Nothing. Every input is connected.</p>}
            </section>
            <section>
              <h2>Comes out</h2>
              {f.makes.map((m) => (
                <div className="metric" key={m.item}>
                  <Picture id={m.item} size="tiny" />
                  <span>{nameOf(m.item)}</span>
                  <b>{fmt(m.rate)}/min</b>
                </div>
              ))}
              {!f.makes.length && <p>Nothing leaves the factory yet.</p>}
              <div className="metric">
                <Zap />
                <span>Power</span>
                <b>{fmt(f.power, 1)} MW</b>
              </div>
            </section>
            {locks.length > 0 && (
              <section className="bp-lockbox">
                <b>
                  <Lock /> Locked in your save
                </b>
                <ul>
                  {locks.map((l) => (
                    <li key={l.what}>
                      {l.what} <span>{l.label}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
        {!f.placed.length && (
          <section>
            <h2>How to</h2>
            <ol className="bp-steps">
              <li>Add two or more of your blueprints.</li>
              <li>Drag from an orange output to a blue input, or press Connect matching.</li>
              <li>Fix what is listed here, then press Build this factory.</li>
            </ol>
          </section>
        )}
        <Button
          className="primary full bp-export"
          disabled={!f.placed.length}
          onClick={() => build(true)}
        >
          <Hammer /> Build this factory
        </Button>
      </aside>
      {building && (
        <BuildFactory
          name={site.name}
          factory={f}
          find={find}
          supply={supply}
          locks={locks}
          onClose={() => build(false)}
        />
      )}
    </div>
  )
}
