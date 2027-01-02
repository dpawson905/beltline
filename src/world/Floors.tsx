import { useEffect } from 'react'
import { Columns2, X } from 'lucide-react'
import { Button, IconButton } from '../components/UI'
import { nameOf } from '../core/catalog'
import { nameOfPlace, productOf, type Place } from './data'
import { FactoryMap } from './FactoryMap'
import { stateOf, type FloorState, type Stack } from './floors'
import type { Terrain } from './atlas'

const NONE = new Map()
const nothing = () => {}
const words: [FloorState, string][] = [
  ['held', 'held up'],
  ['slow', 'slow'],
  ['works', 'working'],
  ['unknown', 'unknown'],
]
const count = (machines: Place[], state: FloorState) =>
  machines.filter((p) => stateOf(p) === state).length

/** Picks one floor of the building in view, or lays them all out. */
export function FloorBar({
  stack,
  floor,
  choose,
  spread,
}: {
  stack: Stack
  floor: number | null
  choose: (floor: number | null) => void
  spread: () => void
}) {
  return (
    <div className="floor-bar surface" role="group" aria-label="Floors of this building">
      <Button className="primary" onClick={spread}>
        <Columns2 /> Side by side
      </Button>
      {stack.floors
        .map(({ machines }, i) => {
          const bad = count(machines, 'held')
          return (
            <button
              key={i}
              type="button"
              aria-pressed={floor === i}
              onClick={() => choose(floor === i ? null : i)}
            >
              Floor {i + 1}
              {bad > 0 && <i title={`${bad} held up`}>{bad}</i>}
            </button>
          )
        })
        .toReversed()}
      <button type="button" aria-pressed={floor === null} onClick={() => choose(null)}>
        All floors
      </button>
    </div>
  )
}

/** Every floor of one building next to each other, drawn to the same scale. */
export function FloorPlans({
  stack,
  terrain,
  selected,
  onPick,
  onClose,
}: {
  stack: Stack
  terrain: Terrain
  selected: string | null
  onPick: (id: string) => void
  onClose: () => void
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  const frame = { x: stack.x, y: stack.y, z: 0, width: stack.width, depth: stack.depth, height: 8 }
  return (
    <section className="floor-plans" aria-label="Floors side by side">
      <header className="surface row between">
        <b>{stack.floors.length} floors, side by side</b>
        <span className="floor-key">
          <i data-state="works" /> Working
          <i data-state="slow" /> Slow, below 95%
          <i data-state="held" /> Held up, below 70%
        </span>
        <IconButton label="Back to the map" onClick={onClose}>
          <X />
        </IconButton>
      </header>
      <div className="floor-cards" data-tall={stack.depth > 1.25 * stack.width || undefined}>
        {stack.floors.map(({ machines, world }, i) => {
          const waiting = machines.filter((p) => ['held', 'slow'].includes(stateOf(p)))
          return (
            <article className="surface" key={i}>
              <h3>
                Floor {i + 1}
                {words.map(([state, word]) => {
                  const n = count(machines, state)
                  return (
                    n > 0 && (
                      <small key={state}>
                        <i data-state={state} /> {n} {word}
                      </small>
                    )
                  )
                })}
              </h3>
              <div className="floor-plan">
                <FactoryMap
                  world={world}
                  frame={frame}
                  vents={NONE}
                  findings={NONE}
                  detail="efficiency"
                  selected={selected}
                  traced={null}
                  onPick={(id) => id && onPick(id)}
                  grid={false}
                  background="plain"
                  terrain={terrain}
                  restricted={false}
                  nodes={[]}
                  tool="inspect"
                  measure={[]}
                  onPosition={nothing}
                  bare
                />
              </div>
              {waiting.length > 0 && (
                <ul>
                  {waiting.map((p) => {
                    const product = productOf(p)
                    return (
                      <li key={p.id}>
                        <button
                          type="button"
                          aria-pressed={selected === p.id}
                          onClick={() => onPick(p.id)}
                        >
                          <i data-state={stateOf(p)} />
                          {product ? nameOf(product) : nameOfPlace(p)}
                          <small>
                            {p.paused
                              ? 'standby'
                              : p.efficiency === undefined
                                ? 'stopped'
                                : Math.round(p.efficiency) + '%'}
                          </small>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}
