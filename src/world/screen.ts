import type { World } from './data'
import { snap, type Atlas, type ResourceNode, type XY } from './land'
import { initialPin, placeTemplate, type Preview, type Template } from './site'

export type CandidateSite = {
  feedLiftMeters?: number
  x: number
  y: number
  deckZ: number
  clockwiseDegrees: number
  possibleOverlaps: number
  reliefMeters: number
  estimatedSurface: [number, number]
  distance: number
}
const decimal = (n: number) => Number(n.toFixed(3))

/** Rank the same grid-aligned candidates for the interactive map and MCP.
 * A selected mine stays anchored. Only the adjacent deck can turn around it.
 * Never score a site with a hidden or missing surface sample.
 */
export function screenSites(
  shape: Template,
  world: World,
  atlas: Atlas,
  exploredOnly: boolean,
  center: XY,
  radius = 2,
  others: Preview[] = [],
  node?: ResourceNode,
) {
  const results: CandidateSite[] = []
  const sample: World = { ...world, bases: [], paths: [], places: [] }
  const r = node ? 0 : Math.max(0, Math.min(6, Math.floor(radius)))
  for (let dx = -r; dx <= r; dx++)
    for (let dy = -r; dy <= r; dy++)
      for (let turn = 0; turn < 4; turn++) {
        const { x, y } = node
          ? initialPin({ ...node, known: true }, turn, node, shape)
          : { x: snap(center.x) + dx * 8, y: snap(center.y) + dy * 8 }
        const preview = placeTemplate(shape, { x, y, z: 0, turn, node }, sample, atlas, exploredOnly)
        if (preview.hidden || preview.low === undefined || preview.high === undefined) continue
        const z = Math.ceil(preview.high + 1)
        const site = placeTemplate(shape, { x, y, z, turn, node }, world, atlas, exploredOnly, others)
        if (site.exhaust) continue
        results.push({
          x,
          y,
          feedLiftMeters: site.feedLiftMeters,
          deckZ: z,
          clockwiseDegrees: turn * 90,
          possibleOverlaps: site.conflicts,
          reliefMeters: decimal(preview.high - preview.low),
          estimatedSurface: [preview.low, preview.high],
          distance: decimal(Math.hypot(x - center.x, y - center.y)),
        })
      }
  return results.sort(
    (a, b) =>
      a.possibleOverlaps - b.possibleOverlaps ||
      Number((a.feedLiftMeters ?? 0) > 48) - Number((b.feedLiftMeters ?? 0) > 48) ||
      a.reliefMeters - b.reliefMeters ||
      a.distance - b.distance,
  )
}
