import { useSyncExternalStore } from 'react'
import { isDesktop } from '../core/desktop'
import { call } from './rust'

// A newer version downloads by itself. Installing waits until you say so.
type State = { ready?: string; busy?: boolean; checked?: boolean; error?: string }
let state: State = {}
const listeners = new Set<() => void>()
function put(next: State) {
  state = { ...state, ...next }
  listeners.forEach((f) => f())
}
export const useUpdates = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f)
      return () => {
        listeners.delete(f)
      }
    },
    () => state,
  )
export async function findUpdate() {
  if (state.busy) return
  put({ busy: true, error: undefined })
  try {
    const found = await call<{ version: string } | null>('find_update')
    put({ busy: false, checked: true, ready: found?.version })
  } catch (e) {
    put({ busy: false, error: (e as Error).message })
  }
}
export async function installUpdate() {
  put({ busy: true, error: undefined })
  try {
    await call('install_update')
  } catch (e) {
    put({ busy: false, error: (e as Error).message })
  }
}
if (isDesktop) {
  // Let your world open first.
  setTimeout(() => void findUpdate(), 4000)
  setInterval(() => void findUpdate(), 6 * 3600_000)
}
