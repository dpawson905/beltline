import { belts, byRecipe, fmt, items, machines, nameOf, unit } from '../core/catalog.ts'
import { findCauses, type Cause } from './causes.ts'
import { lengthOf, nameOfPlace, productOf, type Path, type Place, type World, type XYZ } from './data.ts'
import { stateOf } from './network.ts'
import { readFlows, type Flows, type Forecast } from './flows.ts'

// Looks over a whole world for things worth changing. It only advises.
export type Topic = 'problem' | 'spare' | 'belts' | 'power'
export type Advice = {
  key: string
  topic: Topic
  title: string
  text: string
  fix: string
  item?: string
  // Where to look, and what to light up on the map.
  at: XYZ
  reach: number
  trail: string[]
  // A way to solve it with what already stands nearby.
  offers?: Offer[]
  // The part made closest to it, to tell one spot from another.
  by?: string
  weight: number
}
export type Line = { item: string; rate: number; idle: number; makers: Place[]; at: XYZ }
export type Offer = {
  kind: 'direct' | 'make'
  line: Line
  // Parts per minute of what was asked for.
  rate: number
  away: number
  recipe?: string
  machine?: string
  count?: number
  // Other ingredients that have to come from somewhere.
  also: { item: string; rate: number; line?: Line }[]
}
const gap = (a: XYZ, b: XYZ) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const middle = (list: XYZ[]): XYZ => {
  const sum = list.reduce((s, v) => [s[0] + v[0], s[1] + v[1], s[2] + v[2]] as XYZ, [0, 0, 0] as XYZ)
  return sum.map((n) => n / list.length) as XYZ
}
const spread = (at: XYZ, list: XYZ[]) => Math.max(24, ...list.map((v) => gap(at, v)))
const meters = (n: number) => `${fmt(Math.round(n))} m`
export const NEAR = 600

// Machines that send the same part the same way count as one line.
export function spareLines(flows: Flows): Line[] {
  const groups = new Map<string, { item: string; makers: Place[]; rate: number; idle: number }[]>()
  for (const s of flows.spares()) {
    const p = flows.net.places.get(s.id)!
    const ends = flows.net.partners(p, s.item, 'down').list.map((v) => v.place.id)
    const keys = ends.length ? ends : [p.id]
    const rows = groups.get(s.item) ?? []
    groups.set(s.item, rows)
    const own = rows.filter((g) =>
      g.makers.some((m) => {
        const other = flows.net.partners(m, s.item, 'down').list
        return other.length ? other.some((v) => keys.includes(v.place.id)) : gap(m.at, p.at) < 30
      }),
    )
    const all = { item: s.item, makers: [p], rate: s.rate, idle: s.idle }
    for (const g of own) {
      all.makers.push(...g.makers)
      all.rate += g.rate
      all.idle += g.idle
      rows.splice(rows.indexOf(g), 1)
    }
    rows.push(all)
  }
  return [...groups.values()]
    .flat()
    .filter((g) => g.rate >= 1)
    .map((g) => ({ ...g, at: middle(g.makers.map((m) => m.at)) }))
    .sort((a, b) => b.rate - a.rate)
}
const known = (world: World) => new Set(world.recipes ?? [])
// Ways to get more of a part from lines that have some to spare.
export function offersFor(world: World, lines: Line[], item: string, at?: XYZ, reach = NEAR): Offer[] {
  const away = (l: Line) => (at ? gap(at, l.at) : 0)
  const near = lines.filter((l) => away(l) <= reach)
  const unlocked = known(world)
  const list: Offer[] = near
    .filter((l) => l.item === item)
    .map((line) => ({ kind: 'direct', line, rate: line.rate, away: away(line), also: [] }))
  for (const r of byRecipe.values()) {
    if (!r.outputs[item] || Object.keys(r.outputs)[0] !== item) continue
    if (unlocked.size ? !unlocked.has(r.id) : /Alternate/.test(r.id)) continue
    const machine = r.machine
    if (!machine || !machines[machine]) continue
    const per = 60 / r.seconds
    const parts = Object.keys(r.inputs)
    // Only its main ingredient decides where the new machines go.
    const ranked = parts
      .map((id) => ({
        id,
        line: near.filter((l) => l.item === id).sort((a, b) => away(a) - away(b) || b.rate - a.rate)[0],
      }))
      .filter((v) => v.line)
      .sort((a, b) => a.line.rate / r.inputs[a.id] - b.line.rate / r.inputs[b.id])
    if (ranked.length < parts.length) continue
    const main = ranked[0]
    const cycles = main.line.rate / r.inputs[main.id]
    const rate = cycles * r.outputs[item]
    if (rate < 1) continue
    list.push({
      kind: 'make',
      line: main.line,
      rate,
      away: away(main.line),
      recipe: r.id,
      machine,
      count: Math.max(1, Math.ceil(cycles / per - 0.02)),
      also: ranked.slice(1).map((v) => ({ item: v.id, rate: cycles * r.inputs[v.id], line: v.line })),
    })
  }
  return list.sort(
    (a, b) =>
      Number(a.kind === 'make') - Number(b.kind === 'make') ||
      a.also.length - b.also.length ||
      a.away - b.away ||
      b.rate - a.rate,
  )
}
const per = (id: string) => (items[id]?.fluid ? ' ' : '') + unit(id)
export function offerText(o: Offer, item: string) {
  const where = o.away ? `${meters(o.away)} away` : 'in your world'
  const from = `${o.line.makers.length === 1 ? 'A machine' : `${o.line.makers.length} machines`} ${where}`
  const have = `${fmt(o.line.rate, 1)}${per(o.line.item)} ${nameOf(o.line.item)}`
  // Belts are fine within a factory. Beyond that they only add to the mess.
  const bring = o.away > 500 ? 'Load it on a train or truck.' : 'Run a belt from that line.'
  if (o.kind === 'direct') return `${from} can spare about ${have}. ${bring}`
  const extra = o.also.length
    ? ` It also needs ${o.also.map((v) => `${fmt(v.rate, 1)}${per(v.item)} ${nameOf(v.item)}`).join(' and ')}, which is spare nearby too.`
    : ''
  const name = nameOf(o.machine!)
  return `${from} can spare about ${have}. ${o.count} ${name}${o.count === 1 ? '' : 's'} there would turn it into ${fmt(o.rate, 1)}${per(item)} ${nameOf(item)}.${extra}`
}

// A run of belts and lifts without a splitter, merger or machine in between.
export type Run = {
  ids: string[]
  from?: string
  to?: string
  start: XYZ
  end: XYZ
  length: number
  direct: number
  points: XYZ[]
  item?: string
  paths: Path[]
}
export function beltRuns(world: World): Run[] {
  const paths = new Map(world.paths.filter((p) => p.kind === 'belt').map((p) => [p.id, p]))
  const up = new Map<string, string>(),
    down = new Map<string, string>()
  for (const [a, b] of world.links) {
    if (paths.has(a)) down.set(a, b)
    if (paths.has(b)) up.set(b, a)
  }
  const runs: Run[] = [],
    seen = new Set<string>()
  const follow = (head: string) => {
    const ids: string[] = []
    for (let at: string | undefined = head; at && paths.has(at) && !seen.has(at); at = down.get(at)) {
      ids.push(at)
      seen.add(at)
    }
    if (!ids.length) return
    const list = ids.map((id) => paths.get(id)!)
    const points = list.flatMap((p) => p.points)
    if (points.length < 2) return
    const start = points[0],
      end = points.at(-1)!
    runs.push({
      ids,
      from: up.get(ids[0]),
      to: down.get(ids.at(-1)!),
      start,
      end,
      points,
      length: list.reduce((n, p) => n + lengthOf(p), 0),
      // Belts are mostly laid along the grid, so that is the fair comparison.
      direct: Math.abs(start[0] - end[0]) + Math.abs(start[1] - end[1]) + Math.abs(start[2] - end[2]),
      item: list.map((p) => Object.keys(p.items ?? {})[0]).find(Boolean),
      paths: list,
    })
  }
  for (const id of paths.keys()) if (!paths.has(up.get(id) ?? '')) follow(id)
  for (const id of paths.keys()) follow(id)
  return runs
}
type Cross = { a: number; b: number; at: XYZ; clash: boolean }
// Where two runs pass over, under or through each other.
export function crossings(runs: Run[]): Cross[] {
  const cell = 16
  const grid = new Map<string, { run: number; a: XYZ; b: XYZ }[]>()
  const found = new Map<string, Cross>()
  runs.forEach((run, n) => {
    for (let i = 1; i < run.points.length; i++) {
      const a = run.points[i - 1],
        b = run.points[i]
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05) continue
      const cells: string[] = []
      for (let x = Math.floor(Math.min(a[0], b[0]) / cell); x <= Math.max(a[0], b[0]) / cell; x++)
        for (let y = Math.floor(Math.min(a[1], b[1]) / cell); y <= Math.max(a[1], b[1]) / cell; y++)
          cells.push(x + ',' + y)
      for (const c of cells) {
        const row = grid.get(c) ?? []
        grid.set(c, row)
        for (const o of row) {
          if (o.run === n) continue
          const k = o.run + '|' + n
          const old = found.get(k)
          if (old?.clash) continue
          const d = (b[0] - a[0]) * (o.b[1] - o.a[1]) - (b[1] - a[1]) * (o.b[0] - o.a[0])
          if (Math.abs(d) < 1e-6) continue
          const t = ((o.a[0] - a[0]) * (o.b[1] - o.a[1]) - (o.a[1] - a[1]) * (o.b[0] - o.a[0])) / d
          const u = ((o.a[0] - a[0]) * (b[1] - a[1]) - (o.a[1] - a[1]) * (b[0] - a[0])) / d
          if (t < 0.001 || t > 0.999 || u < 0.001 || u > 0.999) continue
          const z = a[2] + (b[2] - a[2]) * t,
            other = o.a[2] + (o.b[2] - o.a[2]) * u
          const tall = Math.abs(z - other)
          if (tall > 8) continue
          const at: XYZ = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, z]
          // A belt is about half a meter thick and carries parts of up to one.
          if (!old || tall < 0.4) found.set(k, { a: o.run, b: n, at, clash: tall < 0.4 })
        }
        row.push({ run: n, a, b })
      }
    }
  })
  return [...found.values()]
}
const ends = (world: World) => {
  const places = new Map(world.places.map((p) => [p.id, p]))
  return (id?: string) => {
    const p = id ? places.get(id) : undefined
    return p ? nameOfPlace(p) : 'an open end'
  }
}
export function beltAdvice(world: World, flows?: Flows): Advice[] {
  const runs = beltRuns(world),
    list: Advice[] = [],
    name = ends(world)
  const look = (r: Run) => {
    const at = middle([r.start, r.end])
    return { at, reach: spread(at, r.points) }
  }
  for (const r of runs) {
    const extra = r.length - r.direct
    if (extra < 30 || r.length < r.direct * 1.7 || !r.from || !r.to) continue
    list.push({
      key: 'detour:' + r.ids[0],
      topic: 'belts',
      title: `A belt takes a ${meters(extra)} detour`,
      text: `It runs ${meters(r.length)} from ${name(r.from)} to ${name(r.to)}, but along the grid they are only ${meters(r.direct)} apart.`,
      fix: 'Lay it straight, or use a lift to pass over what is in the way.',
      item: r.item,
      ...look(r),
      trail: [...r.ids, r.from, r.to],
      weight: 12 + extra / 20,
    })
  }
  // Several belts side by side that one could carry.
  if (flows) {
    const best = Math.max(0, ...world.paths.map((p) => (p.kind === 'belt' ? (p.capacity ?? 0) : 0)))
    const long = runs.filter((r) => r.item && r.length >= 40 && r.from && r.to)
    const used = new Set<Run>()
    for (const r of long) {
      if (used.has(r)) continue
      const same = long.filter(
        (o) => !used.has(o) && o.item === r.item && gap(o.start, r.start) < 30 && gap(o.end, r.end) < 30,
      )
      if (same.length < 2) continue
      for (const o of same) used.add(o)
      const makers = new Set<string>()
      let sum = 0
      for (const o of same) {
        // What could ever enter these belts is the safe upper limit.
        const from = flows.net.places.get(o.from!)
        if (!from) continue
        const found = flows.net.gives(from, r.item!)
          ? [from]
          : flows.net.partners(from, r.item!, 'up').list.map((v) => v.place)
        if (!found.length || found.some((m) => m.kind === 'storage' || m.kind === 'station'))
          sum = Infinity
        for (const m of found) makers.add(m.id)
      }
      for (const id of makers) sum += flows.rateOf(flows.net.places.get(id)!, r.item!)
      if (!sum || sum > best) continue
      const level = belts.findIndex((rate) => rate >= sum) + 1
      const at = middle(same.flatMap((o) => [o.start, o.end]))
      const spared = same.reduce((n, o) => n + o.length, 0) - Math.max(...same.map((o) => o.length))
      list.push({
        key: 'merge:' + same.map((o) => o.ids[0]).sort()[0],
        topic: 'belts',
        title: `${same.length} belts of ${nameOf(r.item!)} could be one`,
        text: `They run side by side, and everything that feeds them makes at most ${fmt(sum, 1)}/min together. One ${level ? `Mk.${level} ` : ''}belt carries that.`,
        fix: `Merge them at the start and split again at the end. That removes about ${meters(spared)} of belt.`,
        item: r.item,
        at,
        reach: spread(
          at,
          same.flatMap((o) => o.points),
        ),
        trail: same.flatMap((o) => o.ids),
        weight: 14 + spared / 20,
      })
    }
  }
  const crossed = crossings(runs)
  // Busy spots, each looked at once.
  const open = new Set(crossed)
  for (let round = 0; round < 12; round++) {
    let top: Cross[] = []
    for (const c of open) {
      const close = [...open].filter((o) => gap(o.at, c.at) < 24)
      if (close.length > top.length) top = close
    }
    if (top.length < 6) break
    for (const c of top) open.delete(c)
    const at = middle(top.map((c) => c.at)),
      involved = [...new Set(top.flatMap((c) => [c.a, c.b]))],
      clash = top.filter((c) => c.clash).length
    list.push({
      key: 'tangle:' + at.map((n) => Math.round(n / 24)).join(','),
      topic: 'belts',
      title: `${involved.length} belts cross in one spot`,
      text: `They cross ${top.length} times within a few steps.${clash ? ` ${clash === 1 ? 'One crossing goes' : `${clash} crossings go`} straight through another belt.` : ''}`,
      fix: 'Line them up side by side on one shared route, and use lifts where one has to change sides.',
      at,
      reach: 30,
      trail: involved.flatMap((n) => runs[n].ids),
      weight: Math.min(30, 10 + top.length),
    })
  }
  const loose = runs.filter((r) => (!r.to || !r.from) && r.length > 2)
  for (const group of clusters(loose, (r) => middle([r.start, r.end]), 80)) {
    const at = middle(group.map((r) => middle([r.start, r.end])))
    list.push({
      key: 'loose:' + group.map((r) => r.ids[0]).sort()[0],
      topic: 'belts',
      title: group.length === 1 ? 'A belt leads nowhere' : `${group.length} belts lead nowhere`,
      text: 'One end is not connected to anything.',
      fix: 'Connect the open end, or take the belt down.',
      item: group.length === 1 ? group[0].item : undefined,
      at,
      reach: spread(
        at,
        group.flatMap((r) => [r.start, r.end]),
      ),
      trail: group.flatMap((r) => r.ids),
      weight: 5 + group.length,
    })
  }
  return list
}
function clusters<T>(list: T[], where: (v: T) => XYZ, reach: number): T[][] {
  const left = new Set(list),
    result: T[][] = []
  for (const first of list) {
    if (!left.delete(first)) continue
    const group = [first]
    for (let i = 0; i < group.length; i++)
      for (const o of left)
        if (gap(where(group[i]), where(o)) < reach && gap(where(first), where(o)) < reach * 2) {
          left.delete(o)
          group.push(o)
        }
    result.push(group)
  }
  return result
}
const pole = (type: string) => /^Build_(PowerPole|PowerTower)/.test(type)
export function powerAdvice(world: World): Advice[] {
  const wires = world.wires ?? [],
    list: Advice[] = []
  const places = new Map(world.places.map((p) => [p.id, p]))
  const degree = new Map<string, number>()
  for (const w of wires) for (const e of [w.from, w.to]) degree.set(e.id, (degree.get(e.id) ?? 0) + 1)
  // Shortest wires first. Whatever joins two ends that already share a circuit is extra.
  const parent = new Map<string, string>()
  const top = (k: string): string => {
    let at = k
    while (parent.has(at)) at = parent.get(at)!
    if (at !== k) parent.set(k, at)
    return at
  }
  // A switch keeps its two sides apart.
  const key = (e: { id: string; socket: string; type: string }) =>
    /Switch/.test(e.type) ? e.id + '.' + e.socket : e.id
  const sized = wires.map((w) => ({ ...w, length: gap(w.from.at, w.to.at) }))
  const extra: typeof sized = []
  for (const w of sized.toSorted((a, b) => a.length - b.length)) {
    const a = top(key(w.from)),
      b = top(key(w.to))
    if (a === b) extra.push(w)
    else parent.set(a, b)
  }
  const spot = (w: (typeof sized)[number]) => middle([w.from.at, w.to.at])
  for (const group of clusters(extra, spot, 80)) {
    const at = middle(group.map(spot))
    list.push({
      key: 'loop:' + group.map((w) => w.id).sort()[0],
      topic: 'power',
      title: `${group.length} power ${group.length === 1 ? 'line is' : 'lines are'} not needed`,
      text: `Both ends already share a circuit through other lines. Together they are ${meters(group.reduce((n, w) => n + w.length, 0))} long.`,
      fix: 'You can take them down and everything stays powered. Keep one if you want a backup.',
      at,
      reach: spread(
        at,
        group.flatMap((w) => [w.from.at, w.to.at]),
      ),
      trail: group.flatMap((w) => [w.id, w.from.id, w.to.id]),
      weight: 6 + group.length,
    })
  }
  const idle = world.places.filter((p) => pole(p.type) && (degree.get(p.id) ?? 0) <= 1)
  for (const group of clusters(idle, (p) => p.at, 200)) {
    const at = middle(group.map((p) => p.at))
    const bare = group.filter((p) => !degree.get(p.id)).length
    list.push({
      key: 'pole:' + group.map((p) => p.id).sort()[0],
      topic: 'power',
      title: `${group.length} power ${group.length === 1 ? 'pole powers' : 'poles power'} nothing`,
      text:
        bare === group.length
          ? 'No line is connected.'
          : 'A line ends there, and no machine is connected.',
      fix: 'Take them down, or keep them for your next machines.',
      at,
      reach: spread(
        at,
        group.map((p) => p.at),
      ),
      trail: group.map((p) => p.id),
      weight: 3 + group.length / 2,
    })
  }
  // Long rows of poles that only pass power on.
  const next = new Map<string, string[]>()
  for (const w of wires) {
    const pair = [w.from.id, w.to.id]
    for (const [a, b] of [pair, pair.toReversed()]) next.set(a, [...(next.get(a) ?? []), b])
  }
  const passes = (id: string) =>
    degree.get(id) === 2 && /^Build_PowerPole/.test(places.get(id)?.type ?? '')
  const seen = new Set<string>()
  for (const p of world.places) {
    if (!passes(p.id) || seen.has(p.id)) continue
    const row = [p.id]
    seen.add(p.id)
    for (const front of [true, false])
      for (;;) {
        const at = front ? row[0] : row.at(-1)!
        const more = next.get(at)!.find((id) => passes(id) && !seen.has(id))
        if (!more) break
        seen.add(more)
        if (front) row.unshift(more)
        else row.push(more)
      }
    const spots = row.map((id) => places.get(id)!.at)
    const span = gap(spots[0], spots.at(-1)!)
    if (row.length < 6 || span < 150) continue
    const at = middle(spots)
    list.push({
      key: 'row:' + [...row].sort()[0],
      topic: 'power',
      title: `${row.length} poles carry one line ${meters(span)}`,
      text: 'They only pass power along.',
      fix: `${Math.ceil(span / 280) + 1} Power Towers would cover the same distance.`,
      at,
      reach: spread(at, spots),
      trail: row,
      weight: Math.min(16, 4 + row.length / 2),
    })
  }
  return list
}
const short = (c: Cause) => ['short-supply', 'no-source', 'no-feed', 'empty-storage'].includes(c.kind)
export type Report = {
  advice: Advice[]
  lines: Line[]
  causes: Cause[]
  forecasts: Forecast[]
  power: { made: number; used: number }
  machines: { all: number; well: number }
}
export function improve(world: World): Report {
  const flows = readFlows(world),
    lines = spareLines(flows),
    causes = findCauses(world),
    places = flows.net.places,
    advice: Advice[] = [],
    staff = world.places.filter((p) => p.kind === 'machine')
  for (const c of causes) {
    const p = places.get(c.id)
    if (c.calm || !p) continue
    // Parts are needed where machines wait, not where the trouble starts.
    const waits = c.affected.flatMap((id) => places.get(id) ?? [])
    const offers =
      short(c) && c.item && !items[c.item]?.fluid
        ? offersFor(world, lines, c.item, (waits[0] ?? p).at)
            .filter((o) => !o.line.makers.some((m) => m.id === c.id))
            .slice(0, 3)
        : []
    advice.push({
      key: 'cause:' + c.key,
      topic: 'problem',
      title: c.title,
      text: c.text,
      fix: c.fix,
      item: c.item,
      at: p.at,
      reach: 48,
      trail: [...new Set([c.id, ...c.affected, ...Object.values(c.routes).flatMap((r) => r.trail)])],
      offers,
      weight: 40 + c.affected.length * 4 + (c.sure ? 6 : 0),
    })
  }
  for (const l of lines) {
    if (l.rate < 5 || items[l.item]?.fluid) continue
    advice.push({
      key: 'spare:' + l.item + ':' + l.makers.map((m) => m.id).sort()[0],
      topic: 'spare',
      title: `About ${fmt(l.rate, 1)}/min ${nameOf(l.item)} to spare`,
      text:
        l.idle > l.rate * 0.6
          ? `${l.makers.length === 1 ? 'This machine often waits' : `These ${l.makers.length} machines often wait`} because nothing takes the rest.`
          : 'No machine uses it. It goes to storage or a sink.',
      fix: 'Use it before you build a new line for the same part.',
      item: l.item,
      at: l.at,
      reach: spread(
        l.at,
        l.makers.map((m) => m.at),
      ),
      trail: l.makers.map((m) => m.id),
      weight: 8 + Math.min(10, l.rate / 30),
    })
  }
  advice.push(...beltAdvice(world, flows), ...powerAdvice(world))
  for (const a of advice) {
    let best = 80
    for (const p of staff) {
      const d = gap(p.at, a.at),
        item = productOf(p)
      if (d < best && item) {
        best = d
        a.by = item
      }
    }
  }
  return {
    advice: advice.sort((a, b) => b.weight - a.weight),
    lines,
    causes,
    forecasts: flows.forecasts(),
    power: flows.power(),
    machines: {
      all: staff.length,
      well: staff.filter((p) => stateOf(p).why === 'well').length,
    },
  }
}
