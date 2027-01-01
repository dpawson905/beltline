import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { buildTower } from '../scripts/native'
import { recipeOptions } from '../src/core/catalog'
import { optimize, type Search } from '../src/core/optimize'
import { safePlan } from '../src/core/plan'
import { INITIAL, type Project } from '../src/core/project'
import { decodeBytes } from '../src/core/rowArchive'
import { readChoices, readReport } from '../src/desktop/calculate'
import { readSent } from '../src/desktop/inventory'
import type { World } from '../src/world/data'
import { readFlows } from '../src/world/flows'
import { improve } from '../src/world/improve'
import { readInventory } from '../src/world/inventoryFile'
import { parseFile } from '../src/world/parse'

// The desktop app has its own copy of these rules. `npm run test:rust` checks that
// both give the same answers. Add BELTLINE_INVENTORY_SAVE to include a real save.
const program = process.env.BELTLINE_RUST
const save = process.env.BELTLINE_INVENTORY_SAVE
describe.skipIf(!program)('the Rust side', () => {
  const folder = mkdtempSync(join(tmpdir(), 'beltline-rust-'))
  afterAll(() => rmSync(folder, { recursive: true }))
  const rust = (...args: string[]) =>
    JSON.parse(
      execFileSync(program!, args, {
        maxBuffer: 1 << 29,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).toString(),
    )
  // Sums may differ in the last digits, and text leaves out what is undefined.
  const plain = (v: unknown) =>
    JSON.parse(JSON.stringify(v, (_, n) => (typeof n === 'number' ? Math.round(n * 1e5) / 1e5 + 0 : n)))

  function checkWorld(path: string) {
    const world = parseFile(path, Uint8Array.from(readFileSync(path)).buffer)
    const sent = rust('world', path) as { world: World; fog: number[] | null }
    const { fog, ...rest } = world
    expect(plain({ ...sent.world, name: '' })).toEqual(plain({ ...rest, name: '' }))
    expect(sent.fog ?? []).toEqual([...(fog ?? [])])
    expect(plain(readReport(world, rust('improve', path)))).toEqual(plain(improve(world)))
    const all = [...world.places, ...world.paths].map((v) => v.id)
    const sets = Array.from({ length: 20 }, (_, i) =>
      Array.from({ length: 1 + (i % 3) }, (_, k) => all[(i * 7919 + k * 104729) % all.length]),
    )
    const flows = readFlows(world)
    const removed = rust('remove', path, ...sets.map((s) => s.join(',')))
    expect(plain(removed)).toEqual(plain(sets.map((s) => flows.remove(new Set(s)))))
  }
  it('reads and judges a blueprint the same way', async () => {
    const path = join(folder, 'tower.sbp')
    writeFileSync(path, decodeBytes((await buildTower('starter')).main))
    checkWorld(path)
  })
  it('finds the same plans', () => {
    const rows: [Project, Search][] = []
    for (const [i, product] of [...recipeOptions.keys()].filter((_, n) => n % 4 === 0).entries()) {
      const project: Project = {
        ...INITIAL,
        product,
        rate: [1, 7.5, 60][i % 3],
        clock: [100, 150][i % 2],
        power: i % 5 ? null : 50,
      }
      const base = safePlan(project).plan
      if (!base) continue
      const objective = (['machines', 'power', 'space', 'resource'] as const)[i % 4]
      const resource = Object.keys(base.required)[0]
      if (objective === 'resource' && !resource) continue
      const clocks = i % 3 ? undefined : [50, 100, 200]
      rows.push([
        project,
        { objective, resource, alternates: i % 7 ? 'all' : 'none', clocks, trials: 60 },
      ])
    }
    expect(rows.length).toBeGreaterThan(20)
    const path = join(folder, 'plans.json')
    writeFileSync(path, JSON.stringify(rows))
    const found = rust('optimize', path) as { Ok: Parameters<typeof readChoices>[2] }[]
    rows.forEach(([project, search], i) => {
      expect(plain(readChoices(project, search, found[i].Ok))).toEqual(plain(optimize(project, search)))
    })
  })
  it.skipIf(!save)(
    'reads a real save the same way',
    () => {
      checkWorld(save!)
      expect(readSent(rust('inventory', save!).Ok)).toEqual(readInventory(readFileSync(save!)))
    },
    60000,
  )
})
