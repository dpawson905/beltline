import { useEffect, useState } from 'react'
import type { Amounts } from '../core/catalog'
import type { Inventory } from '../core/inventory'
import { fromSave, type Supply } from '../core/supplies'
import type { LiveMilestone } from '../monitor/frm'
import { listSaves, openSave, type SaveFile } from './saves'

export type LiveSupply = {
  supply?: Supply
  playerId: string
  milestones?: LiveMilestone[]
  // Current output per minute of every recipe machine, by item.
  making?: Amounts
}
export const LIVE = 'live'

// One place to choose what the player has: the live game or a local save.
export function useSupply(live?: LiveSupply) {
  const [files, list] = useState<SaveFile[]>()
  const [chosen, pick] = useState('')
  const [read, load] = useState<{ id: string; inventory: Inventory; supply: Supply }>()
  const [error, fail] = useState('')
  const [picked, pickPlayer] = useState('')
  const [round, again] = useState(0)
  const source = chosen || (live ? LIVE : (files?.[0]?.id ?? ''))
  const usingLive = source === LIVE
  useEffect(() => {
    const abort = new AbortController()
    listSaves(abort.signal)
      .then(list)
      .catch((e: Error) => {
        if (abort.signal.aborted) return
        list([])
        fail(e.message)
      })
    return () => abort.abort()
  }, [round])
  const file = usingLive ? undefined : files?.find((f) => f.id === source)
  useEffect(() => {
    if (!file) return
    const abort = new AbortController()
    fail('')
    openSave(file, abort.signal)
      .then((v) => load({ id: file.id, inventory: v, supply: fromSave(v) }))
      .catch((e: Error) => {
        if (!abort.signal.aborted) fail(e.message)
      })
    return () => abort.abort()
  }, [file])
  const inventory = !usingLive && read?.id === source ? read : undefined
  const supply = usingLive ? live?.supply : inventory?.supply
  const players = supply?.players ?? []
  const player =
    players.find((p) => p.id === (picked || (usingLive ? live?.playerId : ''))) ?? players[0]
  return {
    source,
    usingLive,
    file,
    inventory: inventory?.inventory,
    supply,
    players,
    player,
    pickPlayer,
    // A failed listing does not matter while live readings are in use.
    error: usingLive ? '' : error,
    choose(id: string) {
      pick(id)
      pickPlayer('')
      fail('')
    },
    refresh() {
      pick('')
      pickPlayer('')
      fail('')
      list(undefined)
      again((n) => n + 1)
    },
    waiting:
      supply || (!usingLive && error)
        ? ''
        : usingLive
          ? live
            ? 'Waiting for the game to report your items…'
            : 'Live monitor is no longer connected. Choose a save instead.'
          : !files || source
            ? 'Reading save…'
            : 'No saves found.',
    options: [
      ...(live ? [[LIVE, 'Live game'] as const] : []),
      ...(files ?? []).map((f) => [f.id, `${f.name} · ${new Date(f.time).toLocaleString()}`] as const),
      ...(source ? [] : [['', files ? 'No saves found' : 'Finding saves…'] as const]),
    ],
  }
}
