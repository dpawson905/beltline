import { useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { ChevronRight, RotateCcw, TriangleAlert, X } from 'lucide-react'
import { Button, IconButton, Sidebar } from '../components/UI'
import { Picture } from '../components/Picture'
import { nameOfPlace, productOf, type Place, type World } from './data'
import type { Effect, Forecast, Removal } from './flows'
import { fmt, humanize, items, nameOf } from '../core/catalog'

const unit = (id: string) => (items[id]?.fluid ? ' m³/min' : '/min')
export const duration = (minutes: number) =>
  minutes < 90
    ? `${fmt(Math.max(1, minutes), 0)} min`
    : minutes < 60 * 48
      ? `${fmt(minutes / 60, 0)} h`
      : `${fmt(minutes / 1440, 0)} days`
const titleOf = (p: Place) => {
  const item = p.kind === 'machine' ? productOf(p) : undefined
  return nameOfPlace(p) + (item ? ` (${nameOf(item)})` : '')
}
function reasonOf(e: Effect) {
  const what = e.item ? nameOf(e.item) : 'parts'
  const wait = e.minutes >= 1 ? ` Stock lasts about ${duration(e.minutes)}.` : ''
  if (e.why === 'power') return 'Loses its power line.'
  if (e.why === 'gain') return `Gets more parts. ${fmt(100 * e.from, 0)}% → ${fmt(100 * e.to, 0)}%.`
  if (e.why === 'blocked') return `Fills up with ${what}, which has nowhere left to go.`
  if (e.why === 'idle') return `Nothing would take its ${what}.`
  if (e.to < 0.01) return `Gets no ${what}.${wait}`
  return `Gets less ${what}. ${fmt(100 * e.from, 0)}% → ${fmt(100 * e.to, 0)}%.${wait}`
}
type Group = { key: string; rows: Effect[]; title: string; text: string; type: string; item?: string }
function grouped(effects: Effect[], places: Map<string, Place>) {
  const groups = new Map<string, Group>()
  for (const e of effects) {
    const p = places.get(e.id)
    if (!p) continue
    const title = titleOf(p),
      text = reasonOf(e),
      key = title + text
    const g = groups.get(key)
    if (g) g.rows.push(e)
    else
      groups.set(key, {
        key,
        rows: [e],
        title,
        text,
        type: p.type,
        item: p.kind === 'machine' ? productOf(p) : undefined,
      })
  }
  return [...groups.values()].sort((a, b) => b.rows.length - a.rows.length)
}

export function WhatIf({
  world,
  removed,
  change,
  result,
  show,
  close,
  expanded,
  expand,
}: {
  world: World
  removed: string[]
  change: (ids: string[]) => void
  result: Removal
  show: (id: string) => void
  close: () => void
  expanded: boolean
  expand: Dispatch<SetStateAction<boolean>>
}) {
  const places = useMemo(() => new Map(world.places.map((p) => [p.id, p])), [world])
  const paths = useMemo(() => new Map(world.paths.map((p) => [p.id, p])), [world])
  const { lost, idle, gains, stops, slows } = useMemo(() => {
    const worse = result.effects.filter((e) => e.why !== 'gain' && e.why !== 'idle')
    return {
      lost: grouped(worse, places),
      idle: grouped(
        result.effects.filter((e) => e.why === 'idle'),
        places,
      ),
      gains: grouped(
        result.effects.filter((e) => e.why === 'gain'),
        places,
      ),
      stops: worse.filter((e) => e.to < 0.01).length,
      slows: worse.filter((e) => e.to >= 0.01).length,
    }
  }, [result, places])
  const less = Object.entries(result.parts)
    .filter(([, n]) => n < 0)
    .sort((a, b) => a[1] - b[1])
  const headline = !removed.length
    ? 'Click anything on the map'
    : stops || slows
      ? [
          stops && `${stops} ${stops === 1 ? 'machine stops' : 'machines stop'}`,
          slows && `${slows} ${slows === 1 ? 'slows' : 'slow'} down`,
        ]
          .filter(Boolean)
          .join(', ')
      : idle.length
        ? 'Some machines have nothing to do'
        : 'Nothing else stops'
  const power = result.power
  return (
    <Sidebar
      className="check-sidebar whatif"
      title="What if I remove it?"
      expanded={expanded}
      setExpanded={expand}
      actions={
        <IconButton label="Stop trying removals" onClick={close}>
          <X />
        </IconButton>
      }
      preview={
        <div className="check-preview" aria-live="polite">
          <small>Your save stays as it is</small>
          <b>{headline}</b>
        </div>
      }
    >
      <p className="fine">
        Click a building, belt or pipe to take it away. Click it again to put it back.
      </p>
      {removed.length > 0 && (
        <section className="plan-section">
          <h2>Taken away</h2>
          {removed.slice(0, 12).map((id) => {
            const p = places.get(id)
            const name = p ? titleOf(p) : humanize(paths.get(id)?.type ?? id)
            return (
              <div className="metric" key={id}>
                {name}
                <IconButton
                  label={'Put back ' + name}
                  onClick={() => change(removed.filter((v) => v !== id))}
                >
                  <RotateCcw />
                </IconButton>
              </div>
            )
          })}
          {removed.length > 12 && <p className="fine">And {removed.length - 12} more</p>}
          {removed.length > 1 && (
            <Button className="full" onClick={() => change([])}>
              Put everything back
            </Button>
          )}
        </section>
      )}
      {power && power.made < power.madeBefore - 0.5 && (
        <div className={power.used > power.made ? 'problem' : 'whatif-power'}>
          {power.used > power.made && <TriangleAlert />}
          <span>
            Power falls from {fmt(power.madeBefore, 0)} to {fmt(power.made, 0)} MW. Your machines can
            draw {fmt(power.used, 0)} MW{power.used > power.made ? ', so the fuse could trip.' : '.'}
          </span>
        </div>
      )}
      {less.length > 0 && (
        <section className="plan-section">
          <h2>You would make less</h2>
          {less.slice(0, 8).map(([id, n]) => (
            <div className="metric" key={id}>
              <Picture id={id} />
              {nameOf(id)}
              <b>
                −{fmt(-n, 1)}
                {unit(id)}
              </b>
            </div>
          ))}
          {less.length > 8 && <p className="fine">And {less.length - 8} more parts</p>}
        </section>
      )}
      <Rows title="What it holds up" groups={lost} show={show} />
      <Rows title="Left with nothing to do" groups={idle} show={show} />
      <Rows title="Gets more" groups={gains} show={show} />
      {removed.length > 0 && (
        <p className="fine">
          An estimate from rated speeds and the last five minutes before the save. Trains, trucks and
          things you carry by hand are not followed.
        </p>
      )}
    </Sidebar>
  )
}
function Rows({ title, groups, show }: { title: string; groups: Group[]; show: (id: string) => void }) {
  const [all, more] = useState(false)
  const [turn, next] = useState<Record<string, number>>({})
  if (!groups.length) return null
  return (
    <section className="plan-section">
      <h2>{title}</h2>
      {(all ? groups : groups.slice(0, 6)).map((g) => (
        <button
          className="whatif-row"
          key={g.key}
          onClick={() => {
            const i = turn[g.key] ?? 0
            show(g.rows[i % g.rows.length].id)
            next({ ...turn, [g.key]: i + 1 })
          }}
        >
          <Picture id={g.item ?? g.type} size="machine" />
          <span>
            <b>
              {g.rows.length > 1 ? g.rows.length + ' × ' : ''}
              {g.title}
            </b>
            <small>{g.text}</small>
          </span>
          <ChevronRight />
        </button>
      ))}
      {groups.length > 6 && !all && (
        <Button className="full" onClick={() => more(true)}>
          Show {groups.length - 6} more
        </Button>
      )}
    </section>
  )
}

export function forecastText(f: Forecast) {
  const what = nameOf(f.item)
  if (f.kind === 'full') return 'Full'
  if (f.kind === 'fills') return `Full of ${what} in about ${duration(f.minutes!)}`
  if (f.kind === 'empties') return `Out of ${what} in about ${duration(f.minutes!)}`
  if (f.kind === 'steady') return `${what} stays about level`
  return `Depends on a train, truck or another container, so one save cannot tell`
}
export function StockWatch({
  world,
  rows,
  inspect,
}: {
  world: World
  rows: Forecast[]
  inspect: (id: string) => void
}) {
  const places = new Map(world.places.map((p) => [p.id, p]))
  const list = rows
    .filter((f) => f.minutes !== undefined && places.has(f.id))
    .sort(
      (a, b) => Number(b.kind === 'empties') - Number(a.kind === 'empties') || a.minutes! - b.minutes!,
    )
  if (!list.length) return null
  return (
    <details className="stock-watch">
      <summary>Filling up or running out ({list.length})</summary>
      {list.slice(0, 20).map((f) => (
        <button className="whatif-row" key={f.id + f.item} onClick={() => inspect(f.id)}>
          <Picture id={f.item} size="machine" />
          <span>
            <b>{forecastText(f)}</b>
            <small>
              {fmt(f.have, 0)} inside · {f.rate > 0 ? '+' : '−'}
              {fmt(Math.abs(f.rate), 1)}/min · {nameOfPlace(places.get(f.id)!)}
            </small>
          </span>
          <ChevronRight />
        </button>
      ))}
    </details>
  )
}
