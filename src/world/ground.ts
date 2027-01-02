import { paintTerrain, pictureOf, type Terrain, type TileStore } from './atlas'
import type { World } from './data'
import { findStacks } from './floors'
import { elevation, explored } from './land'
import { dropTile } from './realistic'
import type { Ground, Layout } from '../scene/layout'

type Frame = { x: number; y: number; z: number; width: number; depth: number }

/** The real land below and around a part of the world. */
export function groundOf(
  terrain: Terrain,
  world: World,
  frame: Frame,
  limit: boolean,
): Ground | undefined {
  const { atlas } = terrain
  if (!atlas || world.source !== 'save') return
  const span = Math.max(frame.width, frame.depth) * 1.5 + 160
  const left = frame.x - span / 2,
    top = frame.y - span / 2
  const size = Math.min(420, Math.max(64, Math.ceil(span / 3.5)))
  const step = span / (size - 1)
  const heights = new Float32Array(size * size)
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      const x = left + col * step,
        y = top + row * step
      const z = elevation(atlas, x, y)
      heights[row * size + col] =
        z === undefined || (limit && !explored(atlas, world.fog, x, y)) ? NaN : z - frame.z
    }
  // The land is only known every few meters. Keep it from growing through a floor.
  const press = (x: number, y: number, r: number, z: number) => {
    const reach = r + step
    for (let row = Math.ceil((y - reach - top) / step); row <= (y + reach - top) / step; row++)
      for (let col = Math.ceil((x - reach - left) / step); col <= (x + reach - left) / step; col++) {
        if (row < 0 || col < 0 || row >= size || col >= size) continue
        const i = row * size + col
        if (heights[i] > z - frame.z) heights[i] = z - frame.z
      }
  }
  for (const [x, y, z, , h] of world.bases) press(x, y, 4, z - (h ?? 1) / 2 - 0.1)
  for (const p of world.places)
    if (p.kind === 'machine') press(p.at[0], p.at[1], Math.min(p.size[0], p.size[1]) / 2, p.at[2] - 0.1)
  for (const { points, kind } of world.paths)
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]]
      const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3) || 1
      for (let j = 0; j <= n; j++) {
        const [x, y, z] = a.map((v, c) => v + ((b[c] - v) * j) / n)
        press(x, y, 0, z - (kind === 'pipe' ? 0.9 : 0.5))
      }
    }
  return {
    x: 0,
    z: 0,
    span,
    size,
    heights,
    paint(changed) {
      const canvas = document.createElement('canvas')
      const pixels = (canvas.width = canvas.height = span > 1400 ? 4096 : 2048)
      const ctx = canvas.getContext('2d')!
      const k = pixels / span
      let wait = 0
      const store: TileStore = {
        tiles: new Map(),
        detail: new Map(),
        // Pictures arrive in bursts, and each new drawing goes to the graphics card.
        redraw: () => {
          wait ||= window.setTimeout(() => {
            wait = 0
            draw()
            changed()
          }, 150)
        },
      }
      const draw = () =>
        paintTerrain(
          ctx,
          terrain,
          store,
          pictureOf(terrain),
          limit,
          k,
          -left * k,
          -top * k,
          pixels,
          pixels,
        )
      draw()
      return {
        canvas,
        stop() {
          clearTimeout(wait)
          for (const image of store.tiles.values()) image.onload = null
          for (const tile of store.detail.values()) dropTile(tile)
          store.tiles.clear()
          store.detail.clear()
        },
      }
    },
  }
}

/** The largest building with floors, when the world around it is much wider. */
export function firstLook(world: World, frame: Frame): Layout['focus'] {
  const [s] = findStacks(world)
  if (!s) return
  const size = Math.max(s.width, s.depth) * 1.25
  if (size * 2 > Math.max(frame.width, frame.depth)) return
  return { at: [s.x - frame.x, (s.floors[0].z + s.floors.at(-1)!.z) / 2 - frame.z, s.y - frame.y], size }
}
