import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import type { Plugin, Connect } from 'vite'

// The development and preview servers may stream an existing per-user cache to
// a same-origin local browser. No assets become part of the Vite module graph.
const folder =
  process.env.BELTLINE_ART ||
  join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'beltline', 'v1')
export function isLocal(req: Parameters<Connect.NextHandleFunction>[0]) {
  const host = req.headers.host ?? ''
  return (
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') &&
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) &&
    (!req.headers['sec-fetch-site'] ||
      ['same-origin', 'none'].includes(String(req.headers['sec-fetch-site']))) &&
    (!req.headers.origin || ['http://' + host, 'https://' + host].includes(req.headers.origin))
  )
}
const transport: Connect.NextHandleFunction = async (req, res, next) => {
  const path = req.url?.split('?')[0] ?? ''
  if (!path.startsWith('/__beltline/art/')) {
    next()
    return
  }
  const filename = path.slice(16)
  const fail = (status: number) => {
    res.statusCode = status
    res.end()
  }
  if (!['GET', 'HEAD'].includes(req.method ?? '') || !isLocal(req)) {
    fail(403)
    return
  }
  if (!/^(manifest\.json|[\w-]{1,200}\.(png|bin))$/.test(filename)) {
    fail(404)
    return
  }
  const file = join(folder, filename)
  const info = await lstat(file).catch(() => null)
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  const manifest = filename === 'manifest.json'
  if (!info?.isFile()) {
    if (!manifest) {
      fail(404)
      return
    }
    res.setHeader('Content-Type', 'application/json')
    res.end('null')
    return
  }
  res.setHeader('Cache-Control', manifest ? 'private, no-store' : 'private, max-age=86400')
  res.setHeader(
    'Content-Type',
    manifest ? 'application/json' : filename.endsWith('.png') ? 'image/png' : 'application/octet-stream',
  )
  if (filename.endsWith('.bin')) res.setHeader('Content-Encoding', 'gzip')
  res.setHeader('Content-Length', info.size)
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res)
}
export function localArt(): Plugin {
  return {
    name: 'beltline-local-art',
    configureServer(s) {
      s.middlewares.use(transport)
    },
    configurePreviewServer(s) {
      s.middlewares.use(transport)
    },
  }
}
