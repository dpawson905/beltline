import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'
import type { Connect, Plugin } from 'vite'
import type { DesignFile } from '../src/builder/file.ts'
import { DesignError } from './design.ts'
import { isLocal } from './local-art.ts'
import { publish, snapshots, userFolder } from './local-saves.ts'
import { buildDesign } from './native.ts'

// The save header is plain: three numbers, then the save, map, options and
// session names. Save names appear from header version 14.
export function sessionName(head: Buffer) {
  try {
    let at = 12
    const text = () => {
      const n = head.readInt32LE(at)
      at += 4
      const size = n < 0 ? -n * 2 : n
      if (size > 2048 || at + size > head.length) throw new Error('Too long')
      const s = head.toString(n < 0 ? 'utf16le' : 'latin1', at, at + size).replace(/\0$/, '')
      at += size
      return s
    }
    for (let skip = head.readInt32LE(0) >= 14 ? 3 : 2; skip > 0; skip--) text()
    return text() || undefined
  } catch {
    return undefined
  }
}
async function sessions(root: string) {
  const names = new Set<string>()
  for (const entry of (await snapshots(root)).slice(0, 60)) {
    const file = await open(entry.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(
      () => undefined,
    )
    if (!file) continue
    try {
      const head = Buffer.alloc(8192)
      await file.read(head, 0, head.length, 0)
      const name = sessionName(head)
      if (name && safe(name)) names.add(name)
    } finally {
      await file.close()
    }
  }
  return [...names]
}
const safe = (name: string) =>
  // eslint-disable-next-line no-control-regex
  name.length <= 100 && !/[<>:"/\\|?*\x00-\x1f]|^\.*$|[. ]$/.test(name)

// The game reads blueprints from a folder named after the session. Add new
// files there. An existing blueprint is never replaced.
export async function publishDesign(root: string, session: string, file: DesignFile) {
  if (!safe(session)) throw new DesignError('That session name cannot be used.')
  const top = join(root, 'blueprints'),
    folder = join(top, session)
  await mkdir(folder, { recursive: true })
  for (const path of [top, folder])
    if ((await lstat(path)).isSymbolicLink()) throw new DesignError('That folder is a link.')
  for (let n = 1; n < 100; n++) {
    const name = file.name + (n > 1 ? ' ' + n : '')
    if (await lstat(join(folder, name + '.sbp')).catch(() => undefined)) continue
    try {
      await publish(folder, name + '.sbpcfg', Buffer.from(file.config, 'base64'))
      await publish(folder, name + '.sbp', Buffer.from(file.main, 'base64'))
      return name
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
  }
  throw new DesignError('Too many blueprints share this name. Rename the design.')
}
async function body(req: IncomingMessage) {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > 262144) throw new DesignError('This design is too large.')
    parts.push(part)
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8')) as { design?: unknown; session?: unknown }
}

export function localDesigns(): Plugin {
  const handle: Connect.NextHandleFunction = async (req, res, next) => {
    if (req.url !== '/__beltline/design') {
      next()
      return
    }
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const json = (status: number, value: unknown) => {
      res.statusCode = status
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(value))
    }
    const action = req.headers['x-beltline-local']
    const list = req.method === 'GET' && action === 'list-sessions'
    const post =
      req.method === 'POST' &&
      !!req.headers.origin &&
      req.headers['content-type'] === 'application/json' &&
      (action === 'build-design' || action === 'send-design')
    if (!(list || post) || !isLocal(req) || req.headers['sec-fetch-site'] !== 'same-origin') {
      res.statusCode = 403
      res.end()
      return
    }
    try {
      const saves = async () => {
        const folder = await userFolder()
        if (!folder) throw new DesignError('No Satisfactory save folder was found on this computer.')
        return realpath(folder).catch(() => {
          throw new DesignError('No Satisfactory save folder was found on this computer.')
        })
      }
      if (list) {
        json(200, { sessions: await sessions(await saves()) })
        return
      }
      const q = await body(req)
      const file = await buildDesign(q.design)
      if (action === 'build-design') {
        json(200, file)
        return
      }
      const root = await saves()
      if (typeof q.session !== 'string' || !(await sessions(root)).includes(q.session))
        throw new DesignError('Choose one of your sessions.')
      json(200, { filename: await publishDesign(root, q.session, file) })
    } catch (e) {
      json(422, {
        error:
          e instanceof DesignError
            ? e.message
            : 'This design did not pass the file checks. Give belts and machines more room and try again.',
      })
    }
  }
  return {
    name: 'beltline-designs',
    configureServer(s) {
      s.middlewares.use(handle)
    },
    configurePreviewServer(s) {
      s.middlewares.use(handle)
    },
  }
}
