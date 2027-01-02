import type { Place, World } from './data'

export type FloorState = 'works' | 'slow' | 'held' | 'unknown'
export type Floor = { z: number; machines: Place[]; world: World }
export type Stack = {
  // Stays the same while only the machines' state changes.
  key: string
  x: number
  y: number
  width: number
  depth: number
  floors: Floor[]
  // Seen from above, these lie under something on a higher floor.
  covered: Set<string>
  // Everything that belongs to the building, on any floor.
  ids: Set<string>
}

const NEAR = 10,
  STEP = 3,
  AROUND = 8
// Miners and pumps stand out in the field. They are not floors of a building.
const inside = (p: Place) => p.kind === 'machine' && !/Miner|WaterPump|OilPump|Frack/.test(p.type)

function reach(p: Place) {
  const c = Math.abs(Math.cos(p.yaw)),
    s = Math.abs(Math.sin(p.yaw))
  return [(p.size[0] * c + p.size[1] * s) / 2, (p.size[0] * s + p.size[1] * c) / 2] as const
}
// The gap between two footprints, seen from above. Below zero they overlap.
function gap(a: Place, b: Place) {
  const [aw, ad] = reach(a),
    [bw, bd] = reach(b)
  return Math.max(Math.abs(a.at[0] - b.at[0]) - aw - bw, Math.abs(a.at[1] - b.at[1]) - ad - bd)
}

// The same steps as the productivity colors on the map.
export function stateOf(p: Place): FloorState {
  if (p.paused) return 'held'
  if (p.efficiency === undefined)
    return p.running === undefined ? 'unknown' : p.running ? 'works' : 'held'
  // Rounded, so the color always fits the number shown.
  const percent = Math.round(p.efficiency)
  return percent >= 95 ? 'works' : percent >= 70 ? 'slow' : 'held'
}

/** Buildings with machines above each other, each split into its floors from the bottom up. */
export function findStacks(world: World): Stack[] {
  const all = world.places.filter(inside)
  const cells = new Map<string, number[]>(),
    size = 32
  const group = all.map((_, i) => i)
  const root = (i: number) => {
    while (group[i] !== i) i = group[i] = group[group[i]]
    return i
  }
  all.forEach((p, i) => {
    const u = Math.floor(p.at[0] / size),
      v = Math.floor(p.at[1] / size)
    for (let a = u - 1; a <= u + 1; a++)
      for (let b = v - 1; b <= v + 1; b++)
        for (const j of cells.get(a + ',' + b) ?? [])
          if (root(i) !== root(j) && gap(p, all[j]) < NEAR) group[root(i)] = root(j)
    const key = u + ',' + v
    cells.set(key, [...(cells.get(key) ?? []), i])
  })
  const groups = new Map<number, Place[]>()
  all.forEach((p, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), p]))
  const stacks: Stack[] = []
  for (const list of groups.values()) {
    const sorted = list.toSorted((a, b) => a.at[2] - b.at[2])
    const floors: Place[][] = []
    for (const p of sorted) {
      const last = floors.at(-1)
      if (last && p.at[2] - last.at(-1)!.at[2] < STEP) last.push(p)
      else floors.push([p])
    }
    if (floors.length < 2) continue
    const covered = new Set<string>()
    floors.forEach((floor, i) => {
      const above = floors.slice(i + 1).flat()
      for (const p of floor) if (above.some((q) => gap(p, q) < -1)) covered.add(p.id)
    })
    if (covered.size) stacks.push(split(world, list, floors, covered))
  }
  return stacks.toSorted((a, b) => b.ids.size - a.ids.size)
}

function split(world: World, list: Place[], floors: Place[][], covered: Set<string>): Stack {
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity
  for (const p of list) {
    const [w, d] = reach(p)
    x0 = Math.min(x0, p.at[0] - w)
    x1 = Math.max(x1, p.at[0] + w)
    y0 = Math.min(y0, p.at[1] - d)
    y1 = Math.max(y1, p.at[1] + d)
  }
  x0 -= AROUND
  x1 += AROUND
  y0 -= AROUND
  y1 += AROUND
  const heights = floors.map((f) => f[0].at[2])
  const low = heights[0] - STEP,
    high = heights.at(-1)! + 32
  const within = ([x, y, z]: readonly number[]) =>
    x > x0 && x < x1 && y > y0 && y < y1 && z > low && z < high
  const level = (z: number) =>
    Math.max(
      0,
      heights.findLastIndex((h) => h <= z + 1.5),
    )
  const own = new Map(floors.flatMap((f, i) => f.map((p) => [p.id, i] as const)))
  const ids = new Set<string>()
  const parts = floors.map((machines, i) => ({
    z: heights[i],
    machines,
    world: {
      ...world,
      places: [],
      paths: [],
      bases: [],
      ramps: [],
      wires: [],
      fog: undefined,
      landmarks: undefined,
    } as World,
  }))
  for (const p of world.places) {
    const i = own.get(p.id) ?? (within(p.at) ? level(p.at[2]) : undefined)
    if (i === undefined) continue
    ids.add(p.id)
    parts[i].world.places.push(p)
  }
  for (const path of world.paths) {
    const on = new Set(path.points.filter(within).map((p) => level(p[2])))
    if (!on.size) continue
    ids.add(path.id)
    // A belt on a higher floor still covers what lies below it.
    const top = Math.max(...on)
    if (top < floors.length - 1) covered.add(path.id)
    for (const i of on) parts[i].world.paths.push(path)
  }
  // A floor's top is at the feet of its machines.
  for (const key of ['bases', 'ramps'] as const)
    for (const b of world[key] ?? []) {
      if (b[0] < x0 || b[0] > x1 || b[1] < y0 || b[1] > y1) continue
      const i = heights.findIndex((h) => b[2] <= h + 0.5 && b[2] > h - 4.5)
      if (i >= 0) (parts[i].world[key] as (typeof b)[]).push(b)
    }
  const x = (x0 + x1) / 2,
    y = (y0 + y1) / 2
  return {
    key: [x, y].map(Math.round).join(),
    x,
    y,
    width: x1 - x0,
    depth: y1 - y0,
    floors: parts,
    covered,
    ids,
  }
}

/** The world with only one floor of this building. Everything around it stays. */
export function onlyFloor(world: World, stack: Stack, index: number): World {
  const floor = stack.floors[index]
  if (!floor) return world
  const keep = new Set([...floor.world.places, ...floor.world.paths].map((p) => p.id))
  const stays = (p: { id: string }) => !stack.ids.has(p.id) || keep.has(p.id)
  return {
    ...world,
    places: world.places.filter(stays),
    paths: world.paths.filter(stays),
    wires: world.wires?.filter(
      (w) => !stack.ids.has(w.from.id) || keep.has(w.from.id) || keep.has(w.to.id),
    ),
  }
}
