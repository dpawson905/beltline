import { useState } from 'react'
import { ChevronDown, Copy, RotateCw, Trash2 } from 'lucide-react'
import { belts, byRecipe, fmt, items, nameOf, primary } from '../core/catalog'
import { AmountInput, Button, Modal, SearchField, Select } from '../components/UI'
import { Picture } from '../components/Picture'
import type { Flow } from './simulate'
import { hasUnlocked } from './unlocks'
import {
  beltAt,
  beltLength,
  builderRecipes,
  crossings,
  findPart,
  INPUT,
  isEdge,
  isMachine,
  FASTEST,
  labelOf,
  LIFT,
  portsOf,
  ratesOf,
  shardsFor,
  type Belt,
  type Board,
  type Part,
  type PortRef,
} from './workshop'

const recipeLabel = (id: string) => {
  const r = byRecipe.get(id)!
  return r.name.replace('Alternate: ', '')
}
export function RecipePicker({
  machine,
  allowed,
  done,
  onPick,
  onClose,
}: {
  machine: string
  allowed?: string[]
  done?: string[]
  onPick: (id: string) => void
  onClose: () => void
}) {
  const [find, search] = useState('')
  const list = builderRecipes
    .filter((r) => r.machine === machine && (!allowed || allowed.includes(r.id)))
    .filter((r) => (r.name + ' ' + nameOf(primary(r))).toLowerCase().includes(find.trim().toLowerCase()))
    .sort(
      (a, b) =>
        Number(a.id.includes('Alternate')) - Number(b.id.includes('Alternate')) ||
        a.name.localeCompare(b.name),
    )
  return (
    <Modal title={'What should this ' + nameOf(machine) + ' make?'} onClose={onClose}>
      <SearchField label="Find a recipe" value={find} onChange={search} focus />
      <div className="bp-recipes">
        {list.map((r) => (
          <button key={r.id} className="pick-row" onClick={() => onPick(r.id)}>
            <Picture id={primary(r)} />
            <span>
              {recipeLabel(r.id)}
              <small>
                {Object.entries(r.inputs)
                  .map(([id, n]) => `${fmt((n * 60) / r.seconds)} ${nameOf(id)}`)
                  .join(' + ')}
                {r.id.includes('Alternate') ? ' · alternate' : ''}
                {done && !hasUnlocked(r.id, done) ? ' · locked in your save' : ''}
              </small>
            </span>
            <b>{fmt((r.outputs[primary(r)] * 60) / r.seconds)}/min</b>
          </button>
        ))}
        {!list.length && <p>No recipe matches.</p>}
      </div>
    </Modal>
  )
}
function ItemChoice({ onPick, onClose }: { onPick: (id: string) => void; onClose: () => void }) {
  const [find, search] = useState('')
  const useful = new Set(builderRecipes.flatMap((r) => [...Object.keys(r.inputs), primary(r)]))
  const list = [...useful]
    .filter((id) => nameOf(id).toLowerCase().includes(find.trim().toLowerCase()))
    .sort(
      (a, b) =>
        Number(!!items[b].resource) - Number(!!items[a].resource) || nameOf(a).localeCompare(nameOf(b)),
    )
  return (
    <Modal title="What arrives here?" onClose={onClose}>
      <SearchField label="Find an item" value={find} onChange={search} focus />
      <div className="bp-recipes">
        {list.map((id) => (
          <button key={id} className="pick-row" onClick={() => onPick(id)}>
            <Picture id={id} />
            <span>{nameOf(id)}</span>
          </button>
        ))}
      </div>
    </Modal>
  )
}
export function PartDetails({
  board,
  part: p,
  flow,
  change,
  turn,
  copy,
  remove,
  connect,
  disconnect,
  recipes,
  done,
  fixed,
}: {
  board: Board
  part: Part
  flow: Flow
  change: (p: Part) => void
  turn: () => void
  copy: () => void
  remove: () => void
  connect: (from: PortRef, to: PortRef) => void
  disconnect: (id: string) => void
  recipes?: string[]
  done?: string[]
  fixed: boolean
}) {
  const [picking, pick] = useState(false)
  const rates = ratesOf(p)
  const ports = portsOf(p)
  const targets = (from: (typeof ports)[number]) =>
    board.parts.flatMap((o) => {
      if (o.id === p.id) return []
      const list = portsOf(o).filter((q) => q.out !== from.out && q.floor === from.floor)
      return list.map((q, i): [string, string] => [
        q.ref.part + ':' + q.ref.port,
        labelOf(o) + (list.length > 1 ? ' ' + (i + 1) : ''),
      ])
    })
  return (
    <section className="bp-details" aria-label="Selected part">
      <div className="bp-title">
        <Picture id={rates.output?.[0] ?? p.item ?? p.type} />
        <h2>{labelOf(p)}</h2>
      </div>
      {isMachine(p.type) && (
        <>
          <button className="field" onClick={() => pick(true)} aria-haspopup="dialog">
            <span className="bp-grow">{p.recipe ? recipeLabel(p.recipe) : 'Choose a recipe'}</span>
            <ChevronDown />
          </button>
          <div className="bp-line">
            <span>Clock speed</span>
            <div className="field bp-number">
              <AmountInput
                label="Clock speed"
                min={1}
                max={FASTEST}
                value={p.clock ?? 100}
                onChange={(n) => change({ ...p, clock: n === 100 ? undefined : n! })}
                suffix="%"
              />
            </div>
          </div>
          {shardsFor(p.clock) > 0 && (
            <p className="muted">
              Takes {shardsFor(p.clock)} power {shardsFor(p.clock) === 1 ? 'shard' : 'shards'}.
            </p>
          )}
          {rates.output && (
            <div className="bp-rates">
              {Object.entries(rates.inputs).map(([id, n]) => (
                <span key={id}>
                  <Picture id={id} size="tiny" /> {fmt(n)} {nameOf(id)}
                </span>
              ))}
              <span className="makes">
                <Picture id={rates.output[0]} size="tiny" /> makes {fmt(rates.output[1])}/min
              </span>
              <b>Running at {fmt((flow.use[p.id] ?? 0) * 100, 0)}%</b>
            </div>
          )}
        </>
      )}
      {p.type === INPUT && (
        <>
          <button className="field" onClick={() => pick(true)} disabled={fixed} aria-haspopup="dialog">
            <span className="bp-grow">{p.item ? nameOf(p.item) : 'Choose an item'}</span>
            <ChevronDown />
          </button>
          <div className="bp-line">
            <span>Arrives per minute</span>
            <div className="field bp-number">
              {fixed ? (
                <b>{fmt(p.rate ?? 0)}</b>
              ) : (
                <AmountInput
                  label="Arrives per minute"
                  min={0.1}
                  max={1200}
                  value={p.rate ?? 60}
                  onChange={(n) => change({ ...p, rate: n! })}
                />
              )}
            </div>
          </div>
        </>
      )}
      {p.type === LIFT && (
        <>
          <div className="bp-line">
            <span>Leads to floor</span>
            <Select
              label="Leads to floor"
              value={p.to ?? 1}
              options={Array.from({ length: board.floors }, (_, i) => i + 1)
                .filter((n) => n !== p.floor)
                .map((n) => [n, String(n)] as const)}
              onChange={(v) => change({ ...p, to: +v })}
            />
          </div>
          <div className="bp-line">
            <span>Exit</span>
            <Select
              label="Lift exit"
              value={p.exit ?? 0}
              options={[
                [0, 'Straight on'],
                [1, 'Right'],
                [2, 'Back'],
                [3, 'Left'],
              ]}
              onChange={(v) => change({ ...p, exit: +v })}
            />
          </div>
        </>
      )}
      <details className="bp-ports">
        <summary>
          Connections <ChevronDown />
        </summary>
        {ports.map((port, i) => {
          const line = beltAt(board, port.ref)
          const other = line && (port.out ? line.to : line.from)
          const name = `${port.out ? 'Output' : 'Input'} ${ports.filter((q) => q.out === port.out).indexOf(port) + 1}`
          return (
            <div className="bp-line" key={i}>
              <span>{name}</span>
              <Select
                label={name + ' connects to'}
                value={other ? other.part + ':' + other.port : ''}
                options={[['', 'Nothing'], ...targets(port)]}
                onChange={(v) => {
                  if (!v) {
                    if (line) disconnect(line.id)
                    return
                  }
                  const [part, n] = v.split(':')
                  const ref = { part, port: +n }
                  if (port.out) connect(port.ref, ref)
                  else connect(ref, port.ref)
                }}
              />
            </div>
          )
        })}
      </details>
      <div className="bp-buttons">
        {!isEdge(p.type) && (
          <Button onClick={turn}>
            <RotateCw /> Turn
          </Button>
        )}
        {!fixed && (
          <>
            <Button onClick={copy}>
              <Copy /> Copy
            </Button>
            <Button onClick={remove}>
              <Trash2 /> Remove
            </Button>
          </>
        )}
      </div>
      {picking && isMachine(p.type) && (
        <RecipePicker
          machine={p.type}
          allowed={recipes}
          done={done}
          onClose={() => pick(false)}
          onPick={(recipe) => {
            change({ ...p, recipe })
            pick(false)
          }}
        />
      )}
      {picking && p.type === INPUT && (
        <ItemChoice
          onClose={() => pick(false)}
          onPick={(item) => {
            change({ ...p, item, rate: p.rate ?? 60 })
            pick(false)
          }}
        />
      )}
    </section>
  )
}
export function BeltDetails({
  board,
  belt,
  flow,
  setTier,
  remove,
}: {
  board: Board
  belt: Belt
  flow: Flow
  setTier: (n: number, all: boolean) => void
  remove: () => void
}) {
  const mix = Object.keys(flow.mix[belt.id] ?? {})
  const name = (r: PortRef) => {
    const p = findPart(board, r.part)
    return p ? labelOf(p) : ''
  }
  const over = crossings(belt)
  return (
    <section className="bp-details" aria-label="Selected belt">
      <div className="bp-title">
        {mix[0] && <Picture id={mix[0]} />}
        <h2>{mix.length ? mix.map(nameOf).join(' + ') : 'Empty belt'}</h2>
      </div>
      <p>
        {name(belt.from)} → {name(belt.to)}
      </p>
      <div className="bp-line">
        <span>Moving now</span>
        <b>
          {fmt(flow.rate[belt.id] ?? 0)} of {fmt(belts[belt.tier - 1])}/min
        </b>
      </div>
      <div className="bp-line">
        <span>Belt</span>
        <Select
          label="Belt speed"
          value={belt.tier}
          options={belts.map((n, i) => [i + 1, `Mk.${i + 1} · ${n}/min`] as const)}
          onChange={(v) => setTier(+v, false)}
        />
      </div>
      {belt.path && (
        <p className="fine">
          {fmt(beltLength(belt.path), 0)} m{over ? ` · crosses over on ${over * 2} lifts` : ''}
        </p>
      )}
      <div className="bp-buttons">
        <Button onClick={() => setTier(belt.tier, true)}>Use for all belts</Button>
        <Button onClick={remove}>
          <Trash2 /> Remove
        </Button>
      </div>
    </section>
  )
}
