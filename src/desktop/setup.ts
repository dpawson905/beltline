import { useSyncExternalStore } from 'react'
import { isDesktop } from '../core/desktop'
import { refreshArt } from '../core/art'
import { refreshMap } from '../world/realistic'
import { call } from './rust'

// What an installed app fetches after the first start: pictures from your own game
// and the detailed map. Jobs go on while you use other pages.
export type Status = {
  version: string
  canRead: boolean
  game: string | null
  pictures: boolean
  map: boolean
  sharp: boolean
  waiting: [number, number]
}
export type Job = {
  kind: 'pictures' | 'map' | 'sharp'
  text: string
  // From 0 to 1, or unknown.
  part?: number
  canStop?: boolean
}
type State = { status?: Status; job?: Job; error?: string }
let state: State = {}
const listeners = new Set<() => void>()
function put(next: State) {
  state = { ...state, ...next }
  listeners.forEach((f) => f())
}
const subscribe = (f: () => void) => {
  listeners.add(f)
  return () => {
    listeners.delete(f)
  }
}
export const useSetup = () => useSyncExternalStore(subscribe, () => state)
export async function checkSetup() {
  if (!isDesktop) return
  await call<Status>('setup_status')
    .then((status) => put({ status }))
    .catch(() => {
      /* Setup stays hidden. Everything else works without it. */
    })
}
void checkSetup()

async function channel<T>(onmessage: (value: T) => void) {
  const { Channel } = await import('@tauri-apps/api/core')
  const tell = new Channel<T>()
  tell.onmessage = onmessage
  return tell
}
async function run(job: Job, work: () => Promise<void>) {
  if (state.job) return
  put({ job, error: undefined })
  let error: string | undefined
  try {
    await work()
  } catch (e) {
    error = (e as Error).message
    if (error === 'Stopped.') error = undefined
  }
  await checkSetup()
  put({ job: undefined, error })
}
export const readPictures = (folder?: string) =>
  run({ kind: 'pictures', text: 'Reading your game’s pictures…' }, async () => {
    const tell = await channel<number>((n) =>
      put({
        job: { kind: 'pictures', text: 'Reading your game’s pictures…', part: Math.min(0.95, n / 4) },
      }),
    )
    await call('read_pictures', { folder: folder || null, tell })
    await refreshArt()
  })

const gb = (n: number) => (n / 1e9).toFixed(1)
export const stopMap = () => void call('stop_map')
export const getMap = (sharp: boolean) => {
  const kind = sharp ? 'sharp' : 'map'
  return run({ kind, text: 'Connecting…', canStop: true }, async () => {
    const tell = await channel<{ drawing: boolean; done: number; total: number }>(
      ({ drawing, done, total }) =>
        put({
          job: {
            kind,
            text: drawing
              ? 'Preparing the map for zooming…'
              : `Downloading ${gb(done)} of ${gb(total)} GB`,
            part: done / total,
            canStop: true,
          },
        }),
    )
    await call('get_map', { sharp, tell })
    refreshMap()
  })
}
