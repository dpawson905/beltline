import { useEffect, useState } from 'react'
import { assets } from '../core/desktop'
import type { TileStore } from './atlas'
import type { World } from './data'

// The optional detailed map, prepared by `npm run map`. All lengths in meters.
export type DetailMap = {
  revision: string
  zoom: [number, number]
  origin: [number, number]
  border: [number, number, number, number]
  metersPerPixel: number
  credit: { text: string; url: string }
}
const TILE = 512
const numbers = (v: unknown, n: number) =>
  Array.isArray(v) && v.length === n && v.every((x) => Number.isFinite(x))
export function readDetail(data: unknown): DetailMap | undefined {
  const m = data as (DetailMap & { version: number }) | null
  if (
    m?.version !== 1 ||
    !numbers(m.zoom, 2) ||
    !numbers(m.origin, 2) ||
    !numbers(m.border, 4) ||
    !(m.metersPerPixel > 0) ||
    typeof m.credit?.text !== 'string' ||
    !/^https:\/\//.test(m.credit.url)
  )
    return
  return m
}
// Lets every open map know that there is a new one.
const waiting = new Set<() => void>()
export const refreshMap = () => waiting.forEach((f) => f())
export function useDetailMap() {
  const [map, set] = useState<DetailMap>()
  const [turn, again] = useState(0)
  useEffect(() => {
    const look = () => again((n) => n + 1)
    waiting.add(look)
    return () => {
      waiting.delete(look)
    }
  }, [])
  useEffect(() => {
    const stop = new AbortController()
    fetch(assets + '/map/manifest.json', { signal: stop.signal, cache: 'no-store' })
      .then((r) => (r.ok && r.headers.get('Content-Type')?.includes('json') ? r.json() : null))
      .then((data) => !stop.signal.aborted && set(readDetail(data)))
      .catch(() => {
        /* The map is optional. */
      })
    return () => stop.abort()
  }, [turn])
  return map
}
// The level whose pixels are closest to, but not much coarser than, the screen's.
export function levelFor(m: DetailMap, pixelsPerMeter: number) {
  const z = Math.ceil(Math.log2(m.metersPerPixel * pixelsPerMeter) - 0.2)
  return Math.max(m.zoom[0], Math.min(m.zoom[1], Number.isFinite(z) ? z : m.zoom[0]))
}
export type Box = { x0: number; y0: number; x1: number; y1: number }
export function tilesIn(m: DetailMap, z: number, view: Box) {
  const span = (TILE * m.metersPerPixel) / 2 ** z
  const [left, top, right, bottom] = m.border
  const range = (from: number, to: number, origin: number) => [
    Math.floor((from - origin) / span),
    Math.ceil((to - origin) / span) - 1,
  ]
  const [ax, bx] = range(Math.max(view.x0, left), Math.min(view.x1, right), m.origin[0]),
    [ay, by] = range(Math.max(view.y0, top), Math.min(view.y1, bottom), m.origin[1])
  const list: [number, number][] = []
  for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) list.push([x, y])
  return { span, list }
}
// A tile on its way, ready to draw, or missing. Pictures are unpacked away from the
// thread that draws, so the map keeps moving while they arrive.
export type DetailTile = { image?: ImageBitmap; stop?: AbortController; missing?: boolean }
const AT_ONCE = 12
const urlOf = (m: DetailMap, z: number, x: number, y: number) =>
  `${assets}/map/${z}/${x}/${y}?v=${m.revision}`
function request(store: TileStore, url: string) {
  const stop = new AbortController()
  const tile: DetailTile = { stop }
  store.detail.set(url, tile)
  fetch(url, { signal: stop.signal })
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
    .then((data) => createImageBitmap(data))
    .then((image) => {
      if (stop.signal.aborted) image.close()
      else tile.image = image
    })
    .catch(() => {
      tile.missing = !stop.signal.aborted
    })
    .finally(() => {
      tile.stop = undefined
      if (!stop.signal.aborted) store.redraw()
    })
}
export function dropTile(tile: DetailTile) {
  tile.stop?.abort()
  tile.image?.close()
}
function ready(store: TileStore, url: string) {
  const tile = store.detail.get(url)
  if (!tile?.image) return
  // Most recently used tiles go last.
  store.detail.delete(url)
  store.detail.set(url, tile)
  return tile.image
}
// Tiles to fetch for a view: one coarse backdrop first, then the middle of the screen outward.
export function tilesWanted(m: DetailMap, z: number, view: Box) {
  const { span, list } = tilesIn(m, z, view)
  const low = Math.max(m.zoom[0], Math.min(z, 3))
  const mx = ((view.x0 + view.x1) / 2 - m.origin[0]) / span - 0.5,
    my = ((view.y0 + view.y1) / 2 - m.origin[1]) / span - 0.5
  const near = list.toSorted(
    (a, b) => Math.hypot(a[0] - mx, a[1] - my) - Math.hypot(b[0] - mx, b[1] - my),
  )
  const wanted = near.map(([x, y]) => [z, x, y] as const)
  if (low === z) return wanted
  return [...tilesIn(m, low, view).list.map(([x, y]) => [low, x, y] as const), ...wanted]
}
export function paintDetail(
  ctx: CanvasRenderingContext2D,
  store: TileStore,
  m: DetailMap,
  k: number,
  tx: number,
  ty: number,
  w: number,
  h: number,
  density: number,
) {
  const view = { x0: -tx / k, y0: -ty / k, x1: (w - tx) / k, y1: (h - ty) / k }
  const z = levelFor(m, k * density)
  const wanted = tilesWanted(m, z, view).map(([a, x, y]) => urlOf(m, a, x, y))
  const keep = new Set(wanted)
  let busy = 0
  for (const [url, tile] of store.detail) {
    if (!tile.stop) continue
    if (keep.has(url)) busy++
    else {
      // The view moved on before this one arrived.
      dropTile(tile)
      store.detail.delete(url)
    }
  }
  for (const url of wanted) {
    if (busy >= AT_ONCE) break
    if (store.detail.has(url)) continue
    request(store, url)
    busy++
  }
  ctx.save()
  ctx.beginPath()
  const [left, top, right, bottom] = m.border
  ctx.rect(tx + left * k, ty + top * k, (right - left) * k, (bottom - top) * k)
  ctx.clip()
  ctx.imageSmoothingQuality = 'medium'
  const { span, list } = tilesIn(m, z, view)
  const size = span * k
  for (const [x, y] of list) {
    const a = tx + (m.origin[0] + x * span) * k,
      b = ty + (m.origin[1] + y * span) * k
    // A slight overlap hides seams between tiles.
    const image = ready(store, urlOf(m, z, x, y))
    if (image) {
      ctx.drawImage(image, a, b, size + 0.5, size + 0.5)
      continue
    }
    // Until a tile arrives, stretch the part of a coarser one that covers it.
    for (let up = 1; z - up >= m.zoom[0]; up++) {
      const n = 2 ** up
      const parent = ready(store, urlOf(m, z - up, x >> up, y >> up))
      if (!parent) continue
      const part = TILE / n
      ctx.drawImage(parent, (x % n) * part, (y % n) * part, part, part, a, b, size + 0.5, size + 0.5)
      break
    }
    // After zooming out, the sharper tiles from before still fit.
    if (z < m.zoom[1])
      for (const [i, j] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ]) {
        const child = ready(store, urlOf(m, z + 1, x * 2 + i, y * 2 + j))
        if (child)
          ctx.drawImage(child, a + (i * size) / 2, b + (j * size) / 2, size / 2 + 0.5, size / 2 + 0.5)
      }
  }
  ctx.restore()
  const limit = Math.max(160, wanted.length * 2)
  for (const [url, tile] of store.detail) {
    if (store.detail.size <= limit) break
    if (keep.has(url)) continue
    dropTile(tile)
    store.detail.delete(url)
  }
}

export type Landmark = NonNullable<World['landmarks']>[number]
const looks: Record<Landmark['kind'], { name: string; many: string; icon: string }> = {
  hub: { name: 'HUB', many: 'HUBs', icon: 'M3 11 12 4l9 7M5 10v10h14V10M10 20v-6h4v6' },
  elevator: { name: 'Space Elevator', many: 'Space Elevators', icon: 'M12 21V6M6 11l6-6 6 6M5 3h14' },
  mam: { name: 'MAM', many: 'MAMs', icon: 'M9 3h6M10 3v6L5 19q-1 2 1 2h12q2 0 1-2L14 9V3M7.500 15h9' },
  sink: { name: 'AWESOME Sink', many: 'AWESOME Sinks', icon: 'M12 3v11M7 9l5 5 5-5M4 15v5h16v-5' },
  train: {
    name: 'Train',
    many: 'trains',
    icon: 'M6 4h12v12H6zM6 10h12M8 16l-2 4M16 16l2 4M9 13h.01M15 13h.01',
  },
  player: { name: 'You', many: 'Players', icon: 'M12 3l7 17-7-4-7 4z' },
}
// Combine same-type markers whose labels would sit on top of each other.
export function groupLandmarks(marks: { mark: Landmark; x: number; y: number }[]) {
  const groups: { mark: Landmark; x: number; y: number; count: number }[] = []
  for (const m of marks) {
    const near = groups.find(
      (g) =>
        g.mark.kind === m.mark.kind &&
        !m.mark.name &&
        !g.mark.name &&
        Math.abs(g.x - m.x) < 60 &&
        Math.abs(g.y - m.y) < 24,
    )
    if (near) near.count++
    else groups.push({ ...m, count: 1 })
  }
  return groups
}
export function paintLandmarks(
  ctx: CanvasRenderingContext2D,
  marks: Landmark[],
  sx: (n: number) => number,
  sy: (n: number) => number,
  w: number,
  h: number,
  k: number,
) {
  // Rarer places claim their space before the many sinks, and are drawn over them.
  const order = ['player', 'hub', 'elevator', 'mam', 'train', 'sink']
  const shown = marks.flatMap((mark) => {
    if (mark.kind === 'sink' && k < 0.2) return []
    const x = sx(mark.at[0]),
      y = sy(mark.at[1])
    return x > -40 && y > -40 && x < w + 40 && y < h + 40 ? [{ mark, x, y }] : []
  })
  ctx.save()
  ctx.font = '680 14px Inter, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = ctx.lineCap = 'round'
  const labels: Box[] = []
  // Markers first, so no label is hidden by its neighbor.
  const groups = groupLandmarks(shown).sort(
    (a, b) => order.indexOf(a.mark.kind) - order.indexOf(b.mark.kind),
  )
  for (const { mark, x, y, count } of groups.toReversed()) {
    const you = mark.kind === 'player'
    const r = k < 0.2 && !you ? 10 : 14
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = '#12161d'
    ctx.fill()
    ctx.lineWidth = 2.5
    ctx.strokeStyle = you ? '#fff' : mark.kind === 'train' ? '#6fe5d0' : '#ff9a4a'
    ctx.stroke()
    ctx.save()
    ctx.translate(x, y)
    if (you) ctx.rotate(mark.yaw + Math.PI / 2)
    const s = (r / 14) * 0.72
    ctx.scale(s, s)
    ctx.translate(-12, -12)
    const icon = new Path2D(looks[mark.kind].icon)
    ctx.lineWidth = 2.2
    ctx.strokeStyle = ctx.fillStyle = '#fff'
    if (you) ctx.fill(icon)
    ctx.stroke(icon)
    ctx.restore()
    if (count > 1) {
      ctx.beginPath()
      ctx.arc(x + r * 0.85, y - r * 0.85, 8, 0, Math.PI * 2)
      ctx.fillStyle = '#ff9a4a'
      ctx.fill()
      ctx.fillStyle = '#12161d'
      ctx.font = '750 11px Inter, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(String(count), x + r * 0.85, y - r * 0.85 + 0.5)
    }
  }
  ctx.font = '680 14px Inter, sans-serif'
  ctx.textAlign = 'left'
  for (const { mark, x, y, count } of groups) {
    // There are many sinks, so their names wait until you are close.
    if (mark.kind === 'sink' && k < 0.8) continue
    const look = looks[mark.kind]
    const text = count > 1 ? `${count} ${look.many}` : (mark.name?.slice(0, 28) ?? look.name)
    const at = {
      x0: x + 20 + (count > 1 ? 6 : 0),
      y0: y - 9,
      x1: x + 24 + ctx.measureText(text).width,
      y1: y + 9,
    }
    if (labels.some((b) => b.x0 < at.x1 && b.x1 > at.x0 && b.y0 < at.y1 && b.y1 > at.y0)) continue
    labels.push(at)
    ctx.lineWidth = 4
    ctx.strokeStyle = '#10141be0'
    ctx.strokeText(text, x + 21, y)
    ctx.fillStyle = '#fff'
    ctx.fillText(text, x + 21, y)
  }
  ctx.restore()
}
