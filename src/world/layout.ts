import { productOf, lengthOf, type World, type SocketEnd } from './data'
import type { Layout, Line } from '../scene/layout'
import type { ArtCatalog } from '../core/art'
import type { Point } from '../scene/geometry'
import type { Lift } from '../core/routing'
import { footprint } from '../scene/dimensions'
import { bounds } from './spatial'
import { directions } from './directions'
import { panels } from './shell'

// Resolve cable endpoints from the installed building sockets. Older saves
// and unsupported models fall back to a point above the actor origin.
function socket(end: SocketEnd, art?: ArtCatalog | null): Point {
  const ports = art?.models?.[end.type]?.ports ?? []
  const power =
    ports.find((p) => p.name === end.socket) ?? ports.find((p) => p.type.includes('PowerConnection'))
  const [u, v, h] = power?.position ?? [0, 0, end.type.includes('Pole') ? 7 : 3]
  const [x, y, z] = end.at,
    c = Math.cos(end.yaw),
    s = Math.sin(end.yaw)
  return [x + u * c - v * s, z + h, y + u * s + v * c]
}
export function worldLayout(
  world: World,
  frame = bounds(world),
  art?: ArtCatalog | null,
  flows?: Map<string, { item: string; rate: number }>,
): Layout {
  const { x, y, z, width, depth, height } = frame
  // In close views, keep actual belt tiers and the rise and turns of lifts.
  // Avoid tessellating several kilometers of rails in the all-map overview.
  const belts = world.paths.filter((p) => p.kind === 'belt')
  const detailed =
    belts.length < 85 && belts.reduce((n, p) => n + lengthOf(p), 0) < 1450 && world.places.length <= 120
  const lifts: Lift[] = [],
    lines: Line[] = []
  for (const p of world.paths) {
    const tier = p.kind === 'belt' ? Number(p.type.match(/Mk([1-6])/i)?.[1] ?? 1) : undefined
    const flow = flows?.get(p.id)
    if (detailed && p.lift && p.points.length === 2) {
      const [a, b] = p.points
      const { input, output, reversed } = p.lift
      lifts.push({
        id: p.id,
        tier,
        item: flow?.item ?? '',
        x: a[0] - x,
        z: a[1] - y,
        rate: flow?.rate ?? 0,
        bridge: false,
        fromFloor: 0,
        toFloor: 0,
        start: (reversed ? b : a)[2] - z,
        end: (reversed ? a : b)[2] - z,
        input: reversed ? output + 180 : input,
        output: reversed ? input + 180 : output,
      })
    } else
      lines.push({
        points: p.points.map(([a, b, c]): Point => [a - x, c - z, b - y]),
        tier,
        pipe: p.kind === 'pipe',
        rail: p.kind === 'rail',
        item: flow?.item ?? '',
        rate: flow?.rate ?? 0,
        still: !flow,
      })
  }
  const relative = (end: SocketEnd): Point => {
    const [a, c, b] = socket(end, art)
    return [a - x, c - z, b - y]
  }
  for (const wire of world.wires ?? []) {
    const a = relative(wire.from),
      b = relative(wire.to)
    const sag = Math.min(1.8, 0.041 * Math.hypot(a[0] - b[0], a[2] - b[2]))
    lines.push({
      wire: true,
      rate: 0,
      item: '',
      still: true,
      points: Array.from({ length: 7 }, (_, i): Point => {
        const t = i / 6
        return [
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t - 4 * t * (1 - t) * sag,
          a[2] + (b[2] - a[2]) * t,
        ]
      }),
    })
  }
  return {
    width,
    depth,
    height,
    gridOrigin: world.source === 'blueprint' ? undefined : [-x - 4, -y - 4],
    grouped: false,
    world: true,
    detailed,
    meters: 1,
    junctions: [],
    lifts,
    lines,
    machines: world.places.map((p) => {
      const [w, d, h] = footprint(p.type)
      return {
        id: p.id,
        key: p.id,
        output: productOf(p),
        machine: p.type,
        x: p.at[0] - x,
        z: p.at[1] - y,
        y: p.at[2] - z,
        yaw: -p.yaw - Math.PI / 2,
        scale: [p.size[1] / w, p.size[2] / h, p.size[0] / d] as Point,
        tint: p.paused ? 0xdf9491 : undefined,
      }
    }),
    panels: world.shell && panels(world, frame),
    directions: directions(world).map(({ path, points }) => ({
      pipe: path.kind === 'pipe',
      points: points.map(([a, b, c]): Point => [a - x, c - z, b - y]),
    })),
    slabs: world.bases.map(([a, b, c, yaw, h]) => ({
      x: a - x,
      z: b - y,
      y: c - z + (h ?? 0) / 2,
      w: 8,
      d: 8,
      yaw: -yaw,
      h,
    })),
  }
}
