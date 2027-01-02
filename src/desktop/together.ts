import { useSyncExternalStore } from 'react'
import { isDesktop } from '../core/desktop'
import { readShared } from '../world/shared'
import { call, unpack } from './rust'

// Seeing one world with two Beltlines. The work happens in src-tauri/src/together.rs.
export type Person = { id: string; name: string }
export type Way = 'direct' | 'relay' | null
export type Together = {
  name: string
  friends: (Person & { online: boolean; way: Way })[]
  hosts: Person[]
  hosting: {
    world: string
    ready: boolean
    code: string | null
    until: number | null
    asking: Person[]
  } | null
  visiting: {
    host: Person
    stage: 'calling' | 'waiting' | 'open' | 'lost' | 'ended'
    problem: string | null
    way: Way
    stamp: number
  } | null
}
let state: Together | undefined
const listeners = new Set<() => void>()
async function watch() {
  const { Channel } = await import('@tauri-apps/api/core')
  const tell = new Channel<Together>()
  tell.onmessage = (next) => {
    state = next
    listeners.forEach((f) => f())
  }
  await call('together_watch', { tell })
}
if (isDesktop) void watch().catch(() => {})
export const useTogether = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f)
      return () => void listeners.delete(f)
    },
    () => state,
  )
export const isVisiting = () => !!state?.visiting
export const ask = (what: string, body?: Record<string, unknown>) =>
  call<boolean | null>('together_' + what, body)
export const sharedWorld = async (from: string) =>
  readShared(unpack(await call<ArrayBuffer>('together_world')), from)
