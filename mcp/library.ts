import { constants } from 'node:fs'
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import { importProject } from '../src/core/project'
import { sampleWorld } from '../src/world/sample'
import type { World } from '../src/world/data'
import { MAX_BYTES, parseFile } from '../src/world/parse'

export const root = resolve(
  process.env.BELTLINE_LIBRARY || fileURLToPath(new URL('../.beltline/', import.meta.url)),
)
export const accessError =
  'Use a plain filename from list_files. Only .sav, .sbp and .beltline.json files in the configured folder are available.'
function allowed(file: string, pattern: RegExp) {
  return file.length <= 250 && file[0] !== '.' && !/[\\/:\x00-\x1f]/.test(file) && pattern.test(file)
}
async function read(file: string, pattern: RegExp, max: number) {
  if (!allowed(file, pattern)) throw new Error(accessError)
  const folder = await realpath(root).catch(() => null)
  if (!folder)
    throw new Error(
      'The configured library folder does not exist yet. Use the sample world or add a file to the library.',
    )
  const path = join(folder, file)
  const info = await lstat(path).catch(() => null)
  if (!info?.isFile() || info.isSymbolicLink()) throw new Error(accessError)
  if (info.size > max) throw new Error(`That file exceeds ${max / 1024 / 1024} MB.`)
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null)
  if (!handle) throw new Error(accessError)
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.dev !== info.dev || stat.ino !== info.ino || stat.size !== info.size)
      throw new Error(accessError)
    const stamp = [file, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('|')
    if (file.match(/\.(sav|sbp)$/i) && cached?.stamp === stamp) return { bytes: null, stamp }
    const bytes = new Uint8Array(new ArrayBuffer(stat.size))
    let offset = 0
    while (offset < bytes.byteLength) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead)
        throw new Error('This file changed during the read. Retry after saving has finished.')
      offset += bytesRead
    }
    if ((await handle.stat()).mtimeMs !== stat.mtimeMs)
      throw new Error('This file changed. Retry after saving has finished.')
    return { bytes, stamp }
  } finally {
    await handle.close()
  }
}
let cached: { stamp: string; world: World } | undefined
export async function listLibrary() {
  const entries = await readdir(root, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return []
    throw new Error('The configured library folder is unavailable.')
  })
  const files = entries
    .filter((e) => e.isFile() && allowed(e.name, /\.(sav|sbp|beltline\.json)$/i))
    .map((e) => e.name)
    .sort()
  return files
}
export async function loadProject(file: string) {
  const { bytes } = await read(file, /\.beltline\.json$/i, 2 * 1024 * 1024)
  try {
    return importProject(new TextDecoder().decode(bytes!))
  } catch {
    throw new Error('Unable to read this Beltline plan. Export a new plan JSON from the app.')
  }
}
export async function loadWorld(file: string) {
  if (file === 'sample') return sampleWorld()
  const { bytes, stamp } = await read(file, /\.(sav|sbp)$/i, MAX_BYTES)
  if (!bytes && cached?.stamp === stamp) return cached.world
  if (!bytes) return loadWorld(file)
  try {
    const world = parseFile(file, bytes.buffer)
    cached = { world, stamp }
    return world
  } catch {
    throw new Error(
      'Unsupported or incomplete Satisfactory file. Check the version and try a complete .sav or .sbp.',
    )
  }
}
