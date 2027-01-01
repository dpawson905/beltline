import type { Plugin, Connect } from 'vite'
import { isLocal } from './local-art.ts'
import { buildRows, buildTower } from './native.ts'

export function localBlueprints(): Plugin {
  const handle: Connect.NextHandleFunction = async (req, res, next) => {
    if (req.url !== '/__beltline/blueprints') {
      next()
      return
    }
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const end = (code: number) => {
      res.statusCode = code
      res.end()
    }
    if (
      req.method !== 'POST' ||
      req.headers['x-beltline-local'] !== 'preview-rows' ||
      req.headers['sec-fetch-site'] !== 'same-origin' ||
      req.headers['content-type'] !== 'application/json' ||
      !req.headers.origin ||
      !isLocal(req)
    ) {
      end(403)
      return
    }
    try {
      let bytes = 0
      const chunks: Buffer[] = []
      for await (const chunk of req) {
        bytes += chunk.length
        if (bytes > 32768) {
          end(413)
          return
        }
        chunks.push(chunk)
      }
      const q = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const result =
        Object.keys(q).length === 1 &&
        (q.tower === 'manifold' ||
          q.tower === 'balanced' ||
          q.tower === 'starter' ||
          q.tower === 'dedicated')
          ? await buildTower(q.tower)
          : await buildRows(q)
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(result))
    } catch {
      end(400)
    }
  }
  return {
    name: 'beltline-blueprint-rows',
    configureServer(s) {
      s.middlewares.use(handle)
    },
    configurePreviewServer(s) {
      s.middlewares.use(handle)
    },
  }
}
