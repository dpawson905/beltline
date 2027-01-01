import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { constants } from 'node:fs'
import { link, lstat, mkdir, open, readdir, realpath, unlink, type FileHandle } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import type { Plugin, Connect } from 'vite'
import { isLocal } from './local-art.ts'
import { editSave, readInventory } from '../src/world/inventoryFile.ts'
import { editedName, type SaveEdit } from '../src/core/inventory.ts'

const execute = promisify(execFile)
const cap = 96 * 1024 * 1024
export async function userFolder() {
  if (process.env.BELTLINE_SAVES === 'off') return null
  if (process.env.BELTLINE_SAVES) return resolve(process.env.BELTLINE_SAVES)
  let app = process.env.LOCALAPPDATA
  if (!app && process.platform === 'linux' && process.env.WSL_DISTRO_NAME) {
    const { stdout } = await execute(
      '/mnt/c/Windows/System32/cmd.exe',
      ['/d', '/c', 'echo', '%LOCALAPPDATA%'],
      { cwd: '/mnt/c', timeout: 4500 },
    )
    if (!/^[A-Za-z]:\\/.test(stdout)) return null
    app = (await execute('wslpath', ['-u', stdout.trim()], { timeout: 4500 })).stdout.trim()
  }
  return app ? join(app, 'FactoryGame', 'Saved', 'SaveGames') : null
}
type Entry = { path: string; name: string; time: number; bytes: number; dev: number; ino: number }
export async function snapshots(root: string) {
  const list: Entry[] = []
  const visit = async (folder: string, depth = 0) => {
    const contents = await readdir(folder, { withFileTypes: true })
    for (const entry of contents) {
      if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue
      const path = join(folder, entry.name)
      if (
        depth === 0 &&
        entry.isDirectory() &&
        !/^(backup|blueprints?|savedgames?)$/i.test(entry.name)
      ) {
        await visit(path, 1).catch(() => {})
        continue
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.sav')) continue
      const info = await lstat(path).catch(() => null)
      if (!info?.isFile() || info.size < 32 || info.size > cap) continue
      list.push({
        path,
        name: entry.name,
        time: info.mtimeMs,
        bytes: info.size,
        dev: info.dev,
        ino: info.ino,
      })
    }
  }
  await visit(root)
  return list.sort((a, b) => b.time - a.time)
}

async function readWhole(file: FileHandle, source: Entry) {
  const body = Buffer.alloc(source.bytes)
  let offset = 0
  while (offset < body.length) {
    const part = await file.read(body, offset, body.length - offset, offset)
    if (!part.bytesRead) throw new Error('Incomplete save.')
    offset += part.bytesRead
  }
  const after = await file.stat()
  if (after.size !== source.bytes || after.mtimeMs !== source.time) throw new Error('Save changed.')
  return body
}
// Exclusive creation prevents replacement of an existing game or library file.
export async function publish(folder: string, filename: string, body: Uint8Array) {
  const temporary = join(folder, '.snapshot-' + randomUUID() + '.part')
  const out = await open(temporary, 'wx', 0o600)
  try {
    try {
      await out.writeFile(body)
      await out.sync()
    } finally {
      await out.close()
    }
    await link(temporary, join(folder, filename))
  } finally {
    await unlink(temporary).catch(() => {})
  }
}
export async function writeEdited(file: FileHandle, source: Entry, edit: SaveEdit) {
  const body = await readWhole(file, source)
  const filename = editedName(source.name)
  const edited = editSave(body, filename.slice(0, -4), edit)
  await publish(dirname(source.path), filename, edited)
  return filename
}
async function readRequest(req: IncomingMessage): Promise<SaveEdit> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > 65536) throw new Error('That is too many changes at once.')
    parts.push(part)
  }
  const { player, changes, milestones } = JSON.parse(Buffer.concat(parts).toString('utf8')) ?? {}
  if (
    typeof player !== 'string' ||
    typeof changes !== 'object' ||
    !changes ||
    Array.isArray(changes) ||
    !Array.isArray(milestones) ||
    milestones.length > 100 ||
    milestones.some((id) => typeof id !== 'string')
  )
    throw new Error('Unexpected request.')
  return { player, changes, milestones }
}

// Only an explicit, same-origin action can add one selected local save
// to the agent library. Neither the source nor the destination is supplied
// by the browser. Publish only a complete file, under a fresh random name.
export async function copySnapshot(file: FileHandle, source: Entry & { root: string }) {
  const folder = resolve(process.env.BELTLINE_LIBRARY || '.beltline')
  const inside = (path: string) => {
    const delta = relative(source.root, path)
    return !delta || (!isAbsolute(delta) && !/^\.\.(?:[\\/]|$)/.test(delta))
  }
  if (inside(folder)) throw new Error('Choose a separate agent library.')
  const info = await lstat(folder).catch(() => undefined)
  if (info?.isSymbolicLink()) throw new Error('The library cannot be a symbolic link.')
  if (!info) {
    const parent = await realpath(join(folder, '..'))
    if (inside(parent)) throw new Error('Choose a separate agent library.')
    await mkdir(folder, { mode: 0o700 })
  }
  const path = await realpath(folder)
  if (inside(path)) throw new Error('Choose a separate agent library.')
  const body = await readWhole(file, source)
  const stamp = new Date(source.time).toISOString().slice(0, 19).replaceAll(':', '-')
  const filename = 'Snapshot-' + stamp + '-' + randomUUID().slice(0, 8) + '.sav'
  await publish(path, filename, body)
  return filename
}

// A user-initiated listing creates opaque, short-lived handles. Browser input
// never contains a path. Keep permissions for browser and MCP independent.
export function localSaves(): Plugin {
  const handles = new Map<string, Entry & { until: number; root: string }>()
  const middleware: Connect.NextHandleFunction = async (req, res, next) => {
    const url = req.url ?? ''
    const prefix = '/__beltline/saves'
    if (url !== prefix && !url.startsWith(prefix + '/')) {
      next()
      return
    }
    const end = (n: number) => {
      res.statusCode = n
      res.end()
    }
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const read = req.method === 'GET' && req.headers['x-beltline-local'] === 'read'
    const [, id, inventory] = /^\/__beltline\/saves\/([a-f0-9-]{36})(\/inventory)?$/.exec(url) ?? []
    const edit =
      req.method === 'POST' &&
      !!req.headers.origin &&
      req.headers['x-beltline-local'] === 'write-inventory' &&
      !!inventory
    const copy =
      req.method === 'POST' &&
      !!req.headers.origin &&
      req.headers['x-beltline-local'] === 'add-to-library' &&
      !!id &&
      !inventory
    if (!(read || copy || edit) || !isLocal(req) || req.headers['sec-fetch-site'] !== 'same-origin') {
      end(403)
      return
    }
    const now = Date.now()
    for (const [id, v] of handles) if (v.until < now) handles.delete(id)
    try {
      if (url === prefix) {
        const folder = await userFolder()
        if (!folder) {
          end(404)
          return
        }
        const root = await realpath(folder)
        const files = await snapshots(root)
        const list = files.slice(0, 1000).map((entry) => {
          const id = randomUUID()
          handles.set(id, { ...entry, root, until: now + 600000 })
          return { id, name: entry.name, time: entry.time, bytes: entry.bytes }
        })
        while (handles.size > 3000) handles.delete(handles.keys().next().value!)
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(list))
        return
      }
      const entry = id && handles.get(id)
      if (!entry || (await realpath(entry.path)) !== entry.path) {
        end(404)
        return
      }
      const file = await open(entry.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
      try {
        const s = await file.stat()
        if (
          !s.isFile() ||
          s.ino !== entry.ino ||
          s.dev !== entry.dev ||
          s.size !== entry.bytes ||
          s.mtimeMs !== entry.time
        ) {
          await file.close()
          end(409)
          return
        }
        if (inventory) {
          const json = (status: number, value: unknown) => {
            res.statusCode = status
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify(value))
          }
          try {
            if (edit) {
              const request = await readRequest(req)
              json(200, { filename: await writeEdited(file, entry, request) })
            } else {
              json(200, readInventory(await readWhole(file, entry)))
              // Editing takes longer than picking a file, so keep this one open.
              entry.until = Date.now() + 4 * 3600000
            }
          } catch (e) {
            json(422, { error: e instanceof Error ? e.message : 'Could not read this save.' })
          } finally {
            await file.close()
          }
          return
        }
        if (copy) {
          const filename = await copySnapshot(file, entry)
          await file.close()
          handles.delete(id)
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ filename }))
          return
        }
        res.setHeader('Content-Type', 'application/octet-stream')
        res.setHeader('Content-Length', s.size)
        const stream = file.createReadStream({ end: s.size - 1, autoClose: true })
        stream.on('error', () => res.destroy()).pipe(res)
        res.on('close', () => stream.destroy())
      } catch (e) {
        await file.close()
        throw e
      }
    } catch {
      end(404)
    }
  }
  return {
    name: 'beltline-local-saves',
    configureServer(server) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware)
    },
  }
}
