import { DEFAULT_DESIGN, designBlueprint, type Module, type BlueprintOptions } from '../core/blueprint'
import { envelope, machines, nameOf, portName, IRON_ORE, belts, fmt } from '../core/catalog'
import { guide } from '../core/guide'
import { guideDrawing } from '../core/guideRoute'
import { buildingVents, proposalVents, ceiling } from './exhaust'
import { DEFAULT_SMOKE, type SmokeRule } from '../core/roof'
import type { Trade, Feed, Terminal } from '../core/delivery'
import type { Supplies } from './packing'
import type { Project } from '../core/project'
import { plan, type Plan } from '../core/plan'
import { plannerRoute } from '../core/plannerRoute'
import { type Route, ROUTING, supportsIronRoute } from '../core/routing'
import type { Layout } from '../scene/layout'
import { routeLayout } from '../scene/routeLayout'
import { footprint } from '../scene/dimensions'
import type { Point } from '../scene/geometry'
import type { World } from './data'
import { snap, type XY, type Atlas, type ResourceNode, elevation, explored } from './land'
import { iconFor } from './siteFloor'
import type { Cursor, Overlay } from './FactoryMap'

export type Pin = { x: number; y: number; z: number; turn: number; node?: ResourceNode }
export type Site = {
  id: string
  feeds: Feed[]
  blueprint?: World
  fromGuide?: boolean
  project: Project
  pin: Pin
  module: number
  options?: BlueprintOptions
}
export type Template = {
  supplies?: Supplies
  trade: Trade
  single?: { machine: string; clock: number; recipe: string }
  terminals?: Terminal[]
  corner?: { x: number; z: number }
  internal?: number
  feed?: { miner: string; rate: number; belt: number }
  smoke: SmokeRule
  layout: Layout
  title: string
  nx: number
  ny: number
  floorCount: number
  moduleCount: number
}
export type Preview = Template & {
  feedLiftMeters?: number
  pin: Pin
  conflicts: number
  exhaust: number
  low?: number
  high?: number
  hidden: number
  layout: Layout
  tiles: XY[]
  locked: boolean
  anchor: XY
}
export function ironFeed(feed: Template['feed'], purity: number) {
  if (!feed) return
  const { miner, rate, belt } = feed
  const supply = (machines[miner].rate ?? 0) * purity
  if (!supply) return
  const clock = (100 * rate) / supply
  const shards = Math.min(3, Math.max(0, Math.ceil((clock - 100) / 50 - 1e-6)))
  const minimum = belts.findIndex((n) => n >= rate - 1e-5) + 1
  const warning = clock > 250 + 1e-5 || rate > belts[belt - 1] + 1e-5
  const advice =
    clock > 250 + 1e-5
      ? 'Use a faster miner or add another node.'
      : 'Set ' +
        fmt(clock, 3) +
        '%' +
        (shards ? ' with ' + shards + ' power shard' + (shards === 1 ? '' : 's') : '') +
        '.'
  const text =
    nameOf(miner) +
    ' at 100% supplies ' +
    fmt(supply) +
    '/min. The plan uses ' +
    fmt(rate) +
    '/min. ' +
    advice +
    (rate > belts[belt - 1] + 1e-5
      ? minimum
        ? ' Use a Mk.' + minimum + ' belt or faster.'
        : ' This exceeds one output belt.'
      : '')
  return { supply, clock, shards: clock > 250 ? undefined : shards, rate, text, warning }
}
// Compact pads end at the west boundary, so the miner never takes a
// foundation. Attach the optional outdoor source only to map templates.
// Unanchored sites retain the original edge socket and show no miner.
function siteRoute(route: Route, solution: Plan): Route {
  if (route.machines.some((m) => m.id === 'mine')) return route
  const ore = solution.steps.find((s) => s.item === IRON_ORE)
  if (!ore?.machine || ore.count !== 1 || !/^Build_MinerMk[123]_C$/.test(ore.machine)) return route
  const inputs = route.runs.filter((l) => l.from === 'source-' + IRON_ORE)
  if (inputs.length !== 1) return route
  const input = inputs[0]
  if (
    input.item !== IRON_ORE ||
    Math.abs(input.rate - ore.rate) > 1e-5 ||
    input.floor !== 1 ||
    input.points.length !== 2
  )
    return route
  const [[x, , z], [fx, , fz]] = input.points
  if (x !== route.decks[0].x || fx <= x || z !== fz) return route
  return {
    ...route,
    machines: [
      ...route.machines,
      { id: 'mine', item: IRON_ORE, type: ore.machine, floor: 1, x: x - 18, z, y: 0, yaw: 0 },
    ],
    runs: route.runs.map((l) => (l === input ? { ...l, from: 'mine' } : l)),
  }
}
function sourceFeed(r: Route, belt: number) {
  const m = r.machines.find((v) => v.id === 'mine')
  const feed = r.runs.find((l) => l.from === 'mine')
  if (m && feed) return { miner: m.type, rate: feed.rate, belt }
}
export function moduleLayout(m: Module, aisle = 1): Layout {
  const w = 8 * Math.ceil(Math.max(...m.placements.map((b) => b.x + b.width / 2 + aisle / 2)) / 8 - 1e-7)
  const d = 8 * Math.ceil(Math.max(...m.placements.map((b) => b.y + b.depth / 2 + aisle / 2)) / 8 - 1e-7)
  const slabs: NonNullable<Layout['slabs']> = []
  for (let x = 4; x < w; x += 8)
    for (let z = 4; z < d; z += 8) slabs.push({ x: x - w / 2, z: z - d / 2, y: 0, d: 8, w: 8 })
  return {
    width: w,
    depth: d,
    height: m.height,
    physical: true,
    meters: 1,
    grouped: false,
    slabs,
    lines: [],
    junctions: [],
    machines: m.placements.map((b) => {
      const [w0, d0, h0] = footprint(b.machine)
      const size = machines[b.machine].size
      return {
        key: b.item,
        id: b.id,
        machine: b.machine,
        x: b.x - w / 2,
        z: b.y - d / 2,
        y: 0,
        yaw: -Math.PI * (b.yaw / 180 + 0.5),
        scale: [size[1] / w0, size[2] / h0, size[0] / d0],
      }
    }),
  }
}
export function siteTemplate(
  p: Project,
  index = 0,
  options: BlueprintOptions = DEFAULT_DESIGN,
  fromGuide = false,
): Template {
  if (fromGuide) {
    const g = guide(p)
    const route = siteRoute(guideDrawing(p, g).route, g.combined)
    const title =
      g.config.source === 'split'
        ? g.single
          ? nameOf(g.single.product)
          : nameOf(g.config.resource) + ' split'
        : nameOf(p.product)
    return {
      supplies: { scope: 'machines', cost: g.active.materials },
      trade: { inputs: g.active.required, outputs: g.active.outputs },
      feed: sourceFeed(route, p.belt),
      layout: routeLayout(route, p.belt),
      title: title + ' · ' + route.decks.length + (route.decks.length === 1 ? ' deck' : ' decks'),
      nx: route.decks[0].width / 8,
      ny: route.decks[0].depth / 8,
      floorCount: route.decks.length,
      moduleCount: 0,
      smoke: g.config.smoke,
    }
  }
  const smoke = p.route?.smoke ?? p.guide?.smoke ?? DEFAULT_SMOKE
  const solution = plan(p)
  if (!index && (supportsIronRoute(solution) || p.route?.stack)) {
    const { route: drawn, error } = plannerRoute(p, solution, p.route ?? { ...ROUTING, smoke })
    if (!drawn) throw new Error(error ?? 'No floors to place.')
    const route = siteRoute(drawn, solution)
    return {
      supplies: { scope: 'machines', cost: solution.costs },
      trade: { inputs: solution.required, outputs: { ...solution.surplus, [p.product]: p.rate } },
      smoke,
      feed: sourceFeed(route, p.belt),
      layout: routeLayout(route, p.belt),
      title: nameOf(p.product),
      nx: route.decks[0].width / 8,
      ny: route.decks[0].depth / 8,
      floorCount: route.decks.length,
      moduleCount: 0,
    }
  }
  const design = designBlueprint(solution, options)
  const m = design.modules[Math.max(index - 1, 0)]
  if (!m)
    throw new Error(
      'There are no portable production machines in this module. Try a larger blueprint designer.',
    )
  const layout = moduleLayout(m, options.gap)
  const single = m.placements.length === 1 ? m.placements[0] : undefined
  return {
    supplies: { scope: 'machines', cost: m.materials },
    trade: { inputs: m.inputs, outputs: m.outputs },
    single,
    smoke,
    layout,
    title: p.name + ' · Module ' + m.number,
    nx: layout.width / 8,
    ny: layout.depth / 8,
    floorCount: 1,
    moduleCount: design.modules.length,
  }
}

export function rotate(dx: number, dy: number, turn: number): [number, number] {
  return turn === 1 ? [-dy, dx] : turn === 2 ? [-dx, -dy] : turn === 3 ? [dy, -dx] : [dx, dy]
}
function fromNode(node: ResourceNode, turn: number, shape?: Template) {
  // Leave the miner actor at the resource center. Only the deck snaps.
  const m = shape?.layout.machines.find((m) => m.id === 'mine'),
    s = shape?.layout.slabs?.[0]
  const [dx, dy] = m && s ? rotate(s.x - m.x + 2, s.z - m.z, turn) : rotate(31, -8, turn)
  const at = { x: snap(node.x + dx), y: snap(node.y + dy) }
  // Leave space outside the deck for a separate lift and a short landing.
  const target = shape?.layout.lines.find((l) => l.from === 'mine')?.points[1]
  if (s && target) {
    const [tx, ty] = rotate(target[0] - s.x, target[2] - s.z, turn)
    const [forward] = rotate(at.x + tx - node.x, at.y + ty - node.y, (4 - turn) % 4)
    if (forward < 17) {
      const [x, y] = rotate(8, 0, turn)
      at.x += x
      at.y += y
    }
  }
  return at
}
export function initialPin(at: Cursor, turn = 0, node?: ResourceNode, shape?: Template): Pin {
  return {
    ...(node ? fromNode(node, turn, shape) : { x: snap(at.x), y: snap(at.y) }),
    turn,
    z: Math.ceil((at.z ?? node?.z ?? 0) + 1),
    node,
  }
}
export function turnPin(pin: Pin, shape?: Template) {
  const turn = (pin.turn + 1) % 4
  return { ...pin, turn, ...(pin.node ? fromNode(pin.node, turn, shape) : {}) }
}

// Match transport reservations to the actual edge of a routed hand
// layout. A miner locked to a node already occupies its supply socket.
// Imported blueprints carry their own measured set of terminals.
function beltEnds(layout: Layout, trade: Trade, locked: boolean): Terminal[] {
  const ends: Terminal[] = []
  for (const line of layout.lines) {
    if (!line.points.length || line.wire || line.pipe) continue
    const a = line.from ?? '',
      b = line.to ?? ''
    const entry = a === 'input' || a.startsWith('source-') || (!locked && a === 'mine')
    const exit = b === 'output' || b.startsWith('output-') || b.endsWith('-output')
    if (entry ? !trade.inputs[line.item] : !exit || !trade.outputs[line.item]) continue
    const [x, z, y] = entry ? line.points[0] : line.points.at(-1)!
    ends.push({ x, y, z, item: line.item, entry, rate: line.rate })
  }
  return ends
}
export function placeTemplate(
  template: Template,
  pin: Pin,
  world: World,
  atlas?: Atlas,
  limit = false,
  others: Preview[] = [],
): Preview {
  const { layout: source, nx, ny } = template
  const first = template.corner ?? source.slabs![0]
  const turn = pin.turn
  const at = (x: number, z: number) => {
    const [dx, dy] = rotate(x - first.x, z - first.z, turn)
    return { x: pin.x + dx, z: pin.y + dy }
  }
  const local = (x: number, y: number, z: number): Point => {
    const p = at(x, z)
    return [p.x, pin.z + y, p.z]
  }
  const hasMine = source.machines.some((m) => m.id === 'mine')
  const node = hasMine && pin.node?.item === IRON_ORE ? pin.node : undefined
  const locked = !!node
  const tiles: XY[] = []
  const samples: number[] = []
  let hidden = 0
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const { x, z: y } = at(first.x + 8 * i, first.z + 8 * j)
      tiles.push({ x, y })
      if (!atlas) continue
      for (let u = -4; u <= 4; u += 4)
        for (let v = -4; v <= 4; v += 4) {
          if (limit && !explored(atlas, world.fog, x + u, y + v)) {
            hidden++
            continue
          }
          const h = elevation(atlas, x + u, y + v)
          if (h !== undefined) samples.push(h)
          else hidden++
        }
    }
  // Conservative envelope for screening. Rotated structures use their AABB.
  const mid = at(first.x + 4 * (nx - 1), first.z + 4 * (ny - 1))
  const hw = 4 * (turn % 2 ? ny : nx),
    hd = 4 * (turn % 2 ? nx : ny)
  const intersects = (x: number, y: number, w: number, d: number) =>
    Math.abs(x - mid.x) < hw + w && Math.abs(y - mid.z) < hd + d
  const savedLines = world.paths.filter((p) =>
    p.points.some(([x, y, z], i) => {
      if (!i) return false
      const [a, b, c] = p.points[i - 1]
      if (Math.max(z, c) < pin.z - 1.75 || Math.min(z, c) > pin.z + source.height + 0.75) return false
      const radius = p.kind === 'rail' ? 2 : 1
      return intersects(
        (x + a) / 2,
        (y + b) / 2,
        Math.abs(x - a) / 2 + radius,
        Math.abs(y - b) / 2 + radius,
      )
    }),
  ).length
  const overlaps =
    savedLines +
    world.places.filter((b) => {
      const [x, y, z] = b.at
      if (z + b.size[2] <= pin.z - 1 || z >= pin.z + source.height) return false
      const c = Math.abs(Math.cos(b.yaw)) / 2,
        s = Math.abs(Math.sin(b.yaw)) / 2
      return intersects(x, y, b.size[0] * c + b.size[1] * s, b.size[1] * c + b.size[0] * s)
    }).length +
    world.bases.filter(
      ([x, y, z, , h]) =>
        z + (h ?? 1) / 2 > pin.z - 1 &&
        z - (h ?? 1) / 2 < pin.z + source.height &&
        intersects(x, y, 4, 4),
    ).length +
    others.filter(
      (o) =>
        o.pin.z + o.layout.height > pin.z - 1 &&
        pin.z + source.height > o.pin.z - 1 &&
        o.tiles.some((t) => intersects(t.x, t.y, 4, 4)),
    ).length
  const offset = (turn * Math.PI) / 2
  const layout: Layout = {
    ...source,
    slabs: source.slabs?.map((b) => ({ ...b, ...at(b.x, b.z), y: b.y + pin.z })),
    machines: source.machines
      .filter((m) => m.id !== 'mine' || node)
      .map((m) => {
        const pos = at(m.x, m.z)
        if (node && m.id === 'mine') {
          const [dx, dy] = rotate(2, 0, turn)
          return { ...m, x: node.x + dx, z: node.y + dy, y: node.z, yaw: -offset }
        }
        return { ...m, ...pos, y: pin.z + (m.y ?? 0), yaw: (m.yaw ?? 0) - offset }
      }),
    lifts: source.lifts?.map((l) => ({
      ...l,
      ...at(l.x, l.z),
      start: l.start + pin.z,
      end: l.end + pin.z,
      input: l.input + 90 * turn,
      output: l.output + 90 * turn,
    })),
    junctions: source.junctions.map((v) => local(...v)),
    fittings: source.fittings?.map((f) => ({
      ...f,
      ...at(f.x, f.z),
      y: f.y + pin.z,
      heading: f.heading + 90 * turn,
    })),
    lines: source.lines.map((l) => {
      const points = l.points.map((v) => local(...v))
      if (l.from === 'mine' && hasMine) {
        const [dx, dy] = rotate(8, 0, turn)
        if (node) points[0] = [node.x + dx, node.z + 1, node.y + dy]
        else if (template.floorCount === 1) points[0] = local(first.x - 4, 1, first.z + 8)
      }
      return { ...l, points, still: true }
    }),
  }
  // Adapt the mineral feed to the local grade. Keep turns on a level
  // landing. The miner need not be grid-aligned, so leave the last fractional
  // meter for a short straight approach into a whole-meter conveyor lift.
  const feed = layout.lines.find((l) => l.from === 'mine')
  let feedLiftMeters: number | undefined
  if (node && feed && feed.points.length === 2) {
    const [a, b] = feed.points
    const rise = b[1] - a[1]
    if (Math.abs(rise) >= 3.5) {
      const h = Math.round(rise)
      const [dx, dz] = rotate(3, 0, turn)
      const start = b[1] - h
      const lift = {
        id: 'mine-grade',
        x: a[0] + dx,
        z: a[2] + dz,
        start,
        end: b[1],
        input: turn * 90,
        output: turn * 90,
        fromFloor: 1,
        toFloor: 1,
        bridge: false,
        item: feed.item,
        rate: feed.rate,
      }
      feedLiftMeters = Math.abs(h)
      layout.lifts = [...(layout.lifts ?? []), lift]
      feed.points = [a, [lift.x, start, lift.z]]
      layout.lines.push({ ...feed, from: lift.id, points: [[lift.x, lift.end, lift.z], b] })
      feed.to = lift.id
    }
  }
  // A high deck can pass a 3D collision test while still capping a stack.
  // Test both directions, including above or below other proposed sites.
  const covered = new Set<string>()
  for (const m of world.places) {
    if (buildingVents(m, template.smoke).some(([x, y, z]) => z <= pin.z - 1 && intersects(x, y, 0, 0)))
      covered.add(m.id)
  }
  for (const [index, other] of others.entries()) {
    for (const m of other.layout.machines)
      if (proposalVents(m, other.smoke).some(([x, y, z]) => z <= pin.z - 1 && intersects(x, y, 0, 0)))
        covered.add('site-' + index + '-' + m.id)
  }
  for (const m of layout.machines) {
    for (const v of proposalVents(m, template.smoke)) {
      if (
        ceiling(world.bases, v) ||
        others.some(
          (o) =>
            o.pin.z - 1 >= v[2] &&
            o.tiles.some((t) => Math.abs(v[0] - t.x) <= 4 && Math.abs(v[1] - t.y) <= 4),
        )
      ) {
        covered.add('new-' + m.id)
        break
      }
    }
  }
  const exhaust = covered.size + (template.internal ?? 0)
  const terminals =
    template.terminals?.map((t) => {
      const p = at(t.x, t.y)
      return { ...t, x: p.x, y: p.z, z: pin.z + t.z }
    }) ?? beltEnds(layout, template.trade, locked)
  return {
    ...template,
    terminals,
    layout,
    locked,
    feedLiftMeters,
    tiles,
    pin,
    conflicts: overlaps + exhaust,
    exhaust,
    anchor: { x: mid.x, y: mid.z },
    hidden,
    low: samples.length ? Math.min(...samples) : undefined,
    high: samples.length ? Math.max(...samples) : undefined,
  }
}
export function projectToScene(p: Preview, frame: { x: number; y: number; z: number }): Layout {
  const { x, y, z } = frame
  const a = p.layout
  const point = ([u, h, v]: Point): Point => [u - x, h - z, v - y]
  return {
    ...a,
    slabs: a.slabs?.map((s) => ({ ...s, x: s.x - x, y: s.y - z, z: s.z - y })),
    machines: a.machines.map((m) => ({ ...m, x: m.x - x, y: (m.y ?? 0) - z, z: m.z - y })),
    junctions: a.junctions.map(point),
    fittings: a.fittings?.map((f) => ({ ...f, x: f.x - x, y: f.y - z, z: f.z - y })),
    lifts: a.lifts?.map((l) => ({ ...l, x: l.x - x, z: l.z - y, start: l.start - z, end: l.end - z })),
    lines: a.lines.map((l) => ({ ...l, points: l.points.map(point) })),
  }
}
export function siteOverlay(
  placed: Preview[],
  ghost?: Template,
  turn = 0,
  icons?: Map<string, HTMLImageElement>,
  isolated?: Preview,
): Overlay {
  return (ctx, k, tx, ty, pointer) => {
    ctx.save()
    ctx.translate(tx, ty)
    ctx.scale(k, k)
    for (const preview of placed) {
      const { layout: a, conflicts, hidden, tiles, anchor, nx, ny, pin, terminals } = preview
      ctx.fillStyle = conflicts || hidden ? '#ff887e66' : '#1bdfc355'
      ctx.strokeStyle = conflicts || hidden ? '#ff7163' : '#0d6469'
      ctx.lineWidth = Math.max(0.12, 0.8 / k)
      for (const tile of tiles) {
        ctx.fillRect(tile.x - 4, tile.y - 4, 8, 8)
        if (k >= 1.2) ctx.strokeRect(tile.x - 4, tile.y - 4, 8, 8)
      }
      const w = 8 * (pin.turn % 2 ? ny : nx),
        h = 8 * (pin.turn % 2 ? nx : ny)
      ctx.lineWidth = Math.max(0.26, 2 / k)
      ctx.strokeRect(anchor.x - w / 2, anchor.y - h / 2, w, h)
      ctx.fillStyle = '#007264be'
      ctx.strokeStyle = '#e0fff9'
      ctx.lineWidth = 0.5 / k
      for (const m of a.machines) {
        const [u, v] = envelope(m.machine)?.size ?? (m.machine.includes('Pole') ? [1, 1] : [3, 3])
        ctx.save()
        ctx.translate(m.x, m.z)
        ctx.rotate(-(m.yaw ?? 0))
        ctx.fillRect(-v / 2, -u / 2, v, u)
        ctx.strokeRect(-v / 2, -u / 2, v, u)
        ctx.restore()
      }
      if (k >= 1) {
        ctx.lineWidth = 1.1 / k
        for (const l of a.lines) {
          if (l.wire) continue
          ctx.strokeStyle = l.pipe ? '#83d6ff' : '#efffff'
          ctx.beginPath()
          l.points.forEach(([x, , z], i) => (i === 0 ? ctx.moveTo(x, z) : ctx.lineTo(x, z)))
          ctx.stroke()
        }
        ctx.fillStyle = '#fff'
        for (const l of a.lifts ?? []) {
          ctx.fillStyle = l.id === 'mine-grade' ? '#ffc45b' : 'white'
          ctx.fillRect(l.x - 1.3, l.z - 1.3, 2.6, 2.6)
        }
        if (icons && preview === isolated) {
          for (const m of a.machines) {
            const id = iconFor(m)
            const img = id ? icons.get(id) : undefined
            if (!img) continue
            const side = Math.min(46, Math.min(...machines[m.machine].size.slice(0, 2)) * k * 0.86)
            if (side < 17) continue
            ctx.save()
            ctx.translate(m.x, m.z)
            ctx.scale(1 / k, 1 / k)
            ctx.fillStyle = '#fffffff2'
            ctx.beginPath()
            ctx.roundRect(-side / 2, -side / 2, side, side, 0.2 * side)
            ctx.fill()
            ctx.drawImage(img, -0.46 * side, -0.46 * side, 0.92 * side, 0.92 * side)
            ctx.restore()
          }
        }
        if (terminals && k > 1.25) {
          for (const t of terminals) {
            ctx.save()
            ctx.translate(t.x, t.y)
            ctx.scale(1 / k, 1 / k)
            ctx.font = '670 12px Inter, sans-serif'
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            const short = t.item && portName(t.item)
            const label = short && short.length <= 9 && k >= 12 ? short : t.entry ? 'In' : 'Out'
            const wide = Math.max(29, ctx.measureText(label).width + 12)
            ctx.beginPath()
            if (k < 6) ctx.arc(0, 0, Math.min(5, k * 1.8), 0, Math.PI * 2)
            else ctx.roundRect(-wide / 2, -11, wide, 22, 8)
            ctx.fillStyle = t.entry ? '#0d4c9d' : '#913900'
            ctx.fill()
            ctx.strokeStyle = 'white'
            ctx.lineWidth = 1.2
            ctx.stroke()
            if (k >= 6) {
              ctx.fillStyle = 'white'
              ctx.fillText(label, 0, 0)
            }
            ctx.restore()
          }
        }
      }
    }
    if (ghost && pointer?.known) {
      ctx.translate(snap(pointer.x), snap(pointer.y))
      ctx.rotate(Math.PI * 0.5 * turn)
      ctx.strokeStyle = '#0f7264'
      ctx.fillStyle = '#06d9b56b'
      ctx.lineWidth = 2 / k
      ctx.fillRect(-4, -4, 8 * ghost.nx, 8 * ghost.ny)
      ctx.strokeRect(-4, -4, 8 * ghost.nx, 8 * ghost.ny)
    }
    ctx.restore()
  }
}
