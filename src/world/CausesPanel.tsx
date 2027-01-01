import { useState } from 'react'
import { ChevronRight, Route } from 'lucide-react'
import { Button, Toggle } from '../components/UI'
import { Picture } from '../components/Picture'
import { causeFinding, lostParts, type Cause } from './causes'
import { nameOfPlace, type Finding, type World } from './data'
import { fmt, nameOf } from '../core/catalog'

const waits = (c: Cause) =>
  c.affected.length === 1
    ? c.affected[0] === c.id
      ? 'Affects only itself'
      : 'Holds up 1 machine'
    : `Holds up ${c.affected.length} machines`

// What to fix first. Each entry stands for every machine that waits for it.
export function CauseList({
  world,
  causes,
  review,
}: {
  world: World
  causes: Cause[]
  review: (rows: Finding[]) => void
}) {
  const [all, showAll] = useState(false),
    [calm, showCalm] = useState(false)
  const real = causes.filter((c) => !c.calm),
    spare = causes.filter((c) => c.calm)
  if (!causes.length) return null
  const places = new Map(world.places.map((p) => [p.id, p]))
  return (
    <section className="cause-list" aria-labelledby="causes-title">
      <h3 id="causes-title">What started it</h3>
      <p>
        {real.length
          ? 'Waiting machines, followed back along belts and pipes to the first thing that went wrong.'
          : 'No machine here is waiting because something went wrong.'}
      </p>
      {(all ? real : real.slice(0, 6)).map((c) => {
        const p = places.get(c.id)!
        const lost = Object.entries(lostParts(c, world))
          .sort((a, b) => b[1] - a[1])
          .slice(0, 2)
        return (
          <article className="cause" key={c.key}>
            <Picture id={c.item ?? p.type} size="machine" />
            <div>
              <h4>{c.title}</h4>
              <p>{c.text}</p>
              <p className="cause-fix">{c.fix}</p>
              <small>
                {waits(c)}
                {lost.length > 0 &&
                  ' · Costs about ' + lost.map(([id, n]) => `${fmt(n, 1)} ${nameOf(id)}/min`).join(', ')}
                {' · '}
                {c.sure ? 'Seen in the save' : 'Likely'}
              </small>
            </div>
            <Button aria-label={'Show the chain: ' + c.title} onClick={() => review([causeFinding(c)])}>
              <Route />
              Show the chain
            </Button>
          </article>
        )
      })}
      {real.length > 6 && !all && (
        <Button onClick={() => showAll(true)}>Show {real.length - 6} more</Button>
      )}
      {spare.length > 0 && (
        <>
          <Toggle value={calm} onChange={showCalm}>
            Waiting because there is enough ({spare.length})
          </Toggle>
          {calm &&
            spare.map((c) => (
              <button
                className="cause-calm"
                key={c.key}
                title={nameOfPlace(places.get(c.id)!)}
                onClick={() => review([causeFinding(c)])}
              >
                <Picture id={c.item ?? places.get(c.id)!.type} size="machine" />
                <span>
                  <b>{c.title}</b>
                  <small>
                    {c.affected.length === 1 ? '1 machine waits' : c.affected.length + ' machines wait'}
                  </small>
                </span>
                <ChevronRight />
              </button>
            ))}
        </>
      )}
    </section>
  )
}
