import { nameOf } from '../core/catalog'
import type { Cause } from '../world/causes'
import type { Extras, LiveMachine, MachineState, Snapshot } from './frm'

// Turns readings into alerts. A machine must stay stopped for a while first,
// because most of them pause for a moment between cycles.
export const HOLD = 30000,
  SOON = 10
const RECENT = 12,
  KEEP = 50
export type Alert = {
  key: string
  title: string
  text: string
  fix: string
  item?: string
  // Where to look first.
  at?: string
  machines: string[]
  from: number
  until?: number
  // Already going on when Beltline connected.
  early: boolean
  cause?: Cause
}
type Level = { time: number; have: number }
export type Watch = {
  start: number
  // The reading it has taken in last.
  time?: number
  // When each machine was last seen to stop.
  stopped: Map<string, number>
  // The last few readings of each machine, one for running.
  recent: Map<string, number[]>
  levels: Map<string, Level[]>
  extrasAt: number
  // When each ongoing problem was last seen.
  seen: Map<string, number>
  alerts: Alert[]
}
export const begin = (time: number): Watch => ({
  start: time,
  stopped: new Map(),
  recent: new Map(),
  levels: new Map(),
  extrasAt: 0,
  seen: new Map(),
  alerts: [],
})

export function steadyOf(w: Watch) {
  const result = new Map<string, number>()
  for (const [id, runs] of w.recent)
    if (runs.length >= RECENT / 2) result.set(id, (100 * runs.reduce((a, b) => a + b, 0)) / runs.length)
  return result
}
// Takes in one reading. Causes need the result, so alerts come in a second step.
export function record(w: Watch, snapshot: Snapshot, extras?: Extras): Watch {
  const { time } = snapshot
  const stopped = new Map<string, number>(),
    recent = new Map<string, number[]>()
  for (const m of [...snapshot.machines, ...(extras?.miners ?? [])]) {
    const on = m.status === 'Running' || m.status === 'Unknown'
    recent.set(m.id, [...(w.recent.get(m.id) ?? []), on ? 1 : 0].slice(-RECENT))
    if (!on)
      stopped.set(
        m.id,
        // The demo starts in the middle of its story.
        w.stopped.get(m.id) ?? (snapshot.sample && time === w.start ? time - HOLD : time),
      )
  }
  let { levels, extrasAt } = w
  if (extras?.crates && extras.time > extrasAt) {
    extrasAt = extras.time
    const next = new Map<string, Level[]>()
    for (const c of extras.crates) {
      const held = new Set([
        ...Object.keys(c.items),
        ...[...levels.keys()]
          .filter((k) => k.startsWith(c.id + '|'))
          .map((k) => k.slice(c.id.length + 1)),
      ])
      for (const item of held) {
        const k = c.id + '|' + item
        const row = [...(levels.get(k) ?? []), { time: extras.time, have: c.items[item] ?? 0 }]
        if (row.some((v) => v.have > 0)) next.set(k, row.slice(-20))
      }
    }
    levels = next
  }
  return { ...w, time, stopped, recent, levels, extrasAt }
}
// How fast a container fills or drains, measured over several readings.
export function trendOf(w: Watch, id: string, item: string) {
  const row = w.levels.get(id + '|' + item)
  if (!row || row.length < 4) return undefined
  const first = row[0],
    last = row.at(-1)!
  const minutes = (last.time - first.time) / 60000
  if (minutes < 0.7) return undefined
  const rate = (last.have - first.have) / minutes
  const falls = row.slice(1).filter((v, i) => v.have < row[i].have).length
  return { have: last.have, rate, steady: falls >= (row.length - 1) * 0.6 }
}
const SAY: Partial<Record<MachineState, [string, string]>> = {
  'No power': ['has no power', 'Check its power line.'],
  'No recipe': ['has no recipe', 'Choose its recipe in game.'],
  Starved: ['ran out of parts', 'Check what feeds it.'],
  Idle: ['stopped', 'Check its input, output and power.'],
}
type Problem = Omit<Alert, 'from' | 'early' | 'until'>
function problems(
  w: Watch,
  snapshot: Snapshot,
  causes: Cause[],
  nameAt: (id: string) => string | undefined,
  feeds: (id: string) => boolean,
): Problem[] {
  const list = new Map<string, Problem>()
  const byMachine = new Map(causes.flatMap((c) => c.affected.map((id) => [id, c] as const)))
  for (const c of snapshot.circuits)
    if (c.tripped)
      list.set('fuse', {
        key: 'fuse',
        title: 'A fuse has tripped',
        text: 'The circuit used more power than it makes, so everything on it stopped.',
        fix: 'Add power or switch something off. Then reset the fuse in game.',
        machines: [],
      })
  for (const t of snapshot.trains)
    if (t.state === 'Derailed')
      list.set('train:' + t.id, {
        key: 'train:' + t.id,
        title: `${t.name} derailed`,
        text: 'It blocks its track until you put it back.',
        fix: 'Go to the train and rerail it.',
        machines: [],
      })
  const all = new Map<string, LiveMachine>(snapshot.machines.map((m) => [m.id, m]))
  for (const [id, since] of w.stopped) {
    if (snapshot.time - since < HOLD) continue
    const m = all.get(id),
      c = byMachine.get(id)
    if (m?.status === 'Fuse tripped') {
      list.get('fuse')?.machines.push(id)
      continue
    }
    if (c) {
      if (c.calm) continue
      // Standby is a choice. It only matters once something else waits for it.
      if (c.kind === 'paused' && c.affected.length < 2) continue
      const row = list.get(c.key)
      if (row) row.machines.push(id)
      else
        list.set(c.key, {
          key: c.key,
          title: c.title,
          text: c.text,
          fix: c.fix,
          item: c.item,
          at: c.id,
          machines: [id],
          cause: c,
        })
      continue
    }
    const say = m && SAY[m.status]
    if (!m || !say) continue
    const key = m.status + ':' + m.machine + ':' + m.recipeId
    const row = list.get(key)
    if (row) row.machines.push(id)
    else
      list.set(key, {
        key,
        title: `${m.name}${m.item ? ` (${nameOf(m.item)})` : ''} ${say[0]}`,
        text: m.reason,
        fix: say[1],
        item: m.item || undefined,
        at: id,
        machines: [id],
      })
  }
  for (const k of w.levels.keys()) {
    const cut = k.indexOf('|'),
      id = k.slice(0, cut),
      item = k.slice(cut + 1)
    const t = trendOf(w, id, item)
    if (!t || !t.steady || t.rate >= 0 || t.have <= 0 || t.have / -t.rate > SOON || !feeds(id)) continue
    const left = Math.max(1, Math.round(t.have / -t.rate))
    list.set('low:' + k, {
      key: 'low:' + k,
      title: `${nameOf(item)} runs out soon`,
      text: `${nameAt(id) ?? 'A container'} lasts about ${left} more ${left === 1 ? 'minute' : 'minutes'}.`,
      fix: `Make more ${nameOf(item)}, or use less of it.`,
      item,
      at: id,
      machines: [],
    })
  }
  return [...list.values()]
}
export function raise(
  w: Watch,
  snapshot: Snapshot,
  causes: Cause[] = [],
  nameAt: (id: string) => string | undefined = () => undefined,
  feeds: (id: string) => boolean = () => true,
): { watch: Watch; fresh: Alert[] } {
  const now = snapshot.time
  const found = new Map(problems(w, snapshot, causes, nameAt, feeds).map((p) => [p.key, p]))
  const seen = new Map(w.seen)
  for (const key of found.keys()) seen.set(key, now)
  const alerts = w.alerts.map((a): Alert => {
    if (a.until) return a
    const p = found.get(a.key)
    if (p) {
      found.delete(a.key)
      return { ...a, ...p }
    }
    // Wait before calling it solved, so a shaky line does not ring again and again.
    if (now - (seen.get(a.key) ?? 0) < HOLD) return a
    seen.delete(a.key)
    return { ...a, until: now }
  })
  const fresh = [...found.values()].map((p): Alert => {
    const since = Math.min(...p.machines.map((id) => w.stopped.get(id) ?? now), now)
    return { ...p, from: since, early: since <= w.start }
  })
  const rows = [...fresh, ...alerts].sort(
    (a, b) => Number(!!a.until) - Number(!!b.until) || (b.until ?? b.from) - (a.until ?? a.from),
  )
  return { watch: { ...w, seen, alerts: rows.slice(0, KEEP) }, fresh }
}
