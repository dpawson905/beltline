import { useEffect, useRef, useState } from 'react'
import { listSaves, type SaveFile } from '../inventory/saves'
import { readWorld } from '../world/read'
import type { World } from '../world/data'

const EVERY = 60000
// Keeps the newest save open, and picks up the next one the game writes.
export function useNewest(active: boolean) {
  const [files, list] = useState<SaveFile[]>()
  const [chosen, choose] = useState('')
  const [read, set] = useState<{ world: World; name: string; time: number }>()
  const [loading, busy] = useState(true)
  const [error, fail] = useState('')
  const [round, again] = useState(0)
  const at = useRef('')
  useEffect(() => {
    if (!active) return
    const abort = new AbortController()
    const load = async () => {
      if (document.hidden && at.current) return
      let rows: SaveFile[] = []
      try {
        rows = (await listSaves(abort.signal)).sort((a, b) => b.time - a.time)
      } catch {
        abort.signal.throwIfAborted()
      }
      list(rows)
      const file = rows.find((f) => f.name === chosen) ?? rows[0]
      const key = file && file.name + file.time
      if (file && key !== at.current) {
        busy(true)
        try {
          const world = await readWorld(file, abort.signal)
          abort.signal.throwIfAborted()
          at.current = key
          fail('')
          set({ world, name: file.name, time: file.time })
        } catch {
          abort.signal.throwIfAborted()
          fail(`${file.name} could not be read. The game may still be writing it.`)
        }
      }
      busy(false)
    }
    const run = () => void load().catch(() => {})
    run()
    const timer = setInterval(run, EVERY)
    return () => {
      abort.abort()
      clearInterval(timer)
    }
  }, [active, chosen, round])
  return { files, read, loading, error, chosen, choose, refresh: () => again((n) => n + 1) }
}
