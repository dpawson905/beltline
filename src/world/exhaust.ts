import { envelope } from '../core/catalog.ts'
import { DEFAULT_SMOKE, roofRequired, type SmokeRule } from '../core/roof.ts'
import type { MachinePlacement } from '../scene/layout.ts'
import type { World, Place, XYZ } from './data.ts'

// Approximate actor-local outlet positions in meters. Based on transformed
// VFX socket locations in the installed build. Keep both static and active
// mesh locations for machines where these differ. Puffs use the top center.
const sockets: Record<string, XYZ[]> = {
  Build_SmelterMk1_C: [[0, 1.57, 7.92]],
  Build_FoundryMk1_C: [[1.74, 0.11, 8.15]],
  Build_OilRefinery_C: [
    [0, 9.52, 29.81],
    [0, -6.89, 20.52],
    [1.06, -5.48, 29.33],
    [0, 2.42, 8.87],
    [-3.18, 1.75, 5.44],
    [3.15, 1.75, 5.44],
    [-2.05, 5.6, 2.11],
    [-3.24, 6.48, 2.11],
  ],
  Build_Packager_C: [[0, 1.6, 4.5]],
  Build_ManufacturerMk1_C: [[-5.79, 4.99, 12.77]],
  Build_GeneratorCoal_C: [
    [-2.93, 8.6, 35.35],
    [-2.85, 3.01, 40.41],
    [0.81, -2.2, 8.1],
  ],
  Build_GeneratorFuel_C: [
    [0.8, 0.82, 26.25],
    [0.8, -0.84, 26.27],
    [-0.83, 0.83, 26.26],
    [0, 0, 26.24],
  ],
  Build_GeneratorNuclear_C: [[0, 0, 35.8]],
  Build_GeneratorBiomass_Automated_C: [
    [0, 1.49, 5.18],
    [0, -1.12, 2.24],
  ],
  Build_GeneratorBiomass_C: [
    [0, 1.49, 5.18],
    [0, -1.12, 2.24],
  ],
}

function locations(id: string, at: XYZ, yaw: number, rule: SmokeRule, center = [0, 0]): XYZ[] {
  if (!roofRequired(id, rule)) return []
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  const local = sockets[id] ?? [[0, 0, envelope(id)?.size[2] ?? 1]]
  return local.map(([x, y, z]) => [
    at[0] + (x - center[0]) * c - (y - center[1]) * s,
    at[1] + (x - center[0]) * s + (y - center[1]) * c,
    at[2] + z,
  ])
}
export const buildingVents = (p: Place, rule = DEFAULT_SMOKE) =>
  locations(p.type, p.actor ?? p.at, p.yaw, rule)
export const proposalVents = (p: MachinePlacement, rule = DEFAULT_SMOKE) =>
  locations(
    p.machine,
    [p.x, p.z, p.y ?? 0],
    -(p.yaw ?? 0) - Math.PI / 2,
    rule,
    envelope(p.machine)?.center,
  )

type Base = World['bases'][number]
const cache = new WeakMap<Base[], Map<string, Base[]>>()
function index(rows: Base[]) {
  let tiles = cache.get(rows)
  if (tiles) return tiles
  tiles = new Map<string, Base[]>()
  for (const row of rows) {
    const key = Math.floor(row[0] / 16) + ',' + Math.floor(row[1] / 16)
    const list = tiles.get(key) ?? []
    list.push(row)
    tiles.set(key, list)
  }
  cache.set(rows, tiles)
  return tiles
}
export function ceiling(rows: Base[], [x, y, z]: XYZ) {
  if (!rows.length) return
  const grid = index(rows)
  let roof: Base | undefined
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++)
      for (const b of grid.get(Math.floor(x / 16) + i + ',' + (Math.floor(y / 16) + j)) ?? []) {
        if (b[2] - (b[4] ?? 1) / 2 < z - 0.05 || (roof && b[2] >= roof[2])) continue
        const dx = x - b[0],
          dy = y - b[1],
          c = Math.cos(b[3]),
          s = Math.sin(b[3])
        if (Math.abs(dx * c + dy * s) <= 4 && Math.abs(-dx * s + dy * c) <= 4) roof = b
      }
  return roof
}
export function ventReport(world: World, rule = DEFAULT_SMOKE, bases = world.bases) {
  const checks = new Map<string, { locations: XYZ[]; blocked?: { at: XYZ; deck: Base } }>()
  for (const p of world.places) {
    if (!roofRequired(p.type, rule)) continue
    const locations = buildingVents(p, rule)
    let blocked: { at: XYZ; deck: Base } | undefined
    for (const at of locations) {
      const deck = ceiling(bases, at)
      if (deck && (!blocked || deck[2] < blocked.deck[2])) blocked = { at, deck }
    }
    checks.set(p.id, { locations, blocked })
  }
  return checks
}
export type VentReport = ReturnType<typeof ventReport>
