import { lstat, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Connect, Plugin } from 'vite'
import { isLocal } from './local-art.ts'
import { openTiles, type TileFile } from './pmtiles.ts'

// The optional detailed map: a file from ficsit-atlas.com plus smaller zoom
// levels made by `npm run map`. It stays in the user's cache, never in a build.
export const mapFolder =
  process.env.BELTLINE_MAP ||
  join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'beltline', 'atlas')
export const MAP_FILE = 'map_8cm.pmtiles'
// An optional second file adds one closer level.
export const SHARP_FILE = 'map_4cm.pmtiles'
const files: Record<number, string> = { 8: MAP_FILE, 9: SHARP_FILE }
const sources = new Map<number, Promise<TileFile>>()
function sourceFor(z: number) {
  let source = sources.get(z)
  if (!source) {
    source = openTiles(join(mapFolder, files[z]))
    sources.set(z, source)
    // Try again later if the file is not there yet.
    source.catch(() => sources.delete(z))
  }
  return source
}

const transport: Connect.NextHandleFunction = async (req, res, next) => {
  const path = req.url?.split('?')[0] ?? ''
  if (!path.startsWith('/__beltline/map/')) return next()
  const send = (status: number, type?: string, body?: Buffer | string, cache = 'private, no-store') => {
    res.statusCode = status
    res.setHeader('Cache-Control', cache)
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (type) res.setHeader('Content-Type', type)
    res.end(body)
  }
  if (req.method !== 'GET' || !isLocal(req)) return send(403)
  const name = path.slice(16)
  try {
    if (name === 'manifest.json')
      return send(
        200,
        'application/json',
        await readFile(join(mapFolder, 'manifest.json')).catch(() => 'null'),
      )
    const m = /^(\d)\/(\d{1,3})\/(\d{1,3})$/.exec(name)
    if (!m) return send(404)
    const [z, x, y] = m.slice(1).map(Number)
    const keep = 'private, max-age=604800'
    if (z < 8) {
      const file = join(mapFolder, 'levels', `${z}-${x}-${y}.webp`)
      if (!(await lstat(file).catch(() => null))?.isFile()) return send(404)
      return send(200, 'image/webp', await readFile(file), keep)
    }
    const tile = files[z] ? await (await sourceFor(z)).read(z, x, y) : undefined
    if (tile) send(200, 'image/avif', tile, keep)
    else send(404)
  } catch {
    send(404)
  }
}
export function localMap(): Plugin {
  return {
    name: 'beltline-local-map',
    configureServer(s) {
      s.middlewares.use(transport)
    },
    configurePreviewServer(s) {
      s.middlewares.use(transport)
    },
  }
}
