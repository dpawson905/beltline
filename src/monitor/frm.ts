import { byRecipe, type Amounts, fmt, items, machines, nameOf, primary } from '../core/catalog'
import { milestones } from '../core/milestones'
import type { Goal } from '../core/goals'
import type { Supply } from '../core/supplies'
import { shape, type World } from '../world/data'
import { INITIAL, MAX_RATE, MIN_RATE, type Project } from '../core/project'

export type MachineState =
  | 'Running'
  | 'Idle'
  | 'Paused'
  | 'No power'
  | 'No recipe'
  | 'Fuse tripped'
  | 'Starved'
  | 'Backed up'
  | 'Unknown'
export type LiveMachine = {
  id: string
  name: string
  machine: string
  recipe: string
  recipeId: string
  producing: boolean
  efficiency: number | null
  status: MachineState
  reason: string
  rate: number
  target: number
  item: string
  power: number
  clock: number
  location?: [number, number, number]
  circuit?: number
  inputs?: Amounts
  outputs?: Amounts
}
export type Circuit = {
  id: number
  load: number
  capacity: number
  max: number
  tripped: boolean
  production: number
}
export type Train = {
  id: string
  name: string
  speed: number
  station: string
  state: string
  mass: number
  capacity: number
  stops: string[]
  location?: [number, number, number]
}
export type Snapshot = {
  time: number
  machines: LiveMachine[]
  circuits: Circuit[]
  trains: Train[]
  trainError?: string
  sample?: boolean
}

type Row = Record<string, unknown>
const rec = (o: unknown): Row => (typeof o === 'object' && o !== null ? (o as Row) : {})
function records(data: unknown): Row[] {
  return Array.isArray(data) ? data.map(rec) : []
}
function value(v: unknown, def = 0) {
  return v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? def : Number(v)
}
const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 155) : '')
const asClass = (raw: unknown) => str(raw).split('.').pop()!.replace(/['"]$/, '')
export const running = (m: LiveMachine) => m.status === 'Running'
const place = (v: unknown): [number, number, number] | undefined => {
  const loc = rec(v)
  const x = loc.x ?? loc.X
  return x == null
    ? undefined
    : [value(x) / 100, value(loc.y ?? loc.Y) / 100, value(loc.z ?? loc.Z) / 100]
}
// Liquids come in liters when the tank size says so, and in m³ otherwise.
function stocked(list: unknown): Amounts | undefined {
  if (!Array.isArray(list)) return undefined
  const sum: Amounts = {}
  for (const r of records(list)) {
    const id = asClass(r.ClassName)
    if (!items[id]) continue
    const liters = items[id].fluid && value(r.MaxAmount) >= 1000
    sum[id] = (sum[id] ?? 0) + value(r.Amount) / (liters ? 1000 : 1)
  }
  return sum
}
const union = (a: Row, b: Row) =>
  a.ClassName && b.ClassName ? a.ClassName === b.ClassName : a.Name === b.Name

function state(row: Row, power: Row): [MachineState, string] {
  if (power.FuseTriggered === true)
    return [
      'Fuse tripped',
      'The circuit reports a tripped fuse. Restore sufficient generation before resetting it in game.',
    ]
  if (row.IsPaused === true)
    return ['Paused', 'Standby is enabled. Check whether this machine should be part of the line.']
  if (row.IsConfigured === false) return ['No recipe', 'Select a recipe for the machine.']
  if (row.IsProducing === true)
    return ['Running', 'The machine was producing when the monitor last sampled it.']
  if (value(power.CircuitGroupID) === -1 || value(power.CircuitID) === -1)
    return ['No power', 'No connected power circuit was reported. Check the power cable.']
  const blocked = records(row.OutputInventory).find(
    (o) => value(o.MaxAmount) > 0 && value(o.Amount) >= value(o.MaxAmount),
  )
  if (blocked)
    return [
      'Backed up',
      `The ${str(blocked.Name) || 'output'} buffer is full. Check downstream storage and transport.`,
    ]
  const empty = records(row.InputInventory).find(
    (o) => value(o.Amount) <= 0 && records(row.ingredients).some((i) => union(i, o)),
  )
  if (empty)
    return [
      'Starved',
      `The input buffer for ${str(empty.Name) || 'an ingredient'} is empty. Check the upstream feed.`,
    ]
  if (row.IsProducing === false)
    return [
      'Idle',
      'No active cycle in this sample. Check inventories and the next reading before changing the line.',
    ]
  return ['Unknown', 'The monitor did not report a production state.']
}
export function liveMachine(row: Row, index = 0): LiveMachine {
  const power = rec(row.PowerInfo)
  const [status, reason] = state(row, power)
  const output = records(row.production)[0] ?? {}
  const current = value(output.CurrentProd),
    target = value(output.MaxProd)
  const recipeId = asClass(row.RecipeClassName)
  const r = byRecipe.get(recipeId)
  const item = asClass(output.ClassName) || (r ? primary(r) : '')
  const machine = asClass(row.ClassName)
  const efficiency =
    target > 0 && output.CurrentProd != null
      ? (100 * current) / target
      : output.ProdPercent != null
        ? value(output.ProdPercent)
        : null
  return {
    id: str(row.ID) || machine + '-' + index,
    name: str(row.Name) || nameOf(machine),
    machine,
    recipe: str(row.Recipe) || str(output.Name) || (r ? r.name : 'Unassigned'),
    recipeId,
    status,
    reason,
    producing: status === 'Running',
    rate: current,
    target,
    item,
    efficiency,
    power: value(power.PowerConsumed),
    clock: value(row.ManuSpeed, 100),
    circuit: power.CircuitGroupID == null ? undefined : value(power.CircuitGroupID),
    location: place(row.location),
    inputs: stocked(row.InputInventory),
    outputs: stocked(row.OutputInventory),
  }
}
export function parseLive(factory: unknown, power: unknown, trains?: unknown): Snapshot {
  if (!Array.isArray(factory) || !Array.isArray(power))
    throw new Error('Expected arrays of machines and circuits from Ficsit Remote Monitoring.')
  const rows = records(factory)
  if (
    rows.some((r) => !(r.Name || r.ClassName || r.ID)) ||
    records(power).some((r) => r.PowerCapacity == null && r.PowerConsumed == null)
  )
    throw new Error('Unexpected response from Ficsit Remote Monitoring. Check the server address.')
  return {
    time: Date.now(),
    machines: rows.map(liveMachine),
    circuits: records(power).map((r, i) => ({
      id: value(r.CircuitGroupID, i),
      load: value(r.PowerConsumed),
      capacity: value(r.PowerCapacity),
      max: value(r.PowerMaxConsumed),
      production: value(r.PowerProduction),
      tripped: r.FuseTriggered === true,
    })),
    trains: records(trains).map((r, i) => ({
      id: str(r.ID) || String(i),
      name: str(r.Name) || 'Train ' + (i + 1),
      speed: value(r.ForwardSpeed),
      state:
        r.Derailed === true
          ? 'Derailed'
          : r.SelfDriving && r.SelfDriving !== 'SDLE_NoError'
            ? str(r.SelfDriving).replace(/^SDLE_/, '')
            : str(r.Status) || 'Unknown',
      station: str(r.TrainStation),
      mass: value(r.PayloadMass),
      capacity: value(r.MaxPayloadMass),
      stops: records(r.TimeTable)
        .map((t) => str(t.StationName))
        .filter(Boolean),
      location: place(r.location),
    })),
  }
}
export function monitorOrigin(value: string) {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error('Enter a server address such as http://localhost:8080.')
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error('Use the HTTP or HTTPS server origin and port only.')
  return url.origin
}
type Endpoint =
  | 'getExtractor'
  | 'getGenerators'
  | 'getStorageInv'
  | 'getFactory'
  | 'getPower'
  | 'getTrains'
  | 'getPlayer'
  | 'getWorldInv'
  | 'getCloudInv'
  | 'getSchematics'
// FRM 1.5.6 can crash the game when a client drops the connection while it is
// sending. Ask for one thing at a time and let a started response finish, even
// after disconnecting. The long timeout only covers a server that has hung.
function client(base: string, signal: AbortSignal, token?: string) {
  const origin = monitorOrigin(base)
  return async (endpoint: Endpoint) => {
    signal.throwIfAborted()
    const r = await fetch(origin + '/' + endpoint, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(45000),
      headers: token ? { 'X-FRM-Authorization': token } : undefined,
    })
    const body = await r.text()
    signal.throwIfAborted()
    if (!r.ok) throw new Error(`${endpoint} returned HTTP ${r.status}. Check the FRM configuration.`)
    if (body.length > 96 * 1024 * 1024) throw new Error('FRM returned too much data.')
    return JSON.parse(body) as unknown
  }
}
export async function readMonitor(base: string, signal: AbortSignal, token?: string): Promise<Snapshot> {
  const request = client(base, signal, token)
  const factory = await request('getFactory')
  const power = await request('getPower')
  const trains = await request('getTrains').catch(() => null)
  signal.throwIfAborted()
  const result = parseLive(factory, power, trains)
  if (!Array.isArray(trains)) result.trainError = 'Train telemetry unavailable.'
  return result
}

// Everything else on the map. Read less often, and only as far as FRM offers it.
export type Crate = {
  id: string
  type: string
  items: Amounts
  slots?: number
  used?: number
  location?: [number, number, number]
}
export type Plant = {
  id: string
  type: string
  paused: boolean
  dry: boolean
  location?: [number, number, number]
}
export type Extras = { time: number; miners?: LiveMachine[]; plants?: Plant[]; crates?: Crate[] }
export function parseExtras(miners: unknown, plants: unknown, crates: unknown): Extras {
  return {
    time: Date.now(),
    miners: Array.isArray(miners) ? records(miners).map(liveMachine) : undefined,
    plants: Array.isArray(plants)
      ? records(plants).map((r, i) => ({
          id: str(r.ID) || 'plant-' + i,
          type: asClass(r.ClassName),
          paused: r.IsPaused === true,
          dry: value(r.DynamicProdCapacity, 1) <= 0 && value(r.FuelAmount, 1) <= 0,
          location: place(r.location),
        }))
      : undefined,
    crates: Array.isArray(crates)
      ? records(crates).map((r, i) => ({
          id: str(r.ID) || 'crate-' + i,
          type: asClass(r.ClassName),
          items: stocked(r.Inventory) ?? {},
          slots: r.Slots == null ? undefined : value(r.Slots),
          used: r.SlotsUsed == null ? undefined : value(r.SlotsUsed),
          location: place(r.location),
        }))
      : undefined,
  }
}
export async function readExtras(base: string, signal: AbortSignal, token?: string) {
  const request = client(base, signal, token)
  const miners = await request('getExtractor').catch(() => null)
  const plants = await request('getGenerators').catch(() => null)
  const crates = await request('getStorageInv').catch(() => null)
  signal.throwIfAborted()
  return parseExtras(miners, plants, crates)
}

export type Held = { id: string; name: string; amount: number; limit?: number }
export type LivePlayer = {
  id: string
  name: string
  online: boolean
  health: number
  location?: [number, number, number]
  items: Held[]
}
export type LiveMilestone = {
  id: string
  name: string
  tier: number
  done: boolean
  locked?: boolean
  cost: { id: string; name: string; remaining: number }[]
}
// A missing list means that FRM did not provide it, which is not the same as empty.
export type Stock = {
  time: number
  players?: LivePlayer[]
  storage?: Held[]
  depot?: Held[]
}
function held(data: unknown): Held[] {
  const sum = new Map<string, Held>()
  for (const r of records(data)) {
    const id = asClass(r.ClassName) || str(r.Name)
    const amount = value(r.Amount)
    if (!id || amount <= 0) continue
    const last = sum.get(id)
    if (last) last.amount += amount
    else
      sum.set(id, {
        id,
        name: str(r.Name) || nameOf(id),
        amount,
        ...(value(r.Limit) > 0 ? { limit: value(r.Limit) } : {}),
      })
  }
  return [...sum.values()]
}
export function parseStock(player: unknown, storage: unknown, depot: unknown): Stock {
  const list = (data: unknown) => (Array.isArray(data) ? held(data) : undefined)
  return {
    time: Date.now(),
    players: Array.isArray(player)
      ? records(player).map((r, i) => {
          return {
            id: str(r.ID) || String(i),
            name: str(r.Name) || 'Player ' + (i + 1),
            online: r.Online !== false,
            health: value(r.PlayerHP),
            location: place(r.location),
            items: held(r.Inventory),
          }
        })
      : undefined,
    storage: list(storage),
    depot: list(depot),
  }
}
export function parseMilestones(data: unknown): LiveMilestone[] | undefined {
  if (!Array.isArray(data)) return undefined
  return records(data)
    .map((r) => ({ r, id: asClass(r.ClassName) || asClass(r.ID) }))
    .filter(({ r, id }) => Object.hasOwn(milestones, id) || r.Type === 'Milestone')
    .map(({ r, id }) => ({
      id,
      name: str(r.Name) || milestones[id]?.name || nameOf(id),
      tier: value(r.TechTier, milestones[id]?.tier),
      done: r.Purchased === true,
      locked: r.LockedPhase === true || r.LockedTutorial === true,
      cost: records(r.Cost)
        .map((c) => ({
          id: asClass(c.ClassName) || str(c.Name),
          name: str(c.Name) || nameOf(asClass(c.ClassName)),
          remaining: value(c.RemainingCost, value(c.TotalCost, value(c.Amount))),
        }))
        .filter((c) => c.remaining > 0),
    }))
    .sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name))
}
export async function readStock(base: string, signal: AbortSignal, token?: string): Promise<Stock> {
  const request = client(base, signal, token)
  const player = await request('getPlayer').catch(() => null)
  const storage = await request('getWorldInv').catch(() => null)
  const depot = await request('getCloudInv').catch(() => null)
  signal.throwIfAborted()
  return parseStock(player, storage, depot)
}
export async function readMilestones(base: string, signal: AbortSignal, token?: string) {
  const data = await client(base, signal, token)('getSchematics').catch(() => null)
  signal.throwIfAborted()
  return parseMilestones(data)
}
export type StockRow = {
  id: string
  name: string
  carried: number
  stored: number
  depot: number
  limit?: number
}
export function stockRows(stock: Stock, playerId: string): StockRow[] {
  const rows = new Map<string, StockRow>()
  const player = stock.players?.find((p) => p.id === playerId) ?? stock.players?.[0]
  for (const [key, list] of [
    ['carried', player?.items],
    ['stored', stock.storage],
    ['depot', stock.depot],
  ] as const)
    for (const h of list ?? []) {
      const row = rows.get(h.id) ?? { id: h.id, name: h.name, carried: 0, stored: 0, depot: 0 }
      row[key] += h.amount
      if (h.limit) row.limit = h.limit
      rows.set(h.id, row)
    }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name))
}
export function supplyOf(stock: Stock): Supply {
  const amounts = (list: Held[]) => Object.fromEntries(list.map((h) => [h.id, h.amount]))
  return {
    players: stock.players?.map((p) => ({ id: p.id, name: p.name, items: amounts(p.items) })),
    storage: stock.storage && amounts(stock.storage),
    depot: stock.depot && amounts(stock.depot),
  }
}
// FRM lists every milestone. Keep the unfinished ones with what is left to pay.
export const liveGoals = (list: LiveMilestone[]): Goal[] =>
  list
    .filter((m) => !m.done)
    .map((m) => ({
      id: m.id,
      name: m.name,
      tier: m.tier,
      need: Object.fromEntries(m.cost.map((c) => [c.id, c.remaining])),
      reason: m.locked ? 'Not available yet in this game' : '',
    }))
export function outputRates({ machines }: Snapshot) {
  const sum: Amounts = {}
  for (const m of machines) if (m.item && m.rate > 0) sum[m.item] = (sum[m.item] ?? 0) + m.rate
  return sum
}
export function demoStock(): Stock {
  const row = (ClassName: string, Amount: number, Limit?: number) => ({ ClassName, Amount, Limit })
  return parseStock(
    [
      {
        ID: 'demo-player',
        Name: 'Demo pioneer',
        PlayerHP: 100,
        location: { x: 12000, y: -4000, z: 900 },
        Inventory: [row('Desc_IronPlate_C', 320), row('Desc_Cable_C', 140), row('Desc_Cement_C', 500)],
      },
    ],
    [row('Desc_IronPlate_C', 4800), row('Desc_IronRod_C', 2100), row('Desc_Cement_C', 6200)],
    [row('Desc_IronPlate_C', 1000, 1000), row('Desc_Cable_C', 260, 1000)],
  )
}
export const demoMilestones = () =>
  Object.entries(milestones).map(([id, m]): LiveMilestone => ({
    id,
    name: m.name,
    tier: m.tier,
    done: m.tier < 3,
    cost: [],
  }))
export function powerTotals(snapshot: Snapshot) {
  return snapshot.circuits.reduce(
    (a, c) => ({
      capacity: a.capacity + c.capacity,
      load: a.load + c.load,
      production: a.production + c.production,
      max: a.max + c.max,
    }),
    { capacity: 0, load: 0, max: 0, production: 0 },
  )
}
export function alertSummary(snapshot: Snapshot) {
  return snapshot.circuits.flatMap((c) => {
    if (c.tripped) return [`Circuit ${c.id} has tripped.`]
    if (c.load > c.capacity)
      return [`Circuit ${c.id} exceeds capacity by ${fmt(c.load - c.capacity, 1)} MW.`]
    if (c.max > c.capacity)
      return [`Circuit ${c.id} could exceed capacity by ${fmt(c.max - c.capacity, 1)} MW at peak load.`]
    return []
  })
}
export function fromRecipe(recipeId: string, rate: number) {
  const r = byRecipe.get(recipeId)
  if (!r) return undefined
  const product = primary(r)
  return {
    ...INITIAL,
    name: (items[product].name + ' line').slice(0, 64),
    product,
    rate: Math.max(
      MIN_RATE,
      Math.min(MAX_RATE, Number((rate || (60 / r.seconds) * r.outputs[product]).toFixed(4))),
    ),
    overrides: { [product]: recipeId },
  } satisfies Project
}
// Where the demo machines stand, in meters. They feed each other from left to right.
const DEMO_AT = [
  [0, 0],
  [18, -12],
  [56, 0],
  [37, 12],
  [18, 12],
  [75, 30],
  [56, 24],
  [56, 42],
  [37, 48],
  [18, 42],
]
const DEMO_LINKS = [
  [0, 1],
  [0, 4],
  [1, 2],
  [4, 3],
  [3, 2],
  [3, 6],
  [4, 6],
  [6, 5],
  [7, 5],
  [9, 7],
  [9, 8],
]
export function demoWorld(): World {
  const { machines: list } = demoSnapshot(0)
  const world: World = { name: 'Demo', source: 'sample', places: [], paths: [], links: [], bases: [] }
  for (const m of list)
    world.places.push({
      id: m.id,
      type: m.machine,
      kind: 'machine',
      at: m.location!,
      yaw: -Math.PI / 2,
      size: shape(m.machine, 'machine'),
      recipe: m.recipeId,
      clock: 100,
      boost: 1,
      powerCables: 1,
    })
  for (const [a, b] of DEMO_LINKS) {
    const from = world.places[a],
      to = world.places[b],
      id = `demo-belt-${a}-${b}`
    const x0 = from.at[0] + from.size[1] / 2,
      x1 = to.at[0] - to.size[1] / 2,
      mid = (x0 + x1) / 2
    world.paths.push({
      id,
      type: 'Build_ConveyorBeltMk1_C',
      kind: 'belt',
      capacity: 60,
      points: [
        [x0, from.at[1], 1],
        [mid, from.at[1], 1],
        [mid, to.at[1], 1],
        [x1, to.at[1], 1],
      ],
    })
    world.links.push([from.id, id], [id, to.id])
  }
  return world
}
export function demoSnapshot(time = Date.now()): Snapshot {
  const wave = Math.sin(time / 15200) * 13 + Math.sin(time / 4900) * 4
  const ids = [
    'Recipe_IngotIron_C',
    'Recipe_IronPlate_C',
    'Recipe_IronPlateReinforced_C',
    'Recipe_Screw_C',
    'Recipe_IronRod_C',
    'Recipe_Motor_C',
    'Recipe_Rotor_C',
    'Recipe_Stator_C',
    'Recipe_Cable_C',
    'Recipe_Wire_C',
  ]
  const rows = ids.map((recipeId, i) => {
    const r = byRecipe.get(recipeId)!
    const item = primary(r),
      max = (60 / r.seconds) * r.outputs[item]
    return {
      ID: 'demo-' + i,
      Name: nameOf(r.machine),
      ClassName: r.machine,
      Recipe: r.name,
      RecipeClassName: r.id,
      IsPaused: i === 7,
      IsProducing: i !== 7 && i !== 2,
      IsConfigured: true,
      ManuSpeed: 100,
      location: { x: 100 * DEMO_AT[i][0], y: 100 * DEMO_AT[i][1], z: 0 },
      PowerInfo: {
        PowerConsumed: i === 7 || i === 2 ? 0 : machines[r.machine].power,
        CircuitGroupID: 1,
      },
      ingredients: Object.keys(r.inputs).map((k) => ({ Name: nameOf(k), ClassName: k })),
      InputInventory: i === 2 ? [{ Name: 'Screws', ClassName: 'Desc_IronScrew_C', Amount: 0 }] : [],
      production: [
        {
          ClassName: item,
          CurrentProd: max * (i === 7 ? 0 : i === 2 ? 0.74 : 0.976 + 0.023 * Math.sin(i + time / 21300)),
          MaxProd: max,
        },
      ],
    }
  })
  const snapshot = parseLive(
    rows,
    [
      {
        CircuitGroupID: 1,
        PowerCapacity: 250,
        PowerConsumed: 125 + wave,
        PowerProduction: 175,
        PowerMaxConsumed: 188,
      },
    ],
    [
      {
        Name: 'North freight',
        TrainStation: 'Iron Works',
        Status: 'Self-Driving',
        ForwardSpeed: 66 + wave,
        TimeTable: [{ StationName: 'Iron Works' }, { StationName: 'North mine' }],
        PayloadMass: 53000,
        MaxPayloadMass: 70000,
      },
    ],
  )
  return { ...snapshot, sample: true, time }
}
