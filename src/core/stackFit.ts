import { cut, type Rect } from './blueprint'
import { machines, nameOf } from './catalog'
import type { Block, LayoutGuide } from './guide'
import type { GuideSettings } from './guideConfig'
import type { Route, RoutedMachine } from './routing'

// The extraction equipment stays at the source, outside the building envelope.
// One cell per production machine, including copies of repeated build blocks.
type Slot = { owner: Block; step: number; id: string; type: string; item: string; w: number; d: number }
export type Cell = Slot & { floor: number; x: number; z: number; yaw: number; blockId: string }
type Edge = 'south' | 'east' | 'north' | 'west'
export type Shaft = {
  x: number
  z: number
  landingX: number
  landingZ: number
  input: number
  output: number
}
export type StackFit = {
  width: number
  depth: number
  machines: RoutedMachine[]
  shafts: Shaft[]
  connected?: { mode: 'rows' | 'three-way' | 'reinforced'; route: Route }
  holes: { x: number; z: number }[][]
  roofCount: number
}
const eps = 1e-6
// Allow 8 m for a shaft tile and 3 m for a belt stub on solid floor.
const strip = 11

function core(width: number, depth: number, edges: Edge[]): Rect {
  const x = edges.includes('west') ? strip : 0,
    y = edges.includes('north') ? strip : 0
  return {
    x,
    y,
    w: width - x - (edges.includes('east') ? strip : 0),
    d: depth - y - (edges.includes('south') ? strip : 0),
  }
}
function shaftRow(edge: Edge, w: number, d: number, count: number): Shaft[] {
  const across = edge === 'south' || edge === 'north'
  const length = across ? w : d
  const n = Math.min(length / 4, count)
  // Keep the two lanes sharing a shaft tile together.
  const offset = Math.floor((length / 8 - Math.ceil(n / 2)) / 2) * 8
  return Array.from({ length: n }, (_, i) => {
    const a = offset + i * 4 + 2
    if (edge === 'south')
      return { x: a, z: d - 4, landingX: a, landingZ: d - 10, input: 90, output: 270 }
    if (edge === 'north') return { x: a, z: 4, landingX: a, landingZ: 10, input: 270, output: 90 }
    if (edge === 'east') return { x: w - 4, z: a, landingX: w - 10, landingZ: a, input: 0, output: 180 }
    return { x: 4, z: a, landingX: 10, landingZ: a, input: 180, output: 0 }
  })
}

const orders = [
  (a: Slot, b: Slot) => b.owner.rank - a.owner.rank || b.step - a.step,
  (a: Slot, b: Slot) => b.w * b.d - a.w * a.d || b.owner.rank - a.owner.rank,
  (a: Slot, b: Slot) => Math.max(b.w, b.d) - Math.max(a.w, a.d) || b.w - a.w,
  (a: Slot, b: Slot) => b.owner.rank - a.owner.rank || b.d - a.d,
]
function pack(slots: Slot[], box: Rect, order: number) {
  const floors: Rect[][] = []
  const cells: Cell[] = []
  for (const slot of slots.toSorted(orders[order])) {
    let placed = false
    for (let i = 0; i <= floors.length; i++) {
      const free = floors[i] ?? [box]
      let best: { rect: Rect; yaw: number } | undefined
      let score = Infinity
      for (const r of free)
        for (const yaw of [90, 0]) {
          const w = yaw ? slot.w : slot.d,
            d = yaw ? slot.d : slot.w
          const dw = r.w - w,
            dd = r.d - d
          if (dw < -eps || dd < -eps) continue
          const cost =
            order === 3
              ? r.y + d + r.x * 0.01
              : order === 2
                ? r.w * r.d - w * d
                : Math.min(dw, dd) + 0.001 * Math.max(dw, dd)
          if (cost < score) {
            score = cost
            best = { rect: { x: r.x, y: r.y, w, d }, yaw }
          }
        }
      if (!best) continue
      const { rect, yaw } = best
      floors[i] = cut(free, rect)
      cells.push({
        ...slot,
        floor: i + 1,
        x: rect.x + rect.w / 2,
        z: rect.y + rect.d / 2,
        yaw,
        blockId: slot.owner.id,
      })
      placed = true
      break
    }
    if (!placed) return { error: slot } as const
  }
  return { cells, floors: floors.length } as const
}

function shafts(layout: LayoutGuide, width: number, depth: number, edges: Edge[], lanes: number) {
  const paths: Shaft[] = []
  for (const edge of edges) paths.push(...shaftRow(edge, width, depth, lanes - paths.length))
  const holes: Array<{ x: number; z: number }[]> = Array.from({ length: layout.floors }, () => [])
  const floor = new Map(layout.blocks.map((b) => [b.id, b.floor]))
  let k = 0
  for (const flow of layout.flows)
    if (flow.rise) {
      const from = floor.get(flow.from)!,
        to = floor.get(flow.to)!
      for (let i = 0; i < flow.lanes; i++) {
        const p = paths[k++],
          x = Math.floor(p.x / 8) * 8 + 4,
          z = Math.floor(p.z / 8) * 8 + 4
        // Keep the foundation below the lowest landing. Every slab above
        // it through the upper landing needs a gap for this vertical line.
        for (let deck = Math.min(from, to); deck < Math.max(from, to); deck++) {
          if (!holes[deck].some((h) => h.x === x && h.z === z)) holes[deck].push({ x, z })
        }
      }
    }
  return { holes, shafts: paths }
}

export function fitStack(
  original: LayoutGuide,
  cfg: GuideSettings,
  rebuild: (cells: Cell[]) => LayoutGuide,
): LayoutGuide {
  const pad = cfg.pad!
  const width = pad.width * 8,
    depth = pad.depth * 8
  const fail = (message: string): LayoutGuide => ({
    ...original,
    fitProblem: message,
    issues: [message, ...original.issues],
  })
  const count = original.blocks.reduce(
    (sum, b) => sum + (b.region === 'source' ? 0 : b.count * b.repeat),
    0,
  )
  if (!count) return fail('This guide has no production machines to place.')
  if (count > 250)
    return fail(
      'Fit up to 250 production machines at once. Split this line into smaller factories first.',
    )
  const slots: Slot[] = []
  for (const owner of original.blocks)
    if (owner.region !== 'source')
      for (const [step, t] of owner.steps.entries()) {
        if (!t.machine) continue
        const [w, d] = machines[t.machine].size
        for (let i = 0; i < t.count * owner.repeat; i++)
          slots.push({
            owner,
            step,
            id: owner.id + '-' + step + '-' + i,
            type: t.machine,
            item: t.item,
            w: w + Math.max(1, cfg.gap),
            d: d + Math.max(5, cfg.gap),
          })
      }
  const indoor = slots.filter((s) => !s.owner.roof),
    roof = slots.filter((s) => s.owner.roof)
  const options: Edge[][] = width >= depth ? [['south'], ['east']] : [['east'], ['south']]
  if (!indoor.length || !roof.length) options.unshift([])
  options.push(['south', 'north'], ['east', 'west'])
  let best: LayoutGuide | undefined,
    score = Infinity,
    tooTall = Infinity,
    missingSpace: Slot | undefined
  let roofFits = !roof.length,
    tooMany = Infinity,
    tooLarge = false
  for (const edges of options) {
    if (best && edges.length > 1) break
    const box = core(width, depth, edges)
    if (box.w <= 0 || box.d <= 0) continue
    const capacity = (edges.length * (edges.includes('east') ? depth : width)) / 4
    const seen = new Set<string>()
    for (let trial = 0; trial < orders.length; trial++) {
      const top = pack(roof, box, trial)
      if (top.error || top.floors > 1) continue
      roofFits = true
      const rest = pack(indoor, box, trial)
      if (rest.error) {
        missingSpace = rest.error
        continue
      }
      const floors = rest.floors + top.floors
      if (!edges.length && floors > 1) continue
      if (floors > cfg.floorLimit) {
        tooTall = Math.min(tooTall, floors)
        continue
      }
      if (best && best.floors < floors) continue
      if (floors * pad.width * pad.depth > 4200) {
        tooLarge = true
        continue
      }
      const cells = [...rest.cells, ...top.cells.map((c) => ({ ...c, floor: c.floor + rest.floors }))]
      // Trials with the same per-machine floor assignments have the same
      // transfers, regardless of the order of placements within a floor.
      const key = cells
        .map((c) => c.id + '@' + c.floor)
        .sort()
        .join('|')
      if (seen.has(key)) continue
      seen.add(key)
      const layout = rebuild(cells)
      const lanes = layout.flows.reduce((n, f) => n + (f.rise ? f.lanes : 0), 0)
      if (lanes > capacity || lanes > 80) {
        tooMany = Math.min(tooMany, lanes)
        continue
      }
      const distance = layout.flows.reduce((n, f) => n + Math.abs(f.rise ?? 0) * f.lanes, 0)
      const cost = floors * 1e6 + lanes * 1e3 + distance + layout.blocks.length * 0.01
      if (cost >= score) continue
      const fit: StackFit = {
        width,
        depth,
        roofCount: roof.length,
        ...shafts(layout, width, depth, edges, lanes),
        machines: cells.map(({ id, type, item, floor, x, z, yaw, blockId }) => ({
          id,
          type,
          item,
          floor,
          x,
          z,
          yaw,
          blockId,
          y: layout.floorHeights[floor - 1],
        })),
      }
      best = {
        ...layout,
        fit,
        area: width * depth,
        tiles: pad.width * pad.depth * floors - fit.holes.flat().length,
      }
      score = cost
      if (floors === 1) return best
    }
  }
  if (best) return best
  if (tooLarge)
    return fail('The stack exceeds 4,200 tiles. Use a smaller footprint or split production.')
  if (Number.isFinite(tooMany))
    return fail(
      'No room for ' +
        tooMany +
        ' vertical lines. Try faster belts, a wider footprint or a smaller factory.',
    )
  if (Number.isFinite(tooTall))
    return fail(
      'The best fit found needs ' +
        tooTall +
        ' floors. ' +
        (tooTall <= 24
          ? 'Raise the floor limit or widen the footprint.'
          : 'Widen the footprint or split production.'),
    )
  if (!roofFits)
    return fail(
      'The open roof needs more space for ' +
        roof.length +
        ' exhaust machine' +
        (roof.length === 1 ? '' : 's') +
        '. Widen the footprint or split the line.',
    )
  if (missingSpace)
    return fail('Allow more space for ' + nameOf(missingSpace.type) + ' and a transfer aisle.')
  return fail('No fit found. Try a larger footprint or split this line.')
}
