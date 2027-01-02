import type { World, XYZ, Place } from './data'

export type Layers = {
  machines: boolean
  power?: boolean
  belt: boolean
  rail: boolean
  pipe: boolean
  // Unset follows the view: on for the realistic map, off elsewhere.
  foundations?: boolean
  height: string
}

export function elevations(world: World) {
  const levels = new Set<number>()
  for (const p of world.places) levels.add(Math.floor(p.at[2] / 8) * 8)
  for (const a of world.bases) levels.add(Math.floor(a[2] / 8) * 8)
  for (const path of world.paths) for (const p of path.points) levels.add(Math.floor(p[2] / 8) * 8)
  return [...levels].sort((a, b) => a - b)
}
export function selectLayer(world: World, layers: Layers): World {
  const z = Number(layers.height)
  const visible = (height: number) => layers.height === 'all' || (height >= z && height < z + 8)
  const paths = world.paths.filter(
    (p) =>
      layers[p.kind] &&
      (layers.height === 'all' ||
        (p.points.some((a) => a[2] >= z) && p.points.some((a) => a[2] < z + 8))),
  )
  const wires = layers.power
    ? world.wires?.filter((w) => visible(w.from.at[2]) || visible(w.to.at[2]))
    : []
  return {
    ...world,
    wires,
    places: world.places.filter(
      (p) => visible(p.at[2]) && (p.type.startsWith('Build_PowerPole') ? layers.power : layers.machines),
    ),
    paths,
    bases: layers.foundations ? world.bases.filter((p) => visible(p[2])) : [],
    shell: layers.foundations
      ? world.shell?.map((s) => ({ ...s, parts: s.parts.filter((p) => visible(p[2])) }))
      : [],
    ramps: layers.foundations ? world.ramps?.filter((p) => visible(p[2])) : [],
  }
}
export function bounds(
  world: World,
  sites: { tiles: { x: number; y: number }[]; pin: { z: number }; layout: { height: number } }[] = [],
) {
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity
  function mark([x, y, z]: XYZ, r = 0, h = 1) {
    x0 = Math.min(x - r, x0)
    y0 = Math.min(y - r, y0)
    z0 = Math.min(z, z0)
    x1 = Math.max(x + r, x1)
    y1 = Math.max(y + r, y1)
    z1 = Math.max(z + h, z1)
  }
  for (const w of world.wires ?? []) {
    mark(w.from.at, 0, 7)
    mark(w.to.at, 0, 7)
  }
  for (const p of world.places) mark(p.at, Math.max(p.size[0], p.size[1]) / 2, p.size[2])
  for (const line of world.paths) for (const pos of line.points) mark(pos)
  for (const [x, y, z] of world.bases) mark([x, y, z], 4)
  for (const s of sites) for (const t of s.tiles) mark([t.x, t.y, s.pin.z], 4, s.layout.height)
  if (!Number.isFinite(x0)) mark([0, 0, 0], 1)
  const width = Math.max(10, x1 - x0) + 8,
    depth = Math.max(10, y1 - y0) + 8
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: z0, width, depth, height: Math.max(1, z1 - z0) }
}
export function hit(p: Place, x: number, y: number, padding: number) {
  const [u, v] = p.at,
    c = Math.cos(p.yaw),
    s = Math.sin(p.yaw)
  return (
    Math.abs((x - u) * c + (y - v) * s) <= Math.max(p.size[0] * 0.5, padding) &&
    Math.abs((y - v) * c - (x - u) * s) <= Math.max(p.size[1] * 0.5, padding)
  )
}
