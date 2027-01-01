import { useEffect, useState } from 'react'
import { useArt, useLooked, localUrl, type ArtCatalog } from '../core/art'
import { gridPitch, type Atlas, type Basemap } from './land'
import { dropTile, paintDetail, useDetailMap, type DetailMap, type DetailTile } from './realistic'

type Paint = {
  atlas: Atlas
  fog?: Uint8Array
  topo: HTMLCanvasElement
  mask?: HTMLCanvasElement
  coverage?: number
}
export type Terrain = {
  atlas?: Atlas
  paint?: Paint
  art?: ArtCatalog
  detail?: DetailMap
  // The detailed map alone, without the game's own map: no heights, nodes or explored area.
  bare?: boolean
  loading: boolean
  error: string
}
export function useTerrain(fog?: Uint8Array): Terrain {
  const art = useArt()
  const detail = useDetailMap()
  const looked = useLooked()
  const [atlas, set] = useState<Atlas>(),
    [error, fail] = useState('')
  const [paint, draw] = useState<Paint>()
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    set(undefined)
    fail('')
    if (!art?.atlas) return
    const get = async (name: string) => {
      const response = await fetch(localUrl(name + '.bin', art), { signal })
      if (!response.ok) throw new Error('Could not load world data.')
      return response
    }
    void Promise.all([get('atlas').then((r) => r.json()), get('surface').then((r) => r.arrayBuffer())])
      .then(([meta, buffer]) => {
        if (signal.aborted) return
        if (
          !Number.isInteger(meta.size) ||
          meta.size > 4096 ||
          meta.size * meta.size * 2 !== buffer.byteLength ||
          !Array.isArray(meta.nodes)
        )
          throw new Error('Incomplete map cache.')
        set({ ...meta, heights: new Int16Array(buffer) })
      })
      .catch(() => {
        if (!signal.aborted) fail('The game’s map could not be read. Read your game’s pictures again.')
      })
    return () => controller.abort()
  }, [art])
  useEffect(() => {
    draw(undefined)
    if (!atlas) return
    const worker = new Worker(new URL('./atlas.worker.ts', import.meta.url), { type: 'module' })
    const sheet = (pixels: Uint8ClampedArray<ArrayBuffer>) => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = atlas.size
      canvas.getContext('2d')!.putImageData(new ImageData(pixels, atlas.size, atlas.size), 0, 0)
      return canvas
    }
    worker.onmessage = ({ data }) => {
      draw({
        atlas,
        fog,
        topo: sheet(data.shaded),
        mask: data.mask && sheet(data.mask.pixels),
        coverage: data.mask?.coverage,
      })
      worker.terminate()
    }
    worker.onerror = () => fail('Terrain shading unavailable. Try reloading the planner.')
    worker.postMessage({ atlas, fog })
    return () => worker.terminate()
  }, [atlas, fog])
  if (!art?.atlas) return { detail, bare: looked && !!detail, loading: false, error: '' }
  return {
    atlas,
    art,
    detail,
    loading: !error && (!atlas || paint?.atlas !== atlas || paint?.fog !== fog),
    error,
    paint: paint?.fog === fog && paint?.atlas === atlas ? paint : undefined,
  }
}

// The best picture of the world there is.
export const pictureOf = (t: Terrain): Basemap =>
  t.atlas ? (t.detail ? 'real' : 'game') : t.bare ? 'real' : 'plain'

export type TileStore = {
  tiles: Map<string, HTMLImageElement>
  detail: Map<string, DetailTile>
  redraw: () => void
}
export function useTiles() {
  const [revision, update] = useState(0)
  const [store] = useState<TileStore>(() => {
    // Tiles arrive in bursts. Repaint once per frame.
    let frame = 0
    return {
      tiles: new Map(),
      detail: new Map(),
      redraw: () => {
        frame ||= requestAnimationFrame(() => {
          frame = 0
          update((n) => n + 1)
        })
      },
    }
  })
  useEffect(
    () => () => {
      for (const image of store.tiles.values()) image.onload = null
      store.tiles.clear()
      for (const tile of store.detail.values()) dropTile(tile)
      store.detail.clear()
    },
    [store],
  )
  return { store, revision }
}
function tile(
  ctx: CanvasRenderingContext2D,
  store: TileStore,
  art: ArtCatalog,
  id: string,
  x: number,
  y: number,
  w: number,
) {
  const url = localUrl(id + '.png', art)
  const image = store.tiles.get(url)
  if (image) {
    if (image.complete && image.naturalWidth) {
      store.tiles.delete(url)
      store.tiles.set(url, image)
      ctx.drawImage(image, x, y, w + 0.4, w + 0.4)
    }
    return
  }
  if (store.tiles.size > 27) {
    const oldest = store.tiles.keys().next().value!
    store.tiles.get(oldest)!.onload = null
    store.tiles.delete(oldest)
  }
  const img = new Image()
  store.tiles.set(url, img)
  img.onload = store.redraw
  img.src = url
}
export function paintTerrain(
  ctx: CanvasRenderingContext2D,
  t: Terrain,
  store: TileStore,
  mode: Basemap,
  restricted: boolean,
  k: number,
  tx: number,
  ty: number,
  w: number,
  h: number,
  density = 1,
) {
  const { art, atlas, paint } = t
  if (mode === 'real' && t.bare && t.detail) {
    ctx.fillStyle = '#212b38'
    ctx.fillRect(0, 0, w, h)
    paintDetail(ctx, store, t.detail, k, tx, ty, w, h, density)
    return
  }
  if (mode === 'plain' || !atlas || !art) return
  const x = tx + atlas.left * k,
    y = ty + atlas.top * k,
    d = atlas.width * k
  ctx.fillStyle = '#212b38'
  ctx.fillRect(0, 0, w, h)
  if (restricted && !paint?.mask) return
  if (mode === 'real' && t.detail) paintDetail(ctx, store, t.detail, k, tx, ty, w, h, density)
  if (mode === 'topo' && paint) ctx.drawImage(paint.topo, x, y, d, d)
  if (mode === 'game') {
    for (const n of [2, 8]) {
      if (n === 8 && d < Math.max(3000, w * 2.8, h * 2.8)) continue
      const step = d / n
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const a = x + i * step,
            b = y + j * step
          if (a > w || b > h || a + step < 0 || b + step < 0) continue
          tile(ctx, store, art, (n === 2 ? 'map' : 'detail') + '-' + i + '-' + j, a, b, step)
        }
    }
  }
  if (restricted && paint?.mask) {
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(paint.mask, x, y, d, d)
    ctx.imageSmoothingEnabled = true
  }
}

export function paintGrid(
  ctx: CanvasRenderingContext2D,
  k: number,
  tx: number,
  ty: number,
  w: number,
  h: number,
  light: boolean,
  strength = 1,
) {
  // World-grid centers sit on multiples of eight meters. Boundaries lie 4 m either side.
  if (!Number.isFinite(k) || k <= 0) return 0
  const pitch = gridPitch(k)
  const lines = (interval: number, opacity: number, thick: number) => {
    ctx.beginPath()
    const step = interval * k
    const start = (n: number) => (((n - 4 * k) % step) + step) % step
    for (let x = start(tx); x <= w; x += step) {
      ctx.moveTo(x, 0)
      ctx.lineTo(x, h)
    }
    for (let y = start(ty); y <= h; y += step) {
      ctx.moveTo(0, y)
      ctx.lineTo(w, y)
    }
    ctx.lineWidth = thick
    ctx.globalAlpha = opacity * strength
    ctx.strokeStyle = light ? '#f9fbfe' : '#2b384e'
    ctx.stroke()
  }
  lines(pitch, 0.23, 0.8)
  lines(pitch * 10, 0.43, 1.3)
  ctx.globalAlpha = 1
  return pitch
}
