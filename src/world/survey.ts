import { projectToScene, type Preview } from './site'
import type { ArtCatalog } from '../core/art'
import type { World } from './data'
import { worldLayout } from './layout'
import type { Terrain } from './atlas'
import { elevation, explored, snap, worldIndex, type XY } from './land'
import type { Cursor } from './FactoryMap'
import type { Layout, Street } from '../scene/layout'

export type Survey = { at: Cursor; heading?: XY; deck?: number }
function landscape(
  terrain: Terrain,
  world: World,
  origin: { x: number; y: number; z: number },
  limit: boolean,
  grid: boolean,
  radius: number,
) {
  const { atlas, paint } = terrain
  if (!atlas || !paint) return
  const size = radius + 1
  const heights = new Float32Array(size * size)
  const colors = new Uint8ClampedArray(4 * size * size)
  const context = paint.topo.getContext('2d')
  const u = Math.max(0, Math.floor(((origin.x - radius - atlas.left) * atlas.size) / atlas.width))
  const v = Math.max(0, Math.floor(((origin.y - radius - atlas.top) * atlas.size) / atlas.width))
  const span = Math.ceil((radius * 2 * atlas.size) / atlas.width) + 3
  const region = context ? context.getImageData(u, v, span, span).data : null
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      const i = row * size + col
      const x = origin.x + 2 * col - radius,
        y = origin.y + 2 * row - radius
      const z = elevation(atlas, x, y)
      if (z === undefined || (limit && !explored(atlas, world.fog, x, y))) {
        heights[i] = NaN
        continue
      }
      heights[i] = z - origin.z
      const pixel = worldIndex(atlas, x, y)
      const j = ((Math.floor(pixel / atlas.size) - v) * span + ((pixel % atlas.size) - u)) * 4
      if (region) colors.set(region.subarray(j, j + 4), 4 * i)
    }
  return { heights, colors, size, grid }
}
export function surveyLayout(
  world: World,
  survey: Survey,
  terrain: Terrain,
  restricted: boolean,
  grid: boolean,
  sites: Preview[] = [],
  art?: ArtCatalog | null,
): Layout {
  const { at, heading } = survey
  const radius = 144
  const x = snap(at.x),
    y = snap(at.y)
  const inside = ([a, b]: number[]) => Math.abs(x - a) < radius && Math.abs(y - b) < radius
  const subset: World = {
    ...world,
    places: world.places.filter((p) => inside(p.at)),
    wires: world.wires?.filter((w) => inside(w.from.at) || inside(w.to.at)),
    bases: world.bases.filter(([a, b]) => inside([a, b])),
    paths: world.paths.filter((p) => p.points.some(inside)),
    shell: world.shell?.map((s) => ({ ...s, parts: s.parts.filter(inside) })),
  }
  const nearest = subset.places
    .slice()
    .sort(
      (a, b) => Math.hypot(at.x - a.at[0], at.y - a.at[1]) - Math.hypot(at.x - b.at[0], at.y - b.at[1]),
    )
  const base = subset.bases.find(([u, v]) => Math.abs(u - at.x) <= 4 && Math.abs(v - at.y) <= 4)
  const z = at.z ?? base?.[2] ?? nearest[0]?.at[2] ?? 0
  const layout = worldLayout(subset, { x, y, z, width: radius * 2, depth: radius * 2, height: 60 }, art)
  const focus = nearest.find((p) => Math.hypot(p.at[0] - at.x, p.at[1] - at.y) > 5)
  const direction =
    heading ??
    sites.at(-1)?.anchor ??
    (focus ? { x: focus.at[0], y: focus.at[1] } : { x: at.x, y: at.y - 18 })
  const land =
    at.z !== undefined ? landscape(terrain, world, { x, y, z }, restricted, grid, radius) : undefined
  const datum = survey.deck ?? (base ? base[2] + (base[4] ?? 0) / 2 : z)
  const eye = datum - z + 1.8
  const street: Street = {
    radius,
    start: [at.x - x, eye, at.y - y],
    target: [direction.x - x, eye + 0.4, direction.y - y],
    land,
  }
  const proposals = sites
    .filter((p) => inside([p.anchor.x, p.anchor.y]))
    .map((p) => projectToScene(p, { x, y, z }))
  return { ...layout, proposals, street }
}
