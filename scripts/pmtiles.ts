import { open, type FileHandle } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'

// A small reader for the PMTiles v3 layout: one file holding a whole tile pyramid.
type Entry = { id: number; offset: number; length: number; run: number }
export type TileFile = {
  meta: Record<string, unknown>
  zoom: [number, number]
  read: (z: number, x: number, y: number) => Promise<Buffer | undefined>
  close: () => Promise<void>
}

// Tiles are numbered along a Hilbert curve, after all tiles of lower zoom levels.
export function tileId(z: number, x: number, y: number) {
  let id = (4 ** z - 1) / 3
  for (let s = 2 ** (z - 1); s >= 1; s /= 2) {
    const rx = x & s ? 1 : 0,
      ry = y & s ? 1 : 0
    id += s * s * ((3 * rx) ^ ry)
    if (!ry) {
      if (rx) {
        x = s - 1 - (x & (s - 1))
        y = s - 1 - (y & (s - 1))
      }
      ;[x, y] = [y, x]
    }
  }
  return id
}
export function readDirectory(buffer: Buffer): Entry[] {
  let at = 0
  const next = () => {
    let value = 0,
      scale = 1
    for (;;) {
      const byte = buffer[at++]
      if (byte === undefined) throw new Error('Incomplete map directory.')
      value += (byte & 127) * scale
      if (byte < 128) return value
      scale *= 128
    }
  }
  const count = next()
  if (count > 1e6) throw new Error('Unexpected map directory.')
  const list: Entry[] = Array.from({ length: count }, () => ({ id: 0, offset: 0, length: 0, run: 0 }))
  let id = 0
  for (const e of list) e.id = id += next()
  for (const e of list) e.run = next()
  for (const e of list) e.length = next()
  list.forEach((e, i) => {
    const n = next()
    e.offset = n === 0 && i ? list[i - 1].offset + list[i - 1].length : n - 1
  })
  return list
}
export function find(list: Entry[], id: number) {
  let low = 0,
    high = list.length - 1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (list[mid].id > id) high = mid - 1
    else low = mid + 1
  }
  const e = list[high]
  // A run of zero points to a leaf directory instead of a tile.
  return e && (e.run === 0 || id < e.id + e.run) ? e : undefined
}
async function slice(file: FileHandle, offset: number, length: number) {
  if (!(length > 0 && length < 64e6)) throw new Error('Unexpected map block.')
  const buffer = Buffer.alloc(length)
  const { bytesRead } = await file.read(buffer, 0, length, offset)
  if (bytesRead !== length) throw new Error('The map file is incomplete.')
  return buffer
}
export async function openTiles(path: string): Promise<TileFile> {
  const file = await open(path, 'r')
  try {
    const head = await slice(file, 0, 127)
    if (head.toString('latin1', 0, 7) !== 'PMTiles' || head[7] !== 3)
      throw new Error('This is not a PMTiles 3 file.')
    const n = (at: number) => Number(head.readBigUInt64LE(at))
    if (head[97] > 2) throw new Error('Unsupported map compression.')
    const unpack = (b: Buffer) => (head[97] === 2 ? gunzipSync(b, { maxOutputLength: 64e6 }) : b)
    const root = readDirectory(unpack(await slice(file, n(8), n(16))))
    const meta = JSON.parse(unpack(await slice(file, n(24), n(32))).toString()) as Record<
      string,
      unknown
    >
    const leaves = new Map<number, Promise<Entry[]>>()
    return {
      meta,
      zoom: [head[100], head[101]],
      async read(z, x, y) {
        const id = tileId(z, x, y)
        let entry = find(root, id)
        for (let depth = 0; entry?.run === 0 && depth < 3; depth++) {
          const { offset, length } = entry
          let leaf = leaves.get(offset)
          if (!leaf) {
            leaf = slice(file, n(40) + offset, length).then((b) => readDirectory(unpack(b)))
            leaves.set(offset, leaf)
          }
          entry = find(await leaf, id)
        }
        return entry?.run ? slice(file, n(56) + entry.offset, entry.length) : undefined
      },
      close: () => file.close(),
    }
  } catch (e) {
    await file.close()
    throw e
  }
}
