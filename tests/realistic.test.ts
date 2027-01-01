import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, test } from 'vitest'
import { find, openTiles, readDirectory, tileId } from '../scripts/pmtiles'
import { deckOutlines } from '../src/world/decks'
import { groupLandmarks, levelFor, readDetail, tilesIn, type Landmark } from '../src/world/realistic'

const varint = (n: number) => {
  const out: number[] = []
  while (n > 127) {
    out.push((n % 128) + 128)
    n = Math.floor(n / 128)
  }
  return [...out, n]
}
const directory = (list: { id: number; run: number; length: number; offset: number }[]) =>
  Buffer.from([
    ...varint(list.length),
    ...list.flatMap((e, i) => varint(e.id - (list[i - 1]?.id ?? 0))),
    ...list.flatMap((e) => varint(e.run)),
    ...list.flatMap((e) => varint(e.length)),
    ...list.flatMap((e) => varint(e.offset + 1)),
  ])

describe('map file', () => {
  test('numbers tiles along the published curve', () => {
    expect([
      tileId(0, 0, 0),
      tileId(1, 0, 0),
      tileId(1, 0, 1),
      tileId(1, 1, 1),
      tileId(1, 1, 0),
    ]).toEqual([0, 1, 2, 3, 4])
    expect(tileId(2, 0, 0)).toBe(5)
    const all = new Set<number>()
    for (let x = 0; x < 16; x++) for (let y = 0; y < 16; y++) all.add(tileId(4, x, y))
    expect(all.size).toBe(256)
    expect(Math.min(...all)).toBe(85)
    expect(Math.max(...all)).toBe(340)
  })
  test('reads tiles through a leaf directory and rejects other files', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'beltline-map-'))
    try {
      const tiles = Buffer.from('northwestsouth')
      const id = tileId(8, 128, 128)
      const leaf = gzipSync(
        directory([
          { id, run: 2, length: 9, offset: 0 },
          { id: id + 5, run: 1, length: 5, offset: 9 },
        ]),
      )
      const root = gzipSync(directory([{ id, run: 0, length: leaf.length, offset: 0 }]))
      const meta = gzipSync('{"name":"test"}')
      const head = Buffer.alloc(127)
      head.write('PMTiles', 'latin1')
      head[7] = 3
      let at = 127
      ;[root, meta, leaf, tiles].forEach((part, i) => {
        head.writeBigUInt64LE(BigInt(at), 8 + i * 16)
        head.writeBigUInt64LE(BigInt(part.length), 16 + i * 16)
        at += part.length
      })
      head[97] = 2
      head[100] = head[101] = 8
      const path = join(folder, 'a.pmtiles')
      writeFileSync(path, Buffer.concat([head, root, meta, leaf, tiles]))
      const map = await openTiles(path)
      expect(map.meta).toEqual({ name: 'test' })
      expect((await map.read(8, 128, 128))?.toString()).toBe('northwest')
      expect(await map.read(8, 3, 3)).toBeUndefined()
      await map.close()
      writeFileSync(path, Buffer.alloc(200))
      await expect(openTiles(path)).rejects.toThrow('not a PMTiles')
    } finally {
      rmSync(folder, { recursive: true })
    }
  })
  test('skips gaps between directory entries', () => {
    const list = readDirectory(
      directory([
        { id: 4, run: 2, length: 3, offset: 0 },
        { id: 9, run: 1, length: 3, offset: 3 },
      ]),
    )
    expect(find(list, 3)).toBeUndefined()
    expect(find(list, 5)?.id).toBe(4)
    expect(find(list, 6)).toBeUndefined()
    expect(find(list, 9)?.offset).toBe(3)
  })
})

const detail = readDetail({
  version: 1,
  revision: 'a',
  zoom: [2, 8],
  origin: [-4678.71, -5269.62],
  border: [-3306.55, -3897.46, 4429.77, 3838.86],
  metersPerPixel: 20.48,
  credit: { text: 'Map', url: 'https://example.com' },
})!
describe('realistic map', () => {
  test('rejects an incomplete manifest', () => {
    expect(readDetail(null)).toBeUndefined()
    expect(readDetail({ ...detail, version: 1, border: [1, 2] })).toBeUndefined()
    expect(
      readDetail({ ...detail, version: 1, credit: { text: 'x', url: 'javascript:1' } }),
    ).toBeUndefined()
  })
  test('uses sharper levels as you zoom in', () => {
    expect(levelFor(detail, 0.05)).toBe(2)
    expect(levelFor(detail, 1 / 0.64)).toBe(5)
    expect(levelFor(detail, 1 / 0.08)).toBe(8)
    expect(levelFor(detail, 1000)).toBe(8)
    expect(levelFor(detail, 0)).toBe(2)
    expect(levelFor({ ...detail, zoom: [2, 9] }, 1 / 0.08)).toBe(8)
    expect(levelFor({ ...detail, zoom: [2, 9] }, 1 / 0.04)).toBe(9)
  })
  test('puts a world position inside the right tile', () => {
    const at = { x: -2000, y: 1000 }
    const { span, list } = tilesIn(detail, 8, { x0: at.x, y0: at.y, x1: at.x + 0.1, y1: at.y + 0.1 })
    expect(span).toBeCloseTo(40.96)
    expect(list).toEqual([[65, 153]])
    expect(tilesIn(detail, 8, { x0: 9000, y0: 0, x1: 9100, y1: 50 }).list).toEqual([])
  })
  test('combines crowded sinks but keeps named trains apart', () => {
    const mark = (kind: Landmark['kind'], x: number, name?: string) => ({
      mark: { kind, at: [0, 0, 0], yaw: 0, name } as Landmark,
      x,
      y: 0,
    })
    const groups = groupLandmarks([
      mark('sink', 0),
      mark('sink', 20),
      mark('sink', 200),
      mark('train', 5, 'A'),
      mark('train', 6, 'B'),
    ])
    expect(groups.map((g) => [g.mark.name ?? g.mark.kind, g.count])).toEqual([
      ['sink', 2],
      ['sink', 1],
      ['A', 1],
      ['B', 1],
    ])
  })
})

test('draws stacked floors once and keeps rotated ones', () => {
  const decks = deckOutlines({
    bases: [
      [0, 0, 0, 0],
      [0, 0, 8, Math.PI / 2],
      [0, 0, 16, -Math.PI],
      [8, 0, 0, 0],
    ],
    ramps: [[16, 0, 0, Math.PI / 4]],
  })
  expect(decks.map((d) => d.x)).toEqual([0, 8, 16])
  expect(decks[2].cos).toBeCloseTo(Math.SQRT1_2)
})
