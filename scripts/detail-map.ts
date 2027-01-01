// Prepares the optional detailed map. The source file only holds the sharpest
// level, so this draws the smaller levels the map needs when zoomed out.
//   npm run map                 build from a file you already have
//   npm run map -- --download   fetch it first from ficsit-atlas.com (1.3 GB)
//   npm run map -- --sharp      also fetch the 4 cm level for close-ups (5 GB)
//   npm run map -- --rebuild    draw the smaller levels again
import { createServer } from 'node:http'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { chromium } from '@playwright/test'
import { chromiumOptions } from './chromium'
import { MAP_FILE, SHARP_FILE, mapFolder } from './local-map'
import { openTiles } from './pmtiles'

const site = 'https://tiles.ficsit-atlas.com/v2/downloads/'
const file = join(mapFolder, MAP_FILE),
  sharp = join(mapFolder, SHARP_FILE),
  manifest = join(mapFolder, 'manifest.json')
await mkdir(mapFolder, { recursive: true })
async function download(name: string) {
  const path = join(mapFolder, name),
    part = path + '.part'
  const have = (await stat(part).catch(() => null))?.size ?? 0
  const r = await fetch(site + name, { headers: have ? { Range: `bytes=${have}-` } : {} })
  if (!r.ok || !r.body) throw new Error('Could not download the map: ' + r.status)
  console.log(`Downloading ${name}. This can take a few minutes.`)
  await pipeline(
    Readable.fromWeb(r.body as never),
    createWriteStream(part, { flags: r.status === 206 ? 'a' : 'w' }),
  )
  await rename(part, path)
}
if (!existsSync(file)) {
  if (!process.argv.includes('--download')) {
    console.error(`No map file yet. Run "npm run map -- --download" to fetch it from ${site} (1.3 GB).`)
    process.exit(1)
  }
  await download(MAP_FILE)
}
if (!existsSync(sharp) && process.argv.includes('--sharp')) await download(SHARP_FILE)
const tiles = await openTiles(file)
type Level = { cm_per_px: number; border_px: number[] }
const grid = tiles.meta.grid as {
  grid_origin_cm: number[]
  border_cm: number[]
  levels: Record<string, Level>
}
const level = grid?.levels?.['8']
if (tiles.zoom[1] !== 8 || level?.cm_per_px !== 8 || grid.border_cm.length !== 4)
  throw new Error('This map file has a different layout than expected.')

let closest = 8
if (existsSync(sharp)) {
  const extra = await openTiles(sharp)
  const g = extra.meta.grid as typeof grid
  await extra.close()
  // Both files must describe the same ground, or close-ups would shift.
  if (
    extra.zoom[1] !== 9 ||
    g?.levels?.['9']?.cm_per_px !== 4 ||
    String(g.grid_origin_cm) !== String(grid.grid_origin_cm) ||
    String(g.border_cm) !== String(grid.border_cm)
  )
    throw new Error('The 4 cm map does not match the 8 cm map.')
  closest = 9
}
const describe = () =>
  writeFile(
    manifest,
    JSON.stringify({
      version: 1,
      revision: Date.now().toString(36),
      zoom: [2, closest],
      // Meters. Each pixel at zoom 0 covers 20.48 m.
      origin: grid.grid_origin_cm.map((n) => n / 100),
      border: grid.border_cm.map((n) => n / 100),
      metersPerPixel: (level.cm_per_px / 100) * 256,
      credit: { text: 'Map rendered by FICSIT Atlas', url: 'https://ficsit-atlas.com' },
    }),
  )
if (existsSync(manifest) && !process.argv.includes('--rebuild')) {
  await tiles.close()
  await describe()
  console.log(`The map is ready at ${closest === 9 ? 4 : 8} cm per pixel. Reload Beltline.`)
  process.exit(0)
}

const work = join(mapFolder, 'levels.new'),
  done = join(mapFolder, 'levels')
await rm(work, { recursive: true, force: true })
await mkdir(work)
const named = /^\/(\d)-(\d{1,3})-(\d{1,3})$/
const server = createServer(async (req, res) => {
  const m = named.exec(req.url ?? '')
  try {
    if (!m) {
      res.setHeader('Content-Type', 'text/html')
      res.end('<!doctype html>')
      return
    }
    const [z, x, y] = m.slice(1).map(Number)
    const path = join(work, `${z}-${x}-${y}.webp`)
    if (req.method === 'POST') {
      const parts: Buffer[] = []
      for await (const part of req) parts.push(part as Buffer)
      await writeFile(path, Buffer.concat(parts))
      res.end()
      return
    }
    const tile =
      z === 8
        ? await tiles.read(z, x, y)
        : await import('node:fs/promises').then((f) => f.readFile(path).catch(() => undefined))
    res.statusCode = tile ? 200 : 204
    if (tile) res.setHeader('Content-Type', z === 8 ? 'image/avif' : 'image/webp')
    res.end(tile)
  } catch (e) {
    res.statusCode = 500
    res.end(String(e))
  }
})
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
const { port } = server.address() as { port: number }
const browser = await chromium.launch(chromiumOptions())

// Draw 8 × 8 tiles of one level at half size, then halve twice more.
const block = async ([z, bx, by, steps]: number[]) => {
  const across = 2 ** steps
  let canvas = new OffscreenCanvas(across * 256, across * 256)
  let c = canvas.getContext('2d')!
  let any = false
  await Promise.all(
    Array.from({ length: across * across }, async (_, i) => {
      const x = i % across,
        y = Math.floor(i / across)
      const r = await fetch(`/${z}-${bx * across + x}-${by * across + y}`)
      if (r.status === 204) return
      if (!r.ok) throw new Error(await r.text())
      const image = await createImageBitmap(await r.blob(), {
        resizeWidth: 256,
        resizeHeight: 256,
        resizeQuality: 'high',
      })
      any = true
      c.drawImage(image, x * 256, y * 256)
      image.close()
    }),
  )
  if (!any) return
  for (let s = 1; s <= steps; s++) {
    const n = 2 ** (steps - s)
    const tile = new OffscreenCanvas(512, 512),
      t = tile.getContext('2d')!
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        t.clearRect(0, 0, 512, 512)
        t.drawImage(canvas, -x * 512, -y * 512)
        const body = await tile.convertToBlob({ type: 'image/webp', quality: 0.86 })
        const r = await fetch(`/${z - s}-${bx * n + x}-${by * n + y}`, { method: 'POST', body })
        if (!r.ok) throw new Error(await r.text())
      }
    if (s === steps) break
    const half = new OffscreenCanvas(canvas.width / 2, canvas.height / 2)
    const h = half.getContext('2d')!
    h.imageSmoothingQuality = 'high'
    h.drawImage(canvas, 0, 0, half.width, half.height)
    canvas = half
    c = h
  }
}
try {
  for (const z of [8, 5]) {
    const across = 2 ** (z - 3)
    const [a, b, d, e] = level.border_px.map((n) => n / 2 ** (8 - z) / 4096)
    const jobs: number[][] = []
    for (let y = Math.floor(b); y < Math.min(across, Math.ceil(e)); y++)
      for (let x = Math.floor(a); x < Math.min(across, Math.ceil(d)); x++) jobs.push([z, x, y, 3])
    const total = jobs.length
    await Promise.all(
      Array.from({ length: Math.min(6, total) }, async () => {
        const page = await (await browser.newContext()).newPage()
        await page.goto(`http://127.0.0.1:${port}/`)
        // tsx may wrap named functions with this helper.
        await page.evaluate('globalThis.__name = (f) => f')
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          await page.evaluate(block, job)
          if (jobs.length % 50 === 0) console.log(`Level ${z - 1}: ${total - jobs.length} of ${total}`)
        }
      }),
    )
  }
} finally {
  await browser.close()
  server.close()
  await tiles.close()
}
await rm(done, { recursive: true, force: true })
await rename(work, done)
await describe()
console.log('The detailed map is ready. Reload Beltline and choose Realistic map.')
