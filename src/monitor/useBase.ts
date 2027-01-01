import { useEffect, useRef, useState } from 'react'
import { listSaves, type SaveFile } from '../inventory/saves'
import { readWorld } from '../world/read'
import type { World } from '../world/data'
import type { Snapshot } from './frm'
import { matchShare } from './liveWorld'

export type Base = { state: 'none' | 'reading' | 'found' | 'missing'; world?: World; time?: number }
// Autosaves and numbered copies of one world count as the same.
export const stem = (name: string) => name.replace(/([-_ ]?(autosave|step)[-_ ]?\d+)?\.sav$/i, '')

// Finds the newest save of the running world, for its belts and pipes.
export function useBase(connected: boolean, snapshot: Snapshot) {
  const [base, set] = useState<Base>({ state: 'none' })
  const [round, again] = useState(0)
  const latest = useRef(snapshot)
  latest.current = snapshot
  useEffect(() => {
    if (!connected) {
      set({ state: 'none' })
      return
    }
    const abort = new AbortController()
    set((b) => ({ ...b, state: 'reading' }))
    void (async () => {
      const files = (await listSaves(abort.signal)).sort((a, b) => b.time - a.time)
      const worlds = new Map<string, SaveFile>()
      for (const f of files) if (!worlds.has(stem(f.name))) worlds.set(stem(f.name), f)
      for (const f of [...worlds.values()].slice(0, 3)) {
        const world = await readWorld(f, abort.signal).catch(() => undefined)
        abort.signal.throwIfAborted()
        if (world && matchShare(world, latest.current) >= 0.5) {
          set({ state: 'found', world, time: f.time })
          return
        }
      }
      set({ state: 'missing' })
    })().catch(() => {
      if (!abort.signal.aborted) set({ state: 'missing' })
    })
    return () => abort.abort()
  }, [connected, round])
  return { base, refresh: () => again((n) => n + 1) }
}
