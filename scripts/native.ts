import { kitPart as from } from './kit.ts'
import { z } from 'zod'
import { Parser, isSaveEntity, type Blueprint } from '@etothepii/satisfactory-file-parser'
import {
  belts,
  pipes,
  byRecipe,
  items,
  designers,
  nameOf,
  fmt,
  machines,
  primary,
  times,
  type Amounts,
  type Recipe,
} from '../src/core/catalog.ts'
import { encodeBytes } from '../src/core/rowArchive.ts'
import { roofRequired } from '../src/core/roof.ts'
import type { Batch, RowRequest, RowResult, BlueprintRow, TowerFile } from '../src/core/nativeRows.ts'
import { towerDesign } from './iron-tower.ts'
import { designBlueprint } from './design.ts'
import { readBoard } from '../src/builder/workshop.ts'
import type { DesignFile } from '../src/builder/file.ts'
import { towerRoute } from '../src/core/tower.ts'
import { sheetCSV, floorSheet } from '../src/core/sheet.ts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { FloorDiagram } from '../src/components/FloorDiagram.tsx'
import type { TowerMode } from '../src/core/nativeRows.ts'
import { lengthOf } from '../src/world/data.ts'
import { extract, placeId, parseFile } from '../src/world/parse.ts'
import data from './blueprint-data.json' with { type: 'json' }

const paths: Record<string, string> = data.recipePaths
const costs: Record<string, Amounts> = data.construction
const request = z.strictObject({
  tier: z.number().int().min(1).max(designers.length),
  belt: z.number().int().min(1).max(belts.length),
  pipe: z.number().int().min(1).max(pipes.length),
  batches: z
    .array(
      z.strictObject({
        recipe: z
          .string()
          .max(160)
          .refine((v) => byRecipe.has(v)),
        clock: z.number().positive().max(250.00001),
        count: z.number().int().min(1).max(1e7),
        boost: z.union([z.literal(1), z.literal(2)]),
        floor: z.number().int().min(1).max(24).optional(),
      }),
    )
    .min(1)
    .max(80),
})
type Analysis = {
  errors: string[]
  warnings: string[]
  stats: { links: number; poweredMachines: number }
}
type Kit = {
  generateMachineRow: (config: object) => Blueprint
  prepareRow: (config: object) => {
    extent: { minX: number; maxX: number; minY: number; maxY: number }
    height: number
  }
  checkBlueprint: (blueprint: Blueprint) => Analysis
  keys: Map<string, string>
}
let kit: Promise<Kit> | undefined
// Load just the row generator and its structural verifier. No CLI, save access, or game directory writes.
async function loadKit(): Promise<Kit> {
  const [rows, check, mapping] = await Promise.all([
    from('generators/machine-row'),
    from('analysis/check'),
    from('data/machines'),
  ])
  const specs = Object.values(mapping.MACHINES) as { type: string; key: string }[]
  return {
    generateMachineRow: rows.generateMachineRow,
    prepareRow: rows.prepareRow,
    checkBlueprint: check.checkBlueprint,
    keys: new Map(specs.map((m) => [m.type, m.key])),
  }
}

class Unavailable extends Error {}
function reason(e: unknown) {
  if (e instanceof Unavailable) return e.message
  const msg = e instanceof Error ? e.message : ''
  if (/No template|No single game version|No learned/.test(msg))
    return 'No compatible template for this combination of buildings and transport.'
  return 'The exported row did not pass the read-back and connection checks. Build this step manually.'
}

// Recompute construction materials from the installed build recipes. The
// toolkit's default estimates omit some machines, lifts and pipe parts.
function updateCost(bp: Blueprint) {
  const world = extract(
    { name: bp.name, source: 'design', places: [], bases: [], paths: [], links: [] },
    bp.objects,
  )
  const lengths = new Map(world.paths.map((p) => [p.id, lengthOf(p)]))
  const materials: Amounts = {}
  for (const entity of bp.objects.filter(isSaveEntity)) {
    const prop = entity.properties.mBuiltWithRecipe as { value?: { pathName?: string } } | undefined
    const id = prop?.value?.pathName?.split('.').at(-1)
    const entries = id && costs[id]
    if (!entries || !Object.keys(entries).length)
      throw new Unavailable('No construction recipe for ' + (id ?? 'a fitting') + '.')
    const n = lengths.get(placeId(entity.instanceName))
    const multiplier = n ? Math.max(1, Math.ceil(n / 2 - 1e-6)) : 1
    for (const [path, amount] of Object.entries(entries))
      materials[path] = (materials[path] ?? 0) + amount * multiplier
  }
  bp.header.itemCosts = Object.entries(materials).map(([pathName, n]) => [
    { levelName: '', pathName },
    n,
  ])
}

function readBack(bp: Blueprint, tools: Kit, expected: number) {
  updateCost(bp)
  const parts: Uint8Array[] = []
  const { configFileBinary } = Parser.WriteBlueprintFiles(
    bp,
    (v) => parts.push(v),
    (v) => parts.push(v),
  )
  const main = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  parts.reduce((at, p) => (main.set(p, at), at + p.length), 0)
  const checked = Parser.ParseBlueprintFiles(bp.name, main.buffer, configFileBinary, {
    throwErrors: true,
  })
  const { errors, warnings, stats } = tools.checkBlueprint(checked)
  if (errors.length || warnings.length || stats.poweredMachines !== expected)
    throw new Error('Invalid wiring or belts')
  const world = parseFile(bp.name + '.sbp', main.buffer)
  if (!Object.keys(world.cost ?? {}).length) throw new Error('Missing cost')
  const belts = world.paths.filter((p) => p.kind === 'belt').length
  return {
    world,
    file: {
      main: encodeBytes(main),
      config: encodeBytes(new Uint8Array(configFileBinary)),
      format: world.version!,
      links: stats.links / 2,
      belts,
      pipes: world.paths.length - belts,
      cost: world.cost!,
      description: checked.config.description,
    },
  }
}
function serialize(bp: Blueprint, tools: Kit, r: Recipe, batch: Batch) {
  const { world, file } = readBack(bp, tools, batch.count)
  const placed = world.places.filter((p) => p.kind === 'machine')
  if (
    placed.length !== batch.count ||
    placed.some(
      (m) =>
        m.recipe !== r.id ||
        m.type !== r.machine ||
        Math.abs(m.clock - batch.clock) > 0.002 ||
        m.paused ||
        m.boost !== 1,
    )
  )
    throw new Error('Recipe or clock mismatch')
  return file
}

// A design made by hand in the blueprint builder.
export async function buildDesign(input: unknown): Promise<DesignFile> {
  const tools = await (kit ??= loadKit())
  const { blueprint, machines: count, poles } = await designBlueprint(readBoard(input))
  const { world, file } = readBack(blueprint, tools, count)
  if (world.places.filter((p) => p.kind === 'machine').length !== count)
    throw new Error('A machine is missing from the exported file.')
  return { ...file, name: blueprint.name, poles }
}

export async function buildTower(distribution: TowerMode): Promise<TowerFile> {
  const tools = await (kit ??= loadKit())
  const bp = await towerDesign(distribution)
  const { world, file } = readBack(
    bp,
    tools,
    distribution === 'starter' ? 10 : distribution === 'dedicated' ? 9 : 8,
  )
  const { route, clocks } = towerRoute(world, distribution)
  const drawings = route.decks.map((d) => {
    const sheet = floorSheet(route, d.floor, clocks)
    return renderToStaticMarkup(createElement(FloorDiagram, { sheet })).replace(
      'width="100%"',
      `width="1600" height="${Math.round((1600 * sheet.depth) / sheet.width)}"`,
    )
  })
  return {
    ...file,
    drawings,
    csv: sheetCSV(route, clocks),
    name: bp.name,
    distribution,
    size: 40,
    foundations: world.bases.length,
    lifts: world.paths.filter((p) => p.lift).length,
  }
}

function tryRow(k: Kit, q: RowRequest, batch: Batch, index: number, prefix: string): BlueprintRow {
  const r = byRecipe.get(batch.recipe)!
  const machine = k.keys.get(r.machine)
  if (!machine || !paths[r.id])
    throw new Unavailable(
      'Place ' + nameOf(r.machine) + ' manually. There is no supported row template.',
    )
  if (batch.boost !== 1)
    throw new Unavailable('Build this amplified step manually. The row cannot include Somersloops.')
  if (batch.clock < 1 || batch.clock > 100.00001)
    throw new Unavailable('Use 1–100% clocks for these blueprints. No shards are added.')
  const { count, clock } = batch
  const rate = (60 / r.seconds) * (clock / 100)
  const inputs = times(r.inputs, rate * count),
    outputs = times(r.outputs, rate * count)
  function ports(amounts: Amounts) {
    return Object.entries(amounts).map(([id, v]) => {
      const fluid = items[id].fluid
      const limit = fluid ? pipes[q.pipe - 1] : belts[q.belt - 1]
      if (v > limit + 0.000001)
        throw new Unavailable(
          'Upgrade the ' + nameOf(id) + ' ' + (fluid ? 'pipe' : 'belt') + ' or use a lower clock.',
        )
      return {
        label: nameOf(id),
        kind: fluid ? 'pipe' : 'belt',
        perMachine: Array(count).fill(v / count),
      }
    })
  }
  const label = fmt(outputs[primary(r)], 3) + ' ' + nameOf(primary(r)) + '/min'
  const clean = nameOf(primary(r))
    .replace(/[^a-z0-9 -]+/gi, '')
    .slice(0, 32)
  const name =
    prefix +
    ' ' +
    String(index).padStart(2, '0') +
    ' ' +
    (batch.floor ? 'F' + batch.floor + ' ' : '') +
    clean +
    ' x' +
    count +
    ' ' +
    fmt(clock, 3).replace(/[^0-9.]/g, '') +
    'pct'
  const options = {
    machine,
    name,
    recipe: paths[r.id],
    label,
    count,
    clocks: Array(count).fill(Math.min(1, clock / 100)),
    inputs: ports(inputs),
    outputs: ports(outputs),
    speeds: { belt: belts, pipe: pipes },
    pole: 1,
  }
  const max = designers[q.tier - 1]
  const { height, extent } = k.prepareRow(options)
  const { minX, minY, maxX, maxY } = extent
  if (
    Math.max(-minX, maxX, -minY, maxY) > max * 50 ||
    Math.max(height, machines[r.machine].size[2] * 100) > max * 100
  ) {
    throw new Unavailable('The machine and its connections exceed this designer. Try a larger tier.')
  }
  const bp = k.generateMachineRow(options)
  const size = (bp.header.designerDimension?.x ?? Infinity) * 8
  if (size > max) throw new Unavailable('The wired row needs a larger Blueprint Designer.')
  const result = serialize(bp, k, r, batch)
  return { ...batch, ...result, name, inputs, outputs, size, repeat: 1, roof: roofRequired(r.machine) }
}

export async function buildRows(
  input: unknown,
  prefix: 'BL' | 'BL A' | 'BL B' | 'BL C' = 'BL',
): Promise<RowResult> {
  const q = request.parse(input)
  const k = await (kit ??= loadKit())
  const rows: BlueprintRow[] = [],
    skipped: RowResult['skipped'] = []
  for (const batch of q.batches) {
    let left = batch.count
    while (left > 0) {
      let done = false,
        cause = ''
      for (let count = Math.min(6, left); count > 0; count--) {
        try {
          const row = tryRow(k, q, { ...batch, count }, rows.length + 1, prefix)
          row.repeat = Math.floor(left / count)
          left -= row.repeat * count
          rows.push(row)
          done = true
          break
        } catch (e) {
          cause = reason(e)
        }
      }
      if (!done) {
        skipped.push({ batch: { ...batch, count: left }, reason: cause })
        break
      }
    }
  }
  return { rows, skipped }
}
