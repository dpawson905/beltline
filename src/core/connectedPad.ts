import { machines } from './catalog'
import { ironExpansion } from './ironExpansion'
import { compactIron } from './compactIron'
import { materialRows } from './materialRows'
import type { LayoutGuide } from './guide'
import type { GuideSettings } from './guideConfig'
import type { Arrangement, Route } from './routing'
import type { Cell, Shaft, StackFit } from './stackFit'

// Give the row generator a full tile of depth for the landing strip.
// Turn the whole plan, including socket directions, when the pad is narrow.
function rowsOnPad(active: LayoutGuide, config: GuideSettings, previous?: Arrangement) {
  const width = config.pad!.width * 8,
    depth = config.pad!.depth * 8
  const r = materialRows({ route: previous }, { active, config })
  if (!r || width * depth * r.decks.length > 4200 * 64) return
  const dx = r.decks[0].width,
    dz = r.decks[0].depth + 8
  const rotate = dx > width || dz > depth
  if (rotate && (dz > width || dx > depth)) return
  const north = (z: number) => (z === -3 ? 4 : Math.max(0, z + 8))
  const pos = (x: number, z: number) => (rotate ? { x: dz - north(z), z: x } : { x, z: north(z) })
  const turn = (degrees: number) => (degrees + Number(rotate) * 90) % 360
  for (const d of r.decks) {
    d.width = width
    d.depth = depth
  }
  for (const m of r.machines) Object.assign(m, pos(m.x, m.z), { yaw: turn(m.yaw) })
  for (const f of r.fittings) Object.assign(f, pos(f.x, f.z), { heading: turn(f.heading) })
  for (const l of r.lifts)
    Object.assign(l, pos(l.x, l.z), { input: turn(l.input), output: turn(l.output) })
  for (const l of r.runs)
    l.points = l.points.map(([u, y, v]) => {
      const { x, z } = pos(u, v)
      return [x, y, z]
    })
  r.notes[0] =
    'Bring inputs to the ' +
    (rotate ? 'east' : 'north') +
    ' edge. Split feeds along each row and merge the outputs.'
  return { mode: 'rows' as const, route: r }
}

// Cut openings only on levels actually crossed by a shaft, including
// the upper landing. Keep every machine supported on continuous slab.
function openings(r: Route) {
  const holes: StackFit['holes'] = r.decks.map(() => [])
  const shafts: Shaft[] = []
  for (const l of r.lifts) {
    if (l.bridge) continue
    const incoming = r.runs.find((line) => line.to === l.id)
    if (!incoming) return
    const [landingX, , landingZ] = incoming.points.at(-2)!
    shafts.push({ x: l.x, z: l.z, input: l.input, output: l.output, landingX, landingZ })
    for (let i = Math.min(l.fromFloor, l.toFloor); i < Math.max(l.fromFloor, l.toFloor); i++) {
      for (const sx of [-1.1, 1.1])
        for (const sz of [-1.1, 1.1]) {
          const x = Math.floor((l.x + sx) / 8) * 8 + 4,
            z = Math.floor((l.z + sz) / 8) * 8 + 4
          if (!holes[i].some((t) => t.x === x && t.z === z)) holes[i].push({ x, z })
        }
    }
  }
  for (const m of r.machines) {
    const [w, d] = machines[m.type].size
    const [x, z] = m.yaw % 180 === 0 ? [d / 2, w / 2] : [w / 2, d / 2]
    if (holes[m.floor - 1].some((h) => Math.abs(m.x - h.x) < x + 4 && Math.abs(m.z - h.z) < z + 4))
      return
  }
  for (const [i, d] of r.decks.entries()) d.holes = holes[i]
  return { holes, shafts }
}

// A shipment can share a shaft with other destinations or split across
// two parallel lines. Follow the real ports before naming lifts in a step.
function labelShafts(r: Route, a: LayoutGuide) {
  const block = new Map(r.machines.map((m) => [m.id, m.blockId!]))
  const shafts = r.lifts.filter((l) => !l.bridge)
  const references = new Map<string, number>()
  for (const l of a.flows)
    if (l.rise) {
      const upstream = new Set([
        l.from,
        ...r.machines.filter((m) => block.get(m.id) === l.from).map((m) => m.id),
      ])
      const downstream = new Set([
        l.to,
        ...r.machines.filter((m) => block.get(m.id) === l.to).map((m) => m.id),
      ])
      const links = r.runs.filter((t) => t.item === l.item)
      for (const id of upstream)
        for (const link of links) if (link.from === id && !block.has(link.to)) upstream.add(link.to)
      for (const id of downstream)
        for (const link of links) if (link.to === id && !block.has(link.from)) downstream.add(link.from)
      const path = shafts.filter((t) => upstream.has(t.id) && downstream.has(t.id))
      if (path.length) {
        // Parallel drops stay separate from sequential legs of one trip.
        const order = Math.sign(l.rise)
        path.sort((a, b) => order * (a.fromFloor - b.fromFloor))
        const ids = path.map((t) => 'L' + (r.lifts.indexOf(t) + 1))
        if (path.length > 1 && path.slice(1).every((t, i) => t.fromFloor === path[i].toFloor))
          l.stagedLifts = true
        l.liftKeys = ids
        ids.forEach((key) => references.set(key, (references.get(key) ?? 0) + 1))
      }
    }
  for (const l of a.flows) if (l.liftKeys?.some((key) => references.get(key)! > 1)) l.sharedLift = true
}

export function connectedPad(
  base: LayoutGuide,
  c: GuideSettings,
  previous: Arrangement | undefined,
  rebuild: (cells: Cell[]) => LayoutGuide,
) {
  if (!c.pad || c.localBelts === false || base.count > 250) return
  const connected =
    compactIron(base, c, previous) ?? ironExpansion(base, c, previous) ?? rowsOnPad(base, c, previous)
  if (!connected) return
  const r = connected.route
  const fit = openings(r)
  if (!fit) return
  const { width, depth } = r.decks[0]
  const index = new Map(base.blocks.map((b) => [b.id, b]))
  const cells: Cell[] = []
  for (const m of r.machines) {
    const owner = index.get(m.blockId!)
    if (!owner) return
    const step = owner.steps.findIndex((t) => t.item === m.item && t.machine === m.type)
    if (step < 0) return
    const [w, d] = machines[m.type].size
    cells.push({ ...m, step, owner, w, d, blockId: owner.id })
  }
  const layout = rebuild(cells)
  if (
    layout.floors !== r.decks.length ||
    layout.floorHeights.some((y, i) => Math.abs(y - r.decks[i].y) > 0.001)
  )
    return
  const used = new Map<string, number>()
  r.machines.forEach((m, i) => {
    m.blockId = cells[i].blockId
    used.set(m.blockId, (used.get(m.blockId) ?? 0) + 1)
  })
  if (layout.blocks.some((b) => b.region !== 'source' && b.count * b.repeat !== used.get(b.id))) return
  labelShafts(r, layout)
  const roofCount = cells.filter((m) => m.owner.roof).length
  const area = width * depth,
    tiles = (area * layout.floors) / 64 - fit.holes.flat().length
  r.footprint = area
  r.tiles = tiles
  r.notes.push(
    'Keep the marked shaft tiles open. Add power and supports, then check belt bends in game.',
  )
  return {
    ...layout,
    area,
    tiles,
    fit: { width, depth, ...fit, roofCount, machines: r.machines, connected },
  }
}
