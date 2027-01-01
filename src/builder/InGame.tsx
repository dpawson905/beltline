import { useRef, useState } from 'react'
import { Check, Hammer, Undo2 } from 'lucide-react'
import { byHandSpeed } from './live'
import { plantText } from './plants'
import { Button, Toggle } from '../components/UI'
import { buildInGame, takeAway, type Found, type Outcome, type Progress } from '../desktop/game'

// Stays while the app is open, so closing the window does not lose the way back.
let last: Outcome | undefined

type Props = {
  look: (tell: (p: Progress) => void) => Promise<Found>
  intro: string
  ready: boolean
}
export function InGame({ look, intro, ready }: Props) {
  const [busy, work] = useState<Progress | 'look'>(),
    [found, find] = useState<Found>(),
    [outcome, keep] = useState(last),
    [problem, fail] = useState(''),
    [floor, leave] = useState(false),
    [fast, speed] = useState(false),
    [clear, clearing] = useState(true)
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
  const check = () =>
    run(async () => {
      work('look')
      find(undefined)
      speed(false)
      clearing(true)
      find(await look(work))
    })
  const build = () =>
    run(async () => {
      const halt = (stop.current = new AbortController())
      const result = await buildInGame(found!.work, work, halt.signal, fast, clear && !!found!.plants)
      stop.current = undefined
      find(undefined)
      finish(result)
    })
  const undo = () =>
    run(async () => {
      const left = await takeAway(outcome!.made, work)
      finish(left.length ? { ...outcome!, made: left } : undefined)
      leave(!outcome!.own)
      if (left.length) fail(`${left.length} pieces are still there. Remove them in the game.`)
    })
  const speeds = found?.work.speeds ?? [],
    needs = speeds.reduce((n, s) => n + s.needs, 0)
  const todo = [...(found?.work.byHand ?? []), ...(fast ? [] : speeds.map(byHandSpeed))]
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
              <Check /> Built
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
                <Undo2 /> {outcome.own ? 'Remove it again' : 'Remove machines and belts'}
              </Button>
            )}
            <Button onClick={() => finish(undefined)}>{outcome.made.length ? 'Keep it' : 'Done'}</Button>
          </div>
        </>
      ) : found ? (
        <>
          <p>
            {found.work.steps.length} steps.
            {found.slope > 4 &&
              ` The ground drops ${Math.round(found.slope)} m, so part of it will float.`}
            {found.note && ' ' + found.note}
            {!found.own && ' You can only take the floor down in the game itself.'}
          </p>
          {found.plants && (
            <div className="bp-speeds">
              <p>{plantText(found.plants)} in the way. They don't grow back.</p>
              <Toggle value={clear} onChange={clearing}>
                Clear them and keep the leaves and wood
              </Toggle>
            </div>
          )}
          {found.shards?.unlocked && (
            <div className="bp-speeds">
              <p>
                {speeds.length === 1 ? '1 machine runs' : `${speeds.length} machines run`} at another
                speed than 100%.
                {!!needs &&
                  ` That takes ${needs} power ${needs === 1 ? 'shard' : 'shards'}. You have ${found.shards.have}.`}
                {fast && needs > found.shards.have && ' The rest stay at 100% for now.'}
              </p>
              <Toggle value={fast} onChange={speed}>
                {needs ? 'Use my shards' : 'Set these speeds'}
              </Toggle>
            </div>
          )}
          {!!todo.length && (
            <ul>
              {todo.map((t, i) => (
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
          <p>{intro}</p>
          <Button className="full" disabled={!ready || !!busy} onClick={() => void check()}>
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
