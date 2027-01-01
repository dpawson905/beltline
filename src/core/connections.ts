import { nameOf, fmt } from './catalog'
import { segmentLength, type Route, type Run, type RoutePoint } from './routing'

const heading = ([x, , z]: RoutePoint, [u, , w]: RoutePoint) =>
  (Math.round((Math.atan2(w - z, u - x) * 180) / Math.PI) + 360) % 360
const total = (runs: Run[]) => runs.reduce((n, t) => n + t.rate, 0)
export function junctions(route: Route) {
  const incoming = new Map<string, Run[]>(),
    outgoing = new Map<string, Run[]>()
  for (const line of route.runs) {
    if (!incoming.has(line.to)) incoming.set(line.to, [])
    if (!outgoing.has(line.from)) outgoing.set(line.from, [])
    incoming.get(line.to)!.push(line)
    outgoing.get(line.from)!.push(line)
  }
  const counters = { splitter: 0, merger: 0, lift: 0 }
  return [...route.fittings, ...route.lifts].map((part) => {
    const kind = 'kind' in part ? part.kind : 'lift'
    const key = (kind === 'lift' ? 'L' : kind === 'splitter' ? 'S' : 'M') + ++counters[kind]
    const inputs = incoming.get(part.id) ?? [],
      outputs = outgoing.get(part.id) ?? []
    const item = inputs[0]?.item ?? outputs[0]?.item
    const issues: string[] = []
    const start = 'start' in part ? part.start : part.y,
      end = 'end' in part ? part.end : part.y
    const from = 'fromFloor' in part ? part.fromFloor : part.floor,
      to = 'toFloor' in part ? part.toFloor : part.floor
    const a = total(inputs),
      b = total(outputs)
    if (!inputs.length || !outputs.length) issues.push('Open connection')
    if (kind === 'splitter' && (inputs.length !== 1 || outputs.length < 2 || outputs.length > 3))
      issues.push('Check splitter branches')
    if (kind === 'merger' && (outputs.length !== 1 || inputs.length < 2 || inputs.length > 3))
      issues.push('Check merger feeds')
    if (kind === 'lift' && (inputs.length !== 1 || outputs.length !== 1)) issues.push('Check lift ports')
    if ([...inputs, ...outputs].some((l) => l.item !== item)) issues.push('Mixed items')
    if (Math.abs(a - b) > 0.0001) issues.push('Unmatched rates')
    if ('rate' in part && (part.item !== item || Math.abs(part.rate - a) > 0.0001))
      issues.push('Lift rate does not match the feed')
    const used = new Set<number>()
    function check(line: Run, inlet: boolean) {
      const pts = line.points
      const p = inlet ? pts.at(-1)! : pts[0],
        q = inlet ? pts.at(-2)! : pts[1]
      const axis = heading(p, q)
      const at: RoutePoint = [part.x, inlet ? start : end, part.z]
      if (line.floor !== (inlet ? from : to) || segmentLength(at, p) > 0.01)
        issues.push('Belt misses the ' + (inlet ? 'input' : 'output'))
      if ('kind' in part) {
        if (used.has(axis)) issues.push('Two belts use one port')
        used.add(axis)
        if (
          ((kind === 'splitter' && inlet) || (kind === 'merger' && !inlet)) &&
          axis !== (part.heading + (inlet ? 180 : 0)) % 360
        )
          issues.push('Wrong port direction')
      } else if (axis !== (inlet ? (part.input + 180) % 360 : part.output))
        issues.push('Reversed lift port')
    }
    inputs.forEach((l) => check(l, true))
    outputs.forEach((l) => check(l, false))
    return {
      id: part.id,
      key,
      kind,
      item,
      from,
      to,
      x: part.x,
      z: part.z,
      start,
      end,
      inputs,
      outputs,
      rate: a,
      label: key + ' · ' + (kind === 'splitter' ? 'Splitter' : kind === 'merger' ? 'Merger' : 'Lift'),
      summary: item
        ? nameOf(item) +
          ' · ' +
          inputs.map((l) => fmt(l.rate)).join(' + ') +
          ' → ' +
          outputs.map((l) => fmt(l.rate)).join(' + ') +
          '/min'
        : 'No belt',
      issues: [...new Set(issues)],
    }
  })
}
export type Junction = ReturnType<typeof junctions>[number]
