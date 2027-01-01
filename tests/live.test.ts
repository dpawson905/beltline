import { describe, expect, it } from 'vitest'
import { findCauses } from '../src/world/causes'
import { begin, HOLD, raise, record, trendOf } from '../src/monitor/alerts'
import { demoSnapshot, demoWorld, parseExtras, type Snapshot } from '../src/monitor/frm'
import { liveWorld, matchShare } from '../src/monitor/liveWorld'

const at = (time: number, stopped = true): Snapshot => {
  const s = demoSnapshot(0)
  return {
    ...s,
    time,
    sample: false,
    machines: s.machines.map((m) =>
      stopped ? m : { ...m, status: 'Running', producing: true, efficiency: 100 },
    ),
  }
}
const step = (w: ReturnType<typeof begin>, s: Snapshot) => {
  const next = liveWorld(demoWorld(), s, undefined, new Map())
  return raise(record(w, s), s, findCauses(next.known!, true))
}
describe('live world', () => {
  it('recognizes its own save and no other', () => {
    expect(matchShare(demoWorld(), at(0))).toBe(1)
    expect(matchShare({ ...demoWorld(), places: [] }, at(0))).toBe(0)
  })
  it('updates known machines, drops missing ones and adds new ones', () => {
    const s = at(0)
    const extra = { ...s.machines[0], id: 'new' }
    const r = liveWorld(
      demoWorld(),
      { ...s, machines: [...s.machines.slice(1), extra] },
      undefined,
      new Map(),
    )
    const ids = r.world.places.map((p) => p.id)
    expect(ids).not.toContain('demo-0')
    expect(ids).toContain('new')
    expect(r.added).toBe(1)
    expect(r.known!.places.some((p) => p.id === 'new')).toBe(false)
    expect(r.world.places.find((p) => p.id === 'demo-7')?.paused).toBe(true)
  })
  it('works without a save', () => {
    const r = liveWorld(undefined, at(0), undefined, new Map())
    expect(r.known).toBeUndefined()
    expect(r.world.places).toHaveLength(10)
  })
})
describe('alerts', () => {
  it('waits before it speaks up, then explains, then settles', () => {
    let { watch, fresh } = step(begin(0), at(0, false))
    expect(fresh).toEqual([])
    ;({ watch, fresh } = step(watch, at(5000)))
    expect(fresh).toEqual([])
    ;({ watch, fresh } = step(watch, at(5000 + HOLD)))
    expect(fresh.length).toBeGreaterThan(0)
    expect(fresh.every((a) => !a.early)).toBe(true)
    const count = fresh.length
    ;({ watch, fresh } = step(watch, at(10000 + HOLD)))
    expect(fresh).toEqual([])
    ;({ watch } = step(watch, at(15000 + HOLD, false)))
    expect(watch.alerts.filter((a) => a.until)).toEqual([])
    ;({ watch } = step(watch, at(15000 + 3 * HOLD, false)))
    expect(watch.alerts.filter((a) => a.until)).toHaveLength(count)
  })
  it('does not announce what was wrong before it connected', () => {
    const first = step(begin(0), at(0))
    const { fresh } = step(first.watch, at(HOLD))
    expect(fresh.length).toBeGreaterThan(0)
    expect(fresh.every((a) => a.early)).toBe(true)
  })
  it('warns when a container drains', () => {
    let w = begin(0)
    for (let i = 0; i < 6; i++) {
      const crate = {
        ID: 'box',
        ClassName: 'Build_StorageContainerMk1_C',
        Inventory: [{ ClassName: 'Desc_IronRod_C', Amount: 300 - i * 20, MaxAmount: 200 }],
      }
      const time = i * 15000 + 1
      w = record(w, at(time, false), { ...parseExtras(null, null, [crate]), time })
    }
    expect(trendOf(w, 'box', 'Desc_IronRod_C')?.rate).toBeCloseTo(-80, 0)
    const { fresh } = raise(w, at(75001, false))
    expect(fresh[0].title).toBe('Iron Rod runs out soon')
  })
})
