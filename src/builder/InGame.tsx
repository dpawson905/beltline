import { useRef, useState } from 'react'
import { Check, Hammer, Undo2 } from 'lucide-react'
import { Button } from '../components/UI'
import { buildInGame, survey, takeAway, type Outcome, type Progress } from '../desktop/game'
import type { Work } from './live'
import { sizeOf, type Board } from './workshop'

// Stays while the app is open, so closing the window does not lose the way back.
let last: Outcome | undefined

export function InGame({ board, ready }: { board: Board; ready: boolean }) {
  const [busy, work] = useState<Progress | 'look'>(),
    [found, find] = useState<{ work: Work; slope: number }>(),
    [outcome, keep] = useState(last),
    [problem, fail] = useState(''),
    [floor, leave] = useState(false)
  const stop = useRef<AbortController>(undefined)
  const finish = (o?: Outcome) => keep((last = o))
  async function run(job: () => Promise<void>) {
    fail('')
    leave(false)
    try {
      await job()
    } catch (e) {
      fail((e as Error).message)
    }
    work(undefined)
  }
  const look = () =>
    run(async () => {
      work('look')
      find(undefined)
      find(await survey(board))
    })
  const build = () =>
    run(async () => {
      const halt = (stop.current = new AbortController())
      const result = await buildInGame(found!.work, work, halt.signal)
      stop.current = undefined
      find(undefined)
      finish(result)
    })
  const undo = () =>
    run(async () => {
      const left = await takeAway(outcome!.made, work)
      finish(left.length ? { ...outcome!, made: left } : undefined)
      leave(true)
      if (left.length) fail(`${left.length} pieces are still there. Remove them in the game.`)
    })
  const moving = typeof busy === 'object' ? busy : undefined
  return (
    <section className="bp-send bp-live">
      <h3>Build in game</h3>
      {moving ? (
        <div role="status">
          <progress max={moving.of} value={moving.done} />
          <p>
            {moving.label} · {moving.done} of {moving.of}
          </p>
          {stop.current && <Button onClick={() => stop.current?.abort()}>Stop</Button>}
        </div>
      ) : outcome ? (
        <>
          {outcome.stopped ? (
            <p className="problem">It stopped early. {outcome.stopped}</p>
          ) : (
            <p className="bp-sent" role="status">
              <Check /> Built in front of you
              {outcome.missed ? `, except ${outcome.missed} belts, wires or settings.` : '.'}
            </p>
          )}
          {!outcome.stopped && !!outcome.byHand.length && (
            <>
              <p>Finish by hand:</p>
              <ul>
                {outcome.byHand.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </>
          )}
          <div className="bp-buttons">
            {!!outcome.made.length && (
              <Button onClick={() => void undo()}>
                <Undo2 /> Remove machines and belts
              </Button>
            )}
            <Button onClick={() => finish(undefined)}>Keep it</Button>
          </div>
        </>
      ) : found ? (
        <>
          <p>
            {found.work.steps.length} steps, right in front of you.
            {found.slope > 4 &&
              ` The ground drops ${Math.round(found.slope)} m, so one side will float.`}
          </p>
          {!!found.work.byHand.length && (
            <ul>
              {found.work.byHand.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          )}
          <div className="bp-buttons">
            <Button className="primary" onClick={() => void build()}>
              <Hammer /> Build it now
            </Button>
            <Button onClick={() => find(undefined)}>Cancel</Button>
          </div>
        </>
      ) : (
        <>
          <p>
            Face an open area of {sizeOf(board)} × {sizeOf(board)} m. Use a new Creative world, because
            this is experimental.
          </p>
          <Button className="full" disabled={!ready || !!busy} onClick={() => void look()}>
            <Hammer /> {busy ? 'Looking at the ground…' : 'Check the spot'}
          </Button>
        </>
      )}
      {floor && (
        <p role="status">The floor is still there. Take it down with the dismantle tool in the game.</p>
      )}
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
    </section>
  )
}
