import { belts } from './catalog'
import {
  pathLength,
  type Arrangement,
  type Deck,
  type Fitting,
  type Lift,
  type Route,
  type RoutedMachine,
  type Run,
  type RoutePoint,
} from './routing'

export type Port = { id: string; x: number; z: number; floor: number; y: number }
export type Socket = Port & { rate: number }
export type Position = [number, number]
const sum = (nodes: Socket[]) => nodes.reduce((n, p) => n + p.rate, 0)

// Build runs from the same endpoint objects as the hardware. Rates are
// per belt, including the remainder after each machine's manifold tap.
export function beltNetwork(decks: Deck[], settings: Arrangement) {
  const runs: Run[] = [],
    lifts: Lift[] = [],
    fittings: Fitting[] = [],
    machines: RoutedMachine[] = []
  function port(id: string, x: number, z: number, floor: number, rise = 0): Port {
    return { id, x, z, floor, y: decks[floor - 1].y + 1 + rise }
  }
  function fitting(at: Port, kind: Fitting['kind'], heading: number) {
    fittings.push({ ...at, kind, heading })
    return at
  }
  function lift(
    at: Port,
    item: string,
    rate: number,
    floor: number,
    input: number,
    output: number,
    rise = 0,
  ) {
    const end = port(at.id, at.x, at.z, floor, rise)
    lifts.push({
      id: at.id,
      item,
      rate,
      x: at.x,
      z: at.z,
      start: at.y,
      end: end.y,
      fromFloor: at.floor,
      toFloor: floor,
      input,
      output,
      bridge: floor === at.floor,
    })
    return end
  }
  function belt(from: Port, to: Port, item: string, rate: number, ...via: Position[]) {
    if (from.floor !== to.floor || from.y !== to.y)
      throw new Error('A belt needs a lift to change elevation.')
    const points: RoutePoint[] = []
    for (const p of [from, ...via.map(([x, z]) => ({ x, z })), to]) {
      const last = points.at(-1)
      if (last && Math.hypot(last[0] - p.x, last[2] - p.z) < 0.001) continue
      points.push([p.x, from.y, p.z])
    }
    if (points.length < 2) throw new Error('Belt endpoints coincide.')
    runs.push({
      from: from.id,
      to: to.id,
      floor: from.floor,
      item,
      rate,
      points,
      ...(from.y > decks[from.floor - 1].y + 1.5 ? { bridge: true } : {}),
    })
  }
  // A terminal can feed a row, or collect the same row in reverse. End
  // the line with a bend into the last port instead of a spare splitter.
  function row(name: string, item: string, end: Port, ports: Socket[], feed: boolean) {
    const dir = ports[0].z > end.z ? 1 : -1
    const direction = (feed ? dir : -dir) === 1 ? 90 : 270
    const order = ports.toSorted((a, b) => dir * (a.z - b.z))
    let rest = sum(order),
      prev = end
    const link = (a: Port, b: Port, amount: number, ...via: Position[]) =>
      feed ? belt(a, b, item, amount, ...via) : belt(b, a, item, amount, ...via.toReversed())
    for (const [i, p] of order.entries()) {
      if (i === order.length - 1) {
        link(prev, p, p.rate, [end.x, p.z])
        break
      }
      const tap = fitting(
        { ...end, id: name + '-' + (i + 1), z: p.z },
        feed ? 'splitter' : 'merger',
        direction,
      )
      link(prev, tap, rest)
      link(tap, p, p.rate)
      rest -= p.rate
      prev = tap
    }
  }
  function finish(notes: string[]): Route {
    const peak = Math.max(0, ...runs.filter((l) => !l.pipe).map((l) => l.rate))
    const minTier = belts.findIndex((n) => n >= peak - 1e-5) + 1
    const footprint = Math.max(...decks.map((d) => d.width * d.depth))
    return {
      settings,
      decks,
      machines,
      fittings,
      lifts,
      runs,
      footprint,
      tiles: decks.reduce((n, d) => n + (d.width * d.depth) / 64 - (d.holes?.length ?? 0), 0),
      beltMeters: runs.filter((l) => !l.pipe).reduce((n, l) => n + pathLength(l), 0),
      liftMeters: lifts.reduce((n, l) => n + Math.abs(l.start - l.end), 0),
      minTier,
      notes,
    }
  }
  return { port, machines, fittings, runs, lifts, fitting, lift, belt, row, finish }
}
