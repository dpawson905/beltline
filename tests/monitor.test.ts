import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  alertSummary,
  liveMachine,
  monitorOrigin,
  parseLive,
  parseMilestones,
  parseStock,
  powerTotals,
  readMonitor,
  readStock,
  stockRows,
} from '../src/monitor/frm'

const machine = {
  Name: 'Iron smelter',
  ID: 'a',
  IsProducing: true,
  RecipeClassName: 'Recipe_IngotIron_C',
  production: [{ CurrentProd: 20, MaxProd: 30 }],
  location: { x: 500, y: 800, z: -400 },
}
const circuit = { CircuitGroupID: 5, PowerCapacity: 320, PowerConsumed: 250, PowerMaxConsumed: 490 }
describe('Ficsit Remote Monitoring snapshot normalization', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('summarizes rates, centimeters, train stops, peak demand and tripped circuits', () => {
    const v = parseLive(
      [machine],
      [circuit, { ...circuit, CircuitGroupID: 2, FuseTriggered: true }],
      [{ Name: 'Steel line', TimeTable: [{ StationName: 'North' }], Derailed: true }],
    )
    const m = v.machines[0]
    expect(m).toMatchObject({
      item: 'Desc_IronIngot_C',
      location: [5, 8, -4],
      rate: 20,
      target: 30,
      status: 'Running',
    })
    expect(m.efficiency).toBeCloseTo(200 / 3)
    expect(v.trains[0]).toMatchObject({ stops: ['North'], state: 'Derailed' })
    expect(powerTotals(v)).toMatchObject({ load: 500, max: 980, capacity: 640 })
    expect(alertSummary(v)).toEqual([
      'Circuit 5 could exceed capacity by 170 MW at peak load.',
      'Circuit 2 has tripped.',
    ])
  })
  it('separates paused, unpowered, full and empty readings', () => {
    expect(liveMachine({ ...machine, IsPaused: true }).status).toBe('Paused')
    expect(liveMachine({ PowerInfo: { CircuitID: -1 } }).status).toBe('No power')
    expect(liveMachine({ IsConfigured: false }).status).toBe('No recipe')
    expect(
      liveMachine({ IsProducing: false, OutputInventory: [{ Amount: 100, MaxAmount: 100 }] }).status,
    ).toBe('Backed up')
    expect(
      liveMachine({ ingredients: [{ Name: 'Ore' }], InputInventory: [{ Name: 'Ore', Amount: 0 }] })
        .status,
    ).toBe('Starved')
    expect(liveMachine({}).status).toBe('Unknown')
  })
  it('allows only origins and fixed GET endpoints, tolerating unavailable train telemetry', async () => {
    for (const url of [
      'https://x.io/path',
      'file:///test',
      'https://a:b@localhost',
      'http://localhost?q=1',
    ])
      expect(() => monitorOrigin(url)).toThrow()
    const spy = vi.fn(async (url: string, init?: RequestInit) => {
      expect(init?.method).toBe('GET')
      expect(init?.redirect).toBe('error')
      expect(init?.credentials).toBe('omit')
      if (url.endsWith('getPower')) return Response.json([circuit])
      if (url.endsWith('getFactory')) return Response.json([machine])
      return new Response('', { status: 404 })
    })
    vi.stubGlobal('fetch', spy)
    const r = await readMonitor('http://localhost:8080', new AbortController().signal)
    expect(r.trainError).toBeDefined()
    expect(spy.mock.calls.map(([url]) => url.split('/').pop())).toEqual([
      'getFactory',
      'getPower',
      'getTrains',
    ])
    expect(() => parseLive([], {})).toThrow()
  })
  it('combines carried, stored and depot amounts and keeps missing data distinct from none', () => {
    const plate = (Amount: number, Limit?: number) => ({ ClassName: 'Desc_IronPlate_C', Amount, Limit })
    const stock = parseStock(
      [
        { ID: 'a', Name: 'One', Inventory: [plate(200), plate(50)] },
        {
          ID: 'b',
          Name: 'Two',
          Online: false,
          Inventory: [{ ClassName: 'Desc_WAT2_C', Name: 'Mercer Sphere', Amount: 3 }],
        },
      ],
      [plate(900)],
      [plate(100, 1000)],
    )
    expect(stockRows(stock, 'a')).toEqual([
      { id: 'Desc_IronPlate_C', name: 'Iron Plate', carried: 250, stored: 900, depot: 100, limit: 1000 },
    ])
    expect(stockRows(stock, 'b').find((r) => r.id === 'Desc_WAT2_C')?.carried).toBe(3)
    expect(parseStock(null, [], undefined)).toMatchObject({
      players: undefined,
      storage: [],
      depot: undefined,
    })
  })
  it('keeps HUB and mod milestones with their remaining cost', () => {
    expect(parseMilestones({})).toBeUndefined()
    expect(
      parseMilestones([
        {
          ClassName: 'Schematic_3-4_C',
          Name: 'Basic Steel Production',
          TechTier: 3,
          Purchased: false,
          Cost: [{ Name: 'Wire', Amount: 0, RemainingCost: 40, TotalCost: 100 }],
        },
        { ClassName: 'Schematic_1-1_C', TechTier: 1, Purchased: true },
        { ClassName: 'Schematic_Mod_C', Name: 'Mod', Type: 'Milestone', TechTier: 9 },
        { ClassName: 'Research_X_C', Name: 'Research', Type: 'MAM' },
      ]),
    ).toMatchObject([
      { name: 'Base Building', done: true },
      { name: 'Basic Steel Production', done: false, cost: [{ name: 'Wire', remaining: 40 }] },
      { name: 'Mod', tier: 9 },
    ])
  })
  it('sends one request at a time and never cancels one in progress', async () => {
    let open = 0
    const signals: AbortSignal[] = []
    const control = new AbortController()
    const spy = vi.fn(async (_: string, init?: RequestInit) => {
      expect(++open).toBe(1)
      signals.push(init!.signal!)
      await new Promise((r) => setTimeout(r, 2))
      if (spy.mock.calls.length === 2) control.abort()
      open--
      return Response.json([])
    })
    vi.stubGlobal('fetch', spy)
    await expect(readStock('http://localhost:8080', control.signal)).rejects.toThrow()
    expect(spy).toHaveBeenCalledTimes(2)
    expect(signals.every((s) => !s.aborted)).toBe(true)
  })
})
