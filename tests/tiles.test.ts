import { afterEach, expect, it, vi } from 'vitest'
import { paintDetail, tilesWanted, type DetailMap } from '../src/world/realistic'
import type { TileStore } from '../src/world/atlas'

const map: DetailMap = {
  revision: 'r',
  zoom: [0, 8],
  origin: [0, 0],
  border: [0, 0, 5120, 5120],
  metersPerPixel: 10,
  credit: { text: '', url: 'https://example.com' },
}
const ctx = new Proxy({}, { get: () => () => {}, set: () => true }) as CanvasRenderingContext2D
afterEach(() => vi.unstubAllGlobals())

it('asks for a backdrop first, then the middle of the screen', () => {
  const view = { x0: 0, y0: 0, x1: 480, y1: 480 }
  const list = tilesWanted(map, 5, view)
  expect(list[0]).toEqual([3, 0, 0])
  expect(list[1]).toEqual([5, 1, 1])
  expect(new Set(list.map(String)).size).toBe(list.length)
})
it('limits requests and drops those the view has left behind', () => {
  const signals: AbortSignal[] = []
  vi.stubGlobal('fetch', (_: string, o: { signal: AbortSignal }) => {
    signals.push(o.signal)
    return new Promise(() => {})
  })
  const store: TileStore = { tiles: new Map(), detail: new Map(), redraw: () => {} }
  paintDetail(ctx, store, map, 3.2, 0, 0, 4000, 4000, 1)
  expect(signals).toHaveLength(12)
  paintDetail(ctx, store, map, 3.2, 0, 0, 4000, 4000, 1)
  expect(signals).toHaveLength(12)
  paintDetail(ctx, store, map, 3.2, -11000, -11000, 4000, 4000, 1)
  expect(signals.slice(0, 12).filter((s) => s.aborted).length).toBeGreaterThan(8)
  expect([...store.detail.values()].filter((t) => t.stop)).toHaveLength(12)
})
