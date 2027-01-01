import type { TowerFile } from '../core/nativeRows'
import type { ArtCatalog } from '../core/art'
import { checkTower } from '../core/tower'
import { decodeBytes } from '../core/rowArchive'
import { parseFile } from './parse'
import type { World, XYZ } from './data'
import { worldLayout } from './layout'
import { bounds } from './spatial'

function floorView(world: World, floor: number): World {
  if (!floor) return world
  const bottom = 12 * (floor - 1)
  const here = (n: number) => n >= bottom && n < bottom + 12
  return {
    ...world,
    places: world.places.filter((m) => here(m.at[2])),
    bases: world.bases.filter((b) => here(b[2])),
    wires: world.wires?.filter((w) => here(w.from.at[2]) && here(w.to.at[2])),
    paths: world.paths
      .filter(
        (p) =>
          p.points.some((a) => here(a[2])) ||
          (p.lift && p.points.some((a) => a[2] < bottom) && p.points.some((a) => a[2] >= bottom + 12)),
      )
      .map((p) =>
        // Show a short end of each lift at its connected floor. The full view
        // retains the saved height and both directions.
        p.lift
          ? {
              ...p,
              points: p.points.map(([x, y, h]): XYZ => [
                x,
                y,
                Math.min(bottom + 9, Math.max(bottom - 3, h)),
              ]),
            }
          : p,
      ),
  }
}

export function towerLayout(row: TowerFile, floor: number, art?: ArtCatalog | null) {
  const world = parseFile(row.name + '.sbp', decodeBytes(row.main).buffer)
  const flows = checkTower(world, row.distribution)
  const view = floorView(world, floor)
  const frame = { ...bounds(view), x: 0, y: 0, z: floor ? (floor - 1) * 12 : 0, width: 40, depth: 40 }
  const layout = worldLayout(view, frame, art, flows)
  if (floor)
    for (const l of layout.lifts ?? []) {
      const original = world.paths.find((p) => p.id === l.id)!
      const bottom = (floor - 1) * 12
      const hidden = ([, , n]: XYZ) => n < bottom || n >= bottom + 12
      l.clipStart = hidden(original.points[original.lift?.reversed ? 1 : 0])
      l.clipEnd = hidden(original.points[original.lift?.reversed ? 0 : 1])
    }
  layout.world = false
  layout.physical = true
  layout.deckCount = 3
  layout.belt = 1
  layout.height = floor ? 12 : 34
  const pole = world.places.find((p) => p.kind === 'power' && p.at[0] === -14 && p.at[1] === 10)!
  return { layout, world: view, full: world, flows, pole }
}
