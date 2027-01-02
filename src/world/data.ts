import { ventReport } from './exhaust.ts'
import {
  belts,
  byRecipe,
  envelope,
  fmt,
  humanize,
  items,
  machines,
  nameOf,
  primary,
  type Amounts,
} from '../core/catalog.ts'

export type XYZ = [number, number, number]
export type Place = {
  id: string
  type: string
  kind: 'machine' | 'logistics' | 'storage' | 'station' | 'power' | 'vehicle'
  at: XYZ
  actor?: XYZ
  yaw: number
  size: XYZ
  label?: string
  recipe?: string
  clock: number
  boost: number
  paused?: boolean
  running?: boolean
  efficiency?: number
  input?: Amounts
  output?: Amounts
  powerCables?: number
  // Storage and stations: every slot holds a full stack.
  full?: boolean
  // Slots in all, and how many of them are empty.
  slots?: number
  spare?: number
  // The circuit's fuse has tripped.
  tripped?: boolean
}
export type SocketEnd = { id: string; socket: string; at: XYZ; yaw: number; type: string }
export type Wire = { id: string; from: SocketEnd; to: SocketEnd }
export type Path = {
  id: string
  lift?: { input: number; output: number; reversed: boolean }
  kind: 'belt' | 'pipe' | 'rail'
  type: string
  points: XYZ[]
  capacity?: number
  // What lies on the belt in this snapshot.
  items?: Amounts
}
export type TrainStop = {
  id?: string
  station: string
  rule?: string
  seconds?: number
  both?: boolean
  load?: string[]
  unload?: string[]
}
export type Train = {
  id: string
  name: string
  auto: boolean
  vehicles: string[]
  cars: number
  engines: number
  complete: boolean
  stops: TrainStop[]
}
// Everything joined by pipes. Liquids have no direction until they meet a machine.
export type PipeNet = {
  item?: string
  makers: string[]
  users: string[]
  pipes: string[]
  joins?: [string, string][]
}
export type ShellPart = [number, number, number, ...number[]]
export type World = {
  source: 'sample' | 'save' | 'blueprint' | 'design'
  name: string
  // Whose world this is, when a friend shares it.
  shared?: string
  session?: string
  version?: number
  build?: number
  hours?: number
  places: Place[]
  paths: Path[]
  bases: [number, number, number, number, number?][]
  ramps?: [number, number, number, number][]
  // Walls, glass, beams and the like, by type. Each part is where it is, how it is turned
  // as a quaternion, and the length, height and radius where the game stores them.
  shell?: { type: string; parts: ShellPart[] }[]
  wires?: Wire[]
  landmarks?: {
    kind: 'hub' | 'elevator' | 'mam' | 'sink' | 'train' | 'player'
    at: XYZ
    yaw: number
    name?: string
  }[]
  fog?: Uint8Array
  trains?: Train[]
  links: [string, string][]
  nets?: PipeNet[]
  cost?: Amounts
  dimensions?: XYZ
  recipes?: string[]
}
const ATTACHMENTS: [RegExp, string][] = [
  [/SplitterProgrammable/, 'Programmable Splitter'],
  [/SplitterSmart/, 'Smart Splitter'],
  [/Splitter/, 'Splitter'],
  [/MergerPriority/, 'Priority Merger'],
  [/Merger/, 'Merger'],
]
export const nameOfPlace = (p: Place) =>
  p.label ??
  envelope(p.type)?.name ??
  (p.type.includes('ConveyorAttachment') ? ATTACHMENTS.find(([r]) => r.test(p.type))?.[1] : undefined) ??
  humanize(p.type)
export const productOf = (p: Place) =>
  p.recipe && byRecipe.has(p.recipe) ? primary(byRecipe.get(p.recipe)!) : Object.keys(p.output ?? {})[0]
export const nominalRate = (p: Place) => {
  const r = byRecipe.get(p.recipe ?? '')
  return r ? ((r.outputs[primary(r)] * 60) / r.seconds) * (p.clock / 100) * p.boost : undefined
}
export function classify(type: string): Place['kind'] | undefined {
  if (Object.hasOwn(machines, type)) return 'machine'
  if (
    /^(Build_(ConveyorAttachment|PipelineJunction|Splitter|Merger|.*Splitter)|Build_.*Merger)/.test(type)
  )
    return 'logistics'
  if (/^Build_(StorageContainer|PipeStorage|IndustrialTank|CentralStorage|ResourceSink_C)/.test(type))
    return 'storage'
  if (
    /^Build_(TrainStation|TrainPlatformEmpty|TrainDocking|FluidTruckStation|DroneStation|TruckStation|DockingStation|Railroad.*Signal)/.test(
      type,
    )
  )
    return 'station'
  if (
    /^Build_(Generator|PowerPole|PowerStorage|PowerBooster|AlienPowerBuilding|PowerTower|PriorityPowerSwitch|PowerSwitch)/.test(
      type,
    )
  )
    return 'power'
  if (/^BP_(Truck|Tractor|Explorer|Locomotive|FreightWagon|DroneVehicle|DroneTransport)_C$/.test(type))
    return 'vehicle'
}
export function shape(type: string, kind: Place['kind']): XYZ {
  if (envelope(type)) return envelope(type).size as XYZ
  if (/Signal/.test(type)) return [1, 1, 4]
  if (kind === 'logistics') return [4, 4, 2]
  if (kind === 'station') return [16, 16, 8]
  if (kind === 'storage') return [5, 10, 6]
  if (/^Build_PowerPole/.test(type)) return [1, 1, type.includes('Wall') ? 1 : 7]
  if (kind === 'power') return [10, 14, 12]
  return [4, 7, 4]
}
export function lengthOf(path: Path) {
  let n = 0
  for (let i = 1; i < path.points.length; i++) {
    const a = path.points[i],
      b = path.points[i - 1]
    n += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  }
  return n
}
export function summarize(world: World) {
  const counts: Amounts = {},
    contents: Amounts = {},
    recipes: Amounts = {}
  for (const p of world.places) {
    counts[p.type] = (counts[p.type] ?? 0) + 1
    if (p.kind === 'storage')
      for (const [id, n] of Object.entries(p.output ?? {})) contents[id] = (contents[id] ?? 0) + n
    if (p.recipe) recipes[p.recipe] = (recipes[p.recipe] ?? 0) + 1
  }
  const belts = world.paths.filter((l) => l.kind === 'belt')
  const rail = world.paths.filter((l) => l.kind === 'rail')
  return {
    machines: world.places.filter((p) => p.kind === 'machine').length,
    belts: belts.length,
    beltMeters: Math.round(belts.reduce((s, l) => s + lengthOf(l), 0)),
    railMeters: Math.round(rail.reduce((s, l) => s + lengthOf(l), 0)),
    pipes: world.paths.length - belts.length - rail.length,
    foundations: world.bases.length,
    counts,
    contents,
    recipes,
  }
}
export type Finding = {
  code: 'standby' | 'no-recipe' | 'empty' | 'full' | 'power' | 'slow' | 'belt' | 'roof' | 'cause'
  id: string
  reason: string
  evidence: 'observed' | 'possible'
  next: string
  material?: string
  // A cause carries the way back from a machine that waits for it.
  story?: { title: string; steps: { id: string; title: string; text: string }[]; trail: string[] }
}
export function diagnose(world: World, vents = ventReport(world)) {
  const result: Finding[] = []
  const paths = new Map(world.paths.map((p) => [p.id, p]))
  const inbound = new Map<string, string[]>()
  for (const [a, b] of world.links) {
    const list = inbound.get(b) ?? []
    list.push(a)
    inbound.set(b, list)
  }
  for (const p of world.places) {
    if (p.kind !== 'machine') continue
    const flag = (
      code: Finding['code'],
      reason: string,
      next: string,
      material?: string,
      evidence: Finding['evidence'] = 'possible',
    ) => {
      result.push({ code, id: p.id, reason, evidence, next, material })
    }
    const r = byRecipe.get(p.recipe ?? '')
    if (p.paused) {
      flag(
        'standby',
        'Standby is enabled.',
        'Verify this machine should be running before switching it on.',
        undefined,
        'observed',
      )
      continue
    }
    if (!p.recipe && machines[p.type]?.rate === undefined && !p.type.includes('Smasher')) {
      flag(
        'no-recipe',
        'No recipe is configured.',
        'Choose a recipe in the machine.',
        undefined,
        'observed',
      )
      continue
    }
    if (!r) continue
    if (world.source !== 'blueprint' && world.source !== 'design') {
      const full = Object.keys(r.outputs).find(
        (id) => items[id] && !items[id].fluid && (p.output?.[id] ?? 0) >= items[id].stack,
      )
      const missing = Object.keys(r.inputs).find(
        (id) => p.input !== undefined && (p.input[id] ?? 0) < r.inputs[id] - 0.0001,
      )
      if (p.powerCables === 0 && !p.running)
        flag('power', 'No wire observed on the power input.', 'Check the machine’s power connection.')
      else if (full && !p.running)
        flag(
          'full',
          `${nameOf(full)} output looks full.`,
          'Inspect the downstream line, storage or by-product handling.',
          full,
        )
      else if (missing && !p.running)
        flag(
          'empty',
          `Less than one cycle of ${nameOf(missing)} in the input buffer.`,
          'Trace the feed and check the next cycle or live telemetry.',
          missing,
        )
      else if (p.efficiency !== undefined && p.efficiency < 85)
        flag(
          'slow',
          `Recorded productivity was ${fmt(p.efficiency, 1)}%.`,
          'Check incoming rates and output room over several cycles.',
        )
    }
    const solid = Object.keys(r.inputs).filter((id) => !items[id].fluid)
    // Only infer a guaranteed last-mile limit on a single solid input.
    const incoming = (inbound.get(p.id) ?? [])
      .map((id) => paths.get(id))
      .filter((l) => l?.kind === 'belt')
    if (solid.length === 1 && incoming.length === 1 && incoming[0]?.capacity) {
      const need = (((r.inputs[solid[0]] * 60) / r.seconds) * p.clock) / 100
      const maximum = incoming[0].capacity
      if (need > maximum + 0.0001) {
        const tier = belts.findIndex((n) => n >= need - 0.0001)
        flag(
          'belt',
          `${nameOf(solid[0])} demand is ${fmt(need)}/min. The attached belt can carry up to ${maximum}/min.`,
          tier < 0
            ? 'Lower the clock or distribute work across machines.'
            : `Use at least Mk.${tier + 1}, or lower the clock to ${fmt(Math.floor(((p.clock * maximum) / need) * 100 + 0.00001) / 100)}% or less. Verify the upstream supply.`,
          solid[0],
          'observed',
        )
      }
    }
  }
  for (const [id, { blocked }] of vents) {
    if (!blocked) continue
    const [x, y, z] = blocked.at
    result.push({
      id,
      code: 'roof',
      evidence: 'possible',
      reason: `A foundation at Z ${fmt(blocked.deck[2], 1)} m appears above an exhaust outlet near X ${fmt(x, 1)}, Y ${fmt(y, 1)}, Z ${fmt(z, 1)} m.`,
      next: 'Check the outlet in 3D. Move this machine to the open roof or leave that space clear. This is a layout preference.',
    })
  }
  const priority: Record<Finding['code'], number> = {
    belt: 0,
    'no-recipe': 1,
    standby: 2,
    power: 3,
    empty: 4,
    full: 5,
    slow: 6,
    roof: 7,
    cause: 8,
  }
  return result.sort((a, b) => priority[a.code] - priority[b.code])
}
export function neighborhood(
  world: World,
  id: string,
  direction: 'upstream' | 'downstream',
  maxHops = 16,
  maxItems = 200,
) {
  const adj = new Map<string, string[]>()
  for (const pair of world.links) {
    const from = pair[direction === 'upstream' ? 1 : 0],
      to = pair[direction === 'upstream' ? 0 : 1]
    const a = adj.get(from) ?? []
    a.push(to)
    adj.set(from, a)
  }
  const seen = new Set([id]),
    list = [{ id, hops: 0 }]
  let truncated = false
  for (const p of list) {
    if (p.hops >= maxHops) continue
    for (const next of adj.get(p.id) ?? []) {
      if (seen.has(next)) continue
      if (list.length > maxItems) {
        truncated = true
        break
      }
      list.push({ id: next, hops: p.hops + 1 })
      seen.add(next)
    }
  }
  return { ids: list.slice(1), truncated }
}
