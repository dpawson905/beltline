import { useMemo } from 'react'
import { ChevronRight, TriangleAlert, X } from 'lucide-react'
import { IconButton } from '../components/UI'
import { Picture } from '../components/Picture'
import { storyOf } from '../world/causes'
import type { World } from '../world/data'
import { useExploredOnly } from '../world/explored'
import { FactoryMap } from '../world/FactoryMap'
import { useTerrain } from '../world/atlas'
import { bounds } from '../world/spatial'
import type { Alert } from './alerts'

const NONE = new Map()
export const ago = (ms: number) => {
  const m = Math.floor(ms / 60000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}
export function LiveMap({
  world,
  frameKey,
  demo,
  alert,
  clear,
  onPick,
}: {
  world: World
  // Changes only when another world is shown, so the view stays put while values change.
  frameKey: string
  demo?: boolean
  alert?: Alert
  clear: () => void
  onPick: (id: string) => void
}) {
  const terrain = useTerrain(world.fog)
  const only = useExploredOnly()
  const background =
    world.source !== 'save' || !terrain.atlas ? 'plain' : terrain.detail ? 'real' : 'game'
  // Only a change of world should move the view.
  const whole = useMemo(
    () => (world.places.length ? bounds(world) : { x: 0, y: 0, z: 0, width: 80, depth: 60, height: 10 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [frameKey],
  )
  const story = alert?.cause && storyOf(alert.cause, alert.machines[0])
  const target = world.places.find((p) => p.id === (alert?.at ?? alert?.machines[0]))
  const x = target?.at[0],
    y = target?.at[1]
  const marker = useMemo(() => (x === undefined || y === undefined ? undefined : { x, y }), [x, y])
  const frame = useMemo(
    () => (marker ? { ...marker, z: 0, width: 96, depth: 81, height: 32 } : whole),
    [marker, whole],
  )
  const traced = useMemo(
    () =>
      alert && target
        ? new Set([
            target.id,
            ...alert.machines,
            ...(story?.trail ?? []),
            ...(story?.steps.map((s) => s.id) ?? []),
          ])
        : null,
    [alert, story, target],
  )
  return (
    <>
      <FactoryMap
        world={world}
        frame={frame}
        marker={marker}
        vents={NONE}
        findings={NONE}
        detail="efficiency"
        selected={target?.id ?? null}
        traced={traced}
        onPick={(id) => id && onPick(id)}
        grid={background === 'plain'}
        background={background}
        terrain={terrain}
        restricted={only && !!world.fog}
        nodes={[]}
        tool="inspect"
        measure={[]}
        onPosition={() => {}}
      />
      {demo && !alert && (
        <div className="live-note demo-note surface" role="status">
          <b>Demo, not your factory.</b> Start the game and press Connect.
        </div>
      )}
      {alert && (
        <div className="live-note surface" role="status">
          <div className="row between">
            <b>{alert.title}</b>
            <IconButton label="Close alert" onClick={clear}>
              <X />
            </IconButton>
          </div>
          <p>
            {alert.text} {alert.fix}
          </p>
        </div>
      )}
    </>
  )
}
export function AlertList({
  alerts,
  now,
  open,
}: {
  alerts: Alert[]
  now: number
  open: (a: Alert) => void
}) {
  const current = alerts.filter((a) => !a.until),
    past = alerts.filter((a) => a.until)
  const row = (a: Alert) => (
    <button className="whatif-row" key={a.key + a.from} onClick={() => open(a)}>
      {a.item ? <Picture id={a.item} /> : <TriangleAlert />}
      <span>
        <b>{a.title}</b>
        <small>
          {a.machines.length > 1 && `${a.machines.length} machines · `}
          {a.until
            ? `Solved, lasted ${ago(a.until - a.from)}`
            : a.early
              ? 'Since before you connected'
              : ago(now - a.from)}
        </small>
      </span>
      <ChevronRight />
    </button>
  )
  return (
    <>
      {current.length ? current.map(row) : <p>Nothing needs you right now.</p>}
      {past.length > 0 && (
        <details>
          <summary>Solved ({past.length})</summary>
          {past.slice(0, 20).map(row)}
        </details>
      )}
    </>
  )
}
