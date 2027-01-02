import { Parser } from '@etothepii/satisfactory-file-parser/build/parser/parser.js'
import { BlueprintHeader } from '@etothepii/satisfactory-file-parser/build/parser/satisfactory/blueprint/blueprint-header.js'
import { BlueprintReader } from '@etothepii/satisfactory-file-parser/build/parser/satisfactory/blueprint/blueprint-reader.js'
import type { SaveObject } from '@etothepii/satisfactory-file-parser/build/parser/satisfactory/types/objects/SaveObject.js'
import { belts, byRecipe, items, envelope, type Amounts } from '../core/catalog.ts'
import {
  classify,
  shape,
  type Place,
  type World,
  type XYZ,
  type Path,
  type PipeNet,
  type ShellPart,
  type SocketEnd,
  type Train,
  type TrainStop,
} from './data.ts'

export const MAX_BYTES = 96 * 1024 * 1024
type Vector = { x: number; y: number; z: number }
type Transform = { translation: Vector; rotation: Vector & { w: number } }
type Ref = { pathName?: string }
type Property = { value?: unknown; values?: unknown[]; flags?: number }
// v4.1.2 of the file reader compares (flags & 0x10) to 1, so it loses
// true values in complete UE property tags. Earlier saves use a separate bool.
export const flagValue = (field?: Property) =>
  typeof field?.flags === 'number' ? (field.flags & 0x10) !== 0 : field?.value === true
const textValue = (prop?: Property) => {
  const v =
    typeof prop?.value === 'string'
      ? prop.value
      : (prop?.value as { value?: unknown } | undefined)?.value
  return typeof v === 'string' ? v.slice(0, 120) : undefined
}
type Properties = Record<string, Property>
type Dynamic = { properties: Properties }
type Actor = SaveObject & { type: string; transform?: Transform; parentEntityName?: string }
const idOf = (path?: string) => path?.split('.').at(-1) ?? ''
const ref = (p?: Property) => (p?.value as Ref | undefined)?.pathName
const asNumber = (p?: Property, fallback = 0) =>
  typeof p?.value === 'number' && Number.isFinite(p.value) ? p.value : fallback
export const placeId = (name: string) => name.replace(/^.*PersistentLevel\./, '')
const inMeters = (v: Vector): XYZ => [v.x / 100, v.y / 100, v.z / 100]
const yaw = ({ x, y, z, w }: Transform['rotation']) =>
  Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))
function stock(component?: Actor) {
  const result: Amounts = {}
  const stacks = component?.properties.mInventoryStacks as Property | undefined
  if (!stacks?.values) return undefined
  for (const stack of stacks.values as Dynamic[]) {
    const data = stack?.properties
    if (!data) continue
    const item = data.Item?.value as { itemReference?: Ref } | undefined
    const id = idOf(item?.itemReference?.pathName)
    if (!id || !Object.hasOwn(items, id)) continue
    const count = asNumber(data.NumItems)
    if (count > 0) result[id] = (result[id] ?? 0) + count / (items[id].fluid ? 1000 : 1)
  }
  return result
}
// How much room is left, counting slots that are half used.
function space(component?: Actor): Pick<Place, 'full' | 'slots' | 'spare'> {
  const slots = (component?.properties.mInventoryStacks as Property | undefined)?.values as
    Dynamic[] | undefined
  if (!slots?.length) return {}
  let spare = 0,
    full = true
  for (const slot of slots) {
    const item = slot?.properties?.Item?.value as { itemReference?: Ref } | undefined
    const info = items[idOf(item?.itemReference?.pathName)],
      count = asNumber(slot?.properties?.NumItems)
    if (!count) spare++
    if (!info || count < info.stack * (info.fluid ? 1000 : 1)) full = false
  }
  return { full, spare, slots: slots.length }
}
type Chain = {
  beltsInChain?: { beltRef?: Ref; startsAtLength: number; endsAtLength: number }[]
  items?: { item?: { itemReference?: Ref }; position: number }[]
}
// What a building is made of around its machines. Whole foundations are kept as bases.
const SHELL = /^Build_.*(Wall|Glass|Beam|Found|AsphaltRound|Ramp|Stair|Railing)/,
  NO_SHELL = /^Build_(PowerPole|Conveyor|Pipe)|Passthrough/,
  WHOLE = /Build_.*Foundation.*8x/i,
  SMALL = /8x[124]x/
const isShell = (type: string) =>
  SHELL.test(type) && !NO_SHELL.test(type) && (!WHOLE.test(type) || SMALL.test(type))
function curve(data: Properties, origin: XYZ, rotation: number) {
  const points: XYZ[] = []
  const transform = (q: Vector): XYZ => [
    origin[0] + (q.x * Math.cos(rotation) - q.y * Math.sin(rotation)) / 100,
    origin[1] + (q.x * Math.sin(rotation) + q.y * Math.cos(rotation)) / 100,
    origin[2] + q.z / 100,
  ]
  const segments = (data.mSplineData?.values ?? []) as Dynamic[]
  let last: Vector | undefined, out: Vector | undefined
  for (const segment of segments) {
    const q = segment.properties
    const pos = q?.Location?.value as Vector | undefined
    if (!pos) continue
    const into = q.ArriveTangent?.value as Vector | undefined
    if (last && into && out) {
      // Spline points are local to the actor. Interpolate cubic Hermite tangents.
      const a = last,
        tangent = out
      for (let i = 1; i <= 4; i++) {
        const t = i / 5
        const at = (k: keyof Vector) =>
          (2 * t - 3) * t * t * (a[k] - pos[k]) +
          a[k] +
          t * (1 - t) * ((1 - t) * tangent[k] - t * into[k])
        points.push(transform({ x: at('x'), y: at('y'), z: at('z') }))
      }
    }
    points.push(transform(pos))
    last = pos
    out = q.LeaveTangent?.value as Vector | undefined
  }
  const lift = (data.mTopTransform?.value as Dynamic | undefined)?.properties.Translation?.value as
    Vector | undefined
  if (lift) points.push(origin, transform(lift))
  return points.filter((point) => point.every(Number.isFinite))
}

export function extract(world: World, objects: SaveObject[]) {
  const lookup = new Map<string, Actor>()
  const stationNames = new Map<string, string>()
  const stations = new Map<string, { name?: string; id: string }>()
  const trains: Actor[] = [],
    schedules = new Map<string, Actor>(),
    cars = new Map<string, Actor>()
  const links = new Map<string, Set<string>>()
  const ids = new Set<string>()
  const sockets = new Map<string, Omit<SocketEnd, 'socket'>>()
  const nets = new Map<number, PipeNet>(),
    netOf = (id: number) => {
      let net = nets.get(id)
      if (!net) nets.set(id, (net = { makers: [], users: [], pipes: [], joins: [] }))
      return net
    }
  const cargo = new Map<string, Amounts>(),
    tripped = new Set<string>()
  const wires: { id: string; source: string; target: string }[] = []
  function addBase(t: Transform, type: string) {
    const height = Number(type.match(/8x(?:8x)?(1|2|4)_/i)?.[1] ?? 1)
    const [x, y, z] = inMeters(t.translation)
    if ([x, y, z].every(Number.isFinite)) world.bases.push([x, y, z, yaw(t.rotation), height])
  }
  const shell = new Map<string, ShellPart[]>()
  function addPart(type: string, { translation, rotation: q }: Transform, sizes: number[]) {
    const row: ShellPart = [...inMeters(translation), q.x, q.y, q.z, q.w, ...sizes.map((n) => n / 100)]
    if (!row.every(Number.isFinite)) return
    const list = shell.get(type)
    if (list) list.push(row)
    else shell.set(type, [row])
  }
  for (const o of objects as Actor[]) {
    if (o.type === 'SaveComponent') {
      lookup.set(o.instanceName, o)
      const p = o.properties as Properties
      const other = ref(p.mConnectedComponent)
      if (other && o.parentEntityName) {
        const from = placeId(o.parentEntityName),
          to = placeId(other.slice(0, other.lastIndexOf('.')))
        const dir = (p.mDirection?.value as { value?: string } | undefined)?.value
        const port = idOf(o.instanceName)
        const output = dir ? dir.endsWith('FCD_OUTPUT') : /Output|ConveyorAny1/i.test(port)
        if (output && to !== from) {
          const list = links.get(from) ?? new Set()
          list.add(to)
          links.set(from, list)
        }
      }
      const net = asNumber(p.mPipeNetworkID)
      if (net > 0 && o.parentEntityName) {
        const owner = placeId(o.parentEntityName),
          port = idOf(o.instanceName)
        const { makers, users, pipes, joins } = netOf(net)
        if (other) joins!.push([owner, placeId(other.slice(0, other.lastIndexOf('.')))])
        // Pumps and wells only give. Generators only take.
        if (/^PipeOutput/.test(port) || (/^FGPipe/.test(port) && /Pump|Well|Extractor/.test(owner)))
          makers.push(owner)
        else if (/^PipeInput/.test(port) || /^FGPipe/.test(port)) users.push(owner)
        else if (/^Build_Pipeline(MK2)?_C/i.test(owner) && !pipes.includes(owner)) pipes.push(owner)
      }
    }
    if (o.typePath.endsWith('.FGPipeNetwork')) {
      const p = o.properties as Properties
      const item = idOf(ref(p.mFluidDescriptor))
      if (item) netOf(asNumber(p.mPipeNetworkID)).item = item
    }
    if (o.typePath.endsWith('.FGPowerCircuit')) {
      const p = o.properties as Properties
      if (flagValue(p.mIsFuseTriggered))
        for (const c of (p.mComponents?.values ?? []) as Ref[])
          if (c?.pathName) tripped.add(placeId(c.pathName.slice(0, c.pathName.lastIndexOf('.'))))
    }
    if (o.typePath.includes('.FGConveyorChainActor')) {
      const { beltsInChain = [], items: load = [] } = (o.specialProperties ?? {}) as Chain
      for (const b of beltsInChain) {
        const held: Amounts = {}
        for (const { item, position } of load) {
          if (position < b.startsAtLength || position >= b.endsAtLength) continue
          const id = idOf(item?.itemReference?.pathName)
          if (Object.hasOwn(items, id)) held[id] = (held[id] ?? 0) + 1
        }
        if (b.beltRef?.pathName) cargo.set(placeId(b.beltRef.pathName), held)
      }
    }
    if (o.typePath.endsWith('.BP_Train_C')) trains.push(o)
    if (o.typePath.endsWith('.FGRailroadTimeTable')) schedules.set(o.instanceName, o)
    if (/\.BP_(Locomotive|FreightWagon)_C$/.test(o.typePath)) cars.set(o.instanceName, o)
    if (o.typePath.endsWith('.FGTrainStationIdentifier')) {
      const p = o.properties as Properties
      const station = ref(p.mStation)
      const name = textValue(p.mStationName)
      if (station) {
        stations.set(o.instanceName, { name, id: placeId(station) })
        if (name) stationNames.set(station, name)
      }
    }
    if (o.typePath.endsWith('.FGLightweightBuildableSubsystem')) {
      const special = o.specialProperties as {
        buildables?: {
          typeReference: Ref
          instances: { transform: Transform; instanceSpecificData?: Partial<Dynamic> }[]
        }[]
      }
      for (const b of special.buildables ?? []) {
        if (/Build_.*Foundation.*8x/i.test(idOf(b.typeReference.pathName))) {
          for (const entry of b.instances) addBase(entry.transform, idOf(b.typeReference.pathName))
        } else if (/^Build_(Ramp|Stair).*_8x/i.test(idOf(b.typeReference.pathName)))
          for (const { transform: t } of b.instances) {
            const [x, y, z] = inMeters(t.translation)
            if ([x, y, z].every(Number.isFinite)) (world.ramps ??= []).push([x, y, z, yaw(t.rotation)])
          }
        const type = idOf(b.typeReference.pathName)
        if (isShell(type))
          for (const { transform, instanceSpecificData } of b.instances)
            addPart(type, transform, [asNumber(instanceSpecificData?.properties?.BeamLength), 0, 0])
      }
    }
    if (o.typePath.endsWith('.FGMapManager')) {
      const bytes = (o.properties.mFogOfWarRawData as Property | undefined)?.values
      if (bytes) {
        const n = Math.sqrt(bytes.length / 4)
        if (Number.isInteger(n) && n > 0 && n <= 4096) {
          // Red component of the saved BGRA texture stores exploration height.
          const mask = new Uint8Array(n * n)
          for (let i = 0; i < mask.length; i++) mask[i] = Number(bytes[4 * i + 2])
          world.fog = mask
        }
      }
    }
    if (o.typePath.includes('RecipeManager')) {
      const available = (o.properties.mAvailableRecipes as Property | undefined)?.values as
        Ref[] | undefined
      if (available)
        world.recipes = available.map((x) => idOf(x.pathName)).filter((k) => byRecipe.has(k))
    }
  }
  for (const o of objects as Actor[]) {
    if (o.type !== 'SaveEntity' || !o.transform) continue
    const data = o.properties as Properties
    const type = idOf(o.typePath)
    if (isShell(type))
      addPart(type, o.transform, [asNumber(data.Length), asNumber(data.Height), asNumber(data.Radius)])
    if (/^Build_.*Foundation.*8x/i.test(type)) {
      addBase(o.transform, type)
      continue
    }
    const id = placeId(o.instanceName),
      at = inMeters(o.transform.translation)
    const angle = yaw(o.transform.rotation)
    if (!at.every(Number.isFinite) || !Number.isFinite(angle)) continue
    if (type === 'Build_PowerLine_C') {
      const ends = o.specialProperties as { source?: Ref; target?: Ref } | undefined
      const source = ends?.source?.pathName,
        target = ends?.target?.pathName
      if (source && target) wires.push({ id, source, target })
      continue
    }
    const kind: Path['kind'] | undefined = /^Build_(ConveyorBelt|ConveyorLift)/i.test(type)
      ? 'belt'
      : /^Build_RailroadTrack/.test(type)
        ? 'rail'
        : /^Build_Pipeline(MK2|_)/i.test(type)
          ? 'pipe'
          : undefined
    if (kind) {
      const points = curve(data, at, angle)
      if (points.length > 1) {
        const tier = Number(type.match(/Mk(\d)/i)?.[1])
        const rot = (data.mTopTransform?.value as Dynamic | undefined)?.properties?.Rotation?.value as
          Transform['rotation'] | undefined
        const lift = type.includes('ConveyorLift')
          ? {
              input: (angle * 180) / Math.PI + 180,
              output: ((angle + (rot ? yaw(rot) || 0 : 0)) * 180) / Math.PI,
              reversed: flagValue(data.mIsReversed),
            }
          : undefined
        world.paths.push({
          id,
          type,
          kind,
          points,
          lift,
          items: cargo.get(id),
          capacity:
            kind === 'belt' ? belts[tier - 1] : kind === 'pipe' ? (tier === 2 ? 600 : 300) : undefined,
        })
        ids.add(id)
      }
      continue
    }
    sockets.set(o.instanceName, { at: [...at], type, id, yaw: angle })
    const mark = landmarks[type]
    if (mark) (world.landmarks ??= []).push({ kind: mark, at: [...at], yaw: angle })
    const role = classify(type)
    if (!role) continue
    const get = (name: string, prop: string) =>
      lookup.get(ref(data[prop]) ?? o.instanceName + '.' + name)
    const p: Place = {
      id,
      type,
      at,
      yaw: angle,
      kind: role,
      size: shape(type, role),
      label: stationNames.get(o.instanceName),
      clock: 100 * asNumber(data.mCurrentPotential, asNumber(data.mPendingPotential, 1)),
      boost: asNumber(data.mCurrentProductionBoost, 1),
    }
    if (role === 'machine') {
      const recipe = idOf(ref(data.mCurrentRecipe))
      if (recipe) p.recipe = recipe
      p.paused = flagValue(data.mIsProductionPaused)
      p.running = flagValue(data.mIsProducing)
      const time = asNumber(data.mLastProductivityMeasurementDuration)
      if (time > 0)
        p.efficiency = Math.min(
          100,
          Math.max(0, (100 * asNumber(data.mLastProductivityMeasurementProduceDuration)) / time),
        )
      p.input = stock(get('InputInventory', 'mInputInventory'))
      p.output = stock(get('OutputInventory', 'mOutputInventory'))
      const power =
        lookup.get(o.instanceName + '.PowerInput') ?? lookup.get(o.instanceName + '.PowerConnection')
      if (power) p.powerCables = (power.properties.mWires as Property | undefined)?.values?.length ?? 0
    }
    if (role === 'power' && type.startsWith('Build_Generator')) {
      p.running = flagValue(data.mIsProducing)
      const time = asNumber(data.mLastProductivityMeasurementDuration)
      if (time > 0)
        p.efficiency = Math.min(
          100,
          (100 * asNumber(data.mLastProductivityMeasurementProduceDuration)) / time,
        )
      p.input = stock(get('FuelInventory', 'mFuelInventory'))
    }
    if (tripped.has(id)) p.tripped = true
    const info = envelope(type)
    if (info) {
      const [u, v] = info.center
      if (u || v) {
        p.actor = [...at]
        at[0] += u * Math.cos(angle) - v * Math.sin(angle)
        at[1] += u * Math.sin(angle) + v * Math.cos(angle)
      }
    }
    if (role === 'storage' || role === 'station') {
      const held = get('StorageInventory', 'mStorageInventory') ?? get('Inventory', 'mInventory')
      p.output = stock(held)
      // A sink always has room.
      if (!type.includes('ResourceSink')) Object.assign(p, space(held))
    }
    ids.add(id)
    world.places.push(p)
  }
  if (wires.length) {
    const end = (name: string) => {
      const i = name.lastIndexOf('.')
      const actor = sockets.get(name.slice(0, i))
      if (actor) return { ...actor, socket: name.slice(i + 1) }
    }
    world.wires = wires.flatMap(({ id, source, target }) => {
      const from = end(source),
        to = end(target)
      return from && to ? [{ id, from, to }] : []
    })
  }
  const counts = new Map<string, number>()
  for (const wire of world.wires ?? [])
    for (const terminal of [wire.from, wire.to])
      counts.set(terminal.id, (counts.get(terminal.id) ?? 0) + 1)
  for (const p of world.places)
    if (counts.has(p.id)) p.powerCables = Math.max(p.powerCables ?? 0, counts.get(p.id)!)
  const pioneers = (world.landmarks ?? []).filter((m) => m.kind === 'player')
  if (pioneers.length > 1) pioneers.forEach((m, i) => (m.name = 'Player ' + (i + 1)))
  if (trains.length)
    world.trains = trains.map((t, i): Train => {
      const p = t.properties as Properties
      const schedule = schedules.get(ref(p.TimeTable) ?? '')
      const table = schedule?.properties.mStops as Property | undefined
      const stops = ((table?.values ?? []) as Dynamic[]).map(({ properties: s }): TrainStop => {
        const entry = stations.get(ref(s?.Station) ?? '')
        const rules = (s?.DockingRuleSet?.value as Dynamic | undefined)?.properties
        const filter = (p?: Property) =>
          (p?.values as Ref[] | undefined)?.map((r) => idOf(r.pathName)).filter(Boolean)
        return {
          id: entry?.id,
          station: entry?.name || entry?.id || 'Unknown station',
          rule: textValue(rules?.DockingDefinition)?.split('::').at(-1)?.replace(/^TDD_/, ''),
          seconds: rules?.DockForDuration ? asNumber(rules.DockForDuration) : undefined,
          both: flagValue(rules?.IsDurationAndRule),
          load: filter(rules?.LoadFilterDescriptors),
          unload: filter(rules?.UnloadFilterDescriptors),
        }
      })
      const vehicles = new Set<string>()
      let current = ref(p.FirstVehicle),
        engines = 0,
        complete = false
      const last = ref(p.LastVehicle)
      while (current && cars.has(current) && !vehicles.has(current)) {
        vehicles.add(current)
        const v = cars.get(current)!
        if (v.typePath.endsWith('.BP_Locomotive_C')) engines++
        if (current === last) {
          complete = true
          break
        }
        current = (v.specialProperties as { vehicleBehind?: Ref })?.vehicleBehind?.pathName
      }
      const name = textValue(p.mTrainName) || 'Train ' + (i + 1)
      const front = cars.get(ref(p.FirstVehicle) ?? '')?.transform
      if (front)
        (world.landmarks ??= []).push({
          kind: 'train',
          at: inMeters(front.translation),
          yaw: yaw(front.rotation),
          name,
        })
      return {
        id: placeId(t.instanceName),
        name,
        auto: flagValue(p.mIsSelfDrivingEnabled),
        vehicles: [...vehicles].map(placeId),
        cars: vehicles.size - engines,
        engines,
        complete,
        stops,
      }
    })
  if (shell.size) world.shell = [...shell].map(([type, parts]) => ({ type, parts }))
  for (const [a, list] of links)
    if (ids.has(a)) for (const b of list) if (ids.has(b)) world.links.push([a, b])
  if (nets.size)
    world.nets = [...nets.values()]
      .map((n) => ({
        ...n,
        makers: n.makers.filter((id) => ids.has(id)),
        users: n.users.filter((id) => ids.has(id)),
      }))
      .filter((n) => n.makers.length + n.users.length > 0)
  return world
}
const landmarks: Record<string, NonNullable<World['landmarks']>[number]['kind']> = {
  Build_TradingPost_C: 'hub',
  Build_SpaceElevator_C: 'elevator',
  Build_Mam_C: 'mam',
  Build_ResourceSink_C: 'sink',
  Char_Player_C: 'player',
}

export function parseFile(
  filename: string,
  bytes: ArrayBuffer,
  onProgress?: (percent: number) => void,
): World {
  const blueprint = filename.toLowerCase().endsWith('.sbp')
  if (!blueprint && !filename.toLowerCase().endsWith('.sav'))
    throw new Error('Choose a .sav save or .sbp blueprint.')
  if (bytes.byteLength < 32 || bytes.byteLength > MAX_BYTES)
    throw new Error('Choose a valid save or blueprint under 96 MB.')
  const name = filename.slice(0, -4)
  const base: World = {
    name,
    source: blueprint ? 'blueprint' : 'save',
    places: [],
    paths: [],
    bases: [],
    links: [],
  }
  if (blueprint) {
    const reader = new BlueprintReader(bytes)
    reader.context.throwErrors = true
    const header = BlueprintHeader.Parse(reader)
    reader.inflateChunks()
    const objects = BlueprintReader.ParseObjects(reader)
    const d = header.designerDimension
    const cost: Amounts = {}
    for (const [ref, n] of header.itemCosts ?? []) {
      const item = idOf(ref.pathName)
      cost[item] = (cost[item] ?? 0) + n
    }
    return extract(
      {
        ...base,
        version: header.saveVersion,
        build: header.buildVersion,
        cost,
        dimensions: d ? [d.x * 8, d.y * 8, d.z * 8] : undefined,
      },
      objects,
    )
  }
  const save = Parser.ParseSave(filename, bytes, { throwErrors: true, onProgressCallback: onProgress })
  const h = save.header
  return extract(
    {
      ...base,
      session: typeof h.sessionName === 'string' ? h.sessionName : undefined,
      version: h.saveVersion,
      build: h.buildVersion,
      hours: h.playDurationSeconds / 3600,
    },
    Object.values(save.levels).flatMap((l) => l.objects),
  )
}
