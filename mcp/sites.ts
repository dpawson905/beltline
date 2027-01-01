import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { z } from 'zod'
import { buildTower } from '../scripts/native'
import { examplePlan } from '../src/core/examples'
import { INITIAL } from '../src/core/project'
import { parseFile } from '../src/world/parse'
import { blueprintTemplate, siteGeometry } from '../src/world/blueprintSite'
import { ROUTING } from '../src/core/routing'
import { nameOf } from '../src/core/catalog'
import { packingList, stores, cleanCost, type Supplies } from '../src/world/packing'
import { guide } from '../src/core/guide'
import { plan } from '../src/core/plan'
import { elevation, explored, nodeTitle, purity, type Atlas } from '../src/world/land'
import { surveyNodes, resourceTotals } from '../src/world/resources'
import { screenSites } from '../src/world/screen'
import { ironFeed, placeTemplate, siteTemplate } from '../src/world/site'
import {
  buildProject,
  filename,
  name,
  named,
  num,
  pagination,
  parameters,
  planLink,
  towerLink,
  resolveItem,
} from './parameters'
import { loadWorld } from './library'

let local: Atlas | undefined
async function atlas() {
  if (local) return local
  const path =
    process.env.BELTLINE_ART ||
    join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'beltline', 'v1')
  const get = async (filename: string) =>
    gunzipSync(await readFile(join(path, filename + '.bin')), { maxOutputLength: 33554432 })
  try {
    const meta = JSON.parse((await get('atlas')).toString())
    const bytes = await get('surface')
    if (meta.size * meta.size * 2 !== bytes.length || !Array.isArray(meta.nodes)) throw new Error()
    local = {
      ...meta,
      heights: new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2),
    } as Atlas
    return local
  } catch {
    throw new Error('No local world map is available. Run npm run assets with the installed game.')
  }
}
const coordinates = z.number().min(-10000).max(10000)
const common = {
  file: filename.describe('A .sav file from list_files. Use "sample" only for fictional data.'),
  exploredOnly: z
    .boolean()
    .default(true)
    .describe(
      'Limit map information to the save exploration mask. Keep true unless the owner explicitly requests the full map.',
    ),
}
export const mapInputs = {
  ...common,
  ...pagination,
  minerTier: z
    .number()
    .int()
    .min(1)
    .max(3)
    .default(1)
    .describe('Miner tier for estimating untapped solid nodes at 100%.'),
  resource: name.optional().describe('Resource name, for example Iron Ore, or geyser.'),
  purity: z.enum(['impure', 'normal', 'pure']).optional(),
  near: z.strictObject({ x: coordinates, y: coordinates }).optional(),
  radiusMeters: z.number().min(1).max(15000).optional(),
}
async function terrainFor(a: z.infer<z.ZodObject<typeof common>>) {
  const w = await loadWorld(a.file)
  if (w.source === 'blueprint')
    throw new Error('Blueprints use a local coordinate system. Choose a world save.')
  if (a.exploredOnly && !w.fog)
    throw new Error('No exploration mask in this file. Choose a save with map data.')
  const t = await atlas()
  return { w, t }
}
export async function mapResult(a: z.infer<z.ZodObject<typeof mapInputs>>) {
  const { w, t } = await terrainFor(a)
  const filter =
    a.resource?.toLowerCase() === 'geyser' ? 'geyser' : a.resource ? resolveItem(a.resource) : undefined
  if (a.radiusMeters && !a.near) throw new Error('Provide near with x and y when limiting distance.')
  const nodes = t.nodes.filter(
    (n) =>
      (!a.exploredOnly || explored(t, w.fog, n.x, n.y)) &&
      (!filter || filter === n.item || filter === n.kind) &&
      (!a.purity || purity(n.purity).toLowerCase() === a.purity),
  )
  const result = surveyNodes(w, nodes, a.minerTier, a.near).filter(
    (n) => !a.radiusMeters || n.distance! <= a.radiusMeters,
  )
  const summary = resourceTotals(result).map((g) => ({
    resource: nameOf(g.item),
    kind: g.kind,
    nodes: g.count,
    matched: g.tapped,
    impure: g.impure,
    normal: g.normal,
    pure: g.pure,
    atSavedClocks: g.installed === undefined ? undefined : num(g.installed),
    untappedAt100: num(g.spare),
    allAt100: num(g.nominal),
  }))
  return {
    source: w.source,
    exploredOnly: a.exploredOnly,
    total: result.length,
    offset: a.offset,
    minerTier: a.minerTier,
    summary,
    nodes: result
      .slice(a.offset, a.offset + a.limit)
      .map(({ node: n, extractor, nominal, installed, distance }) => ({
        id: n.id,
        kind: n.kind,
        label: nodeTitle(n),
        purity: n.kind === 'well' ? undefined : purity(n.purity),
        x: n.x,
        y: n.y,
        z: n.z,
        surfaceZ: elevation(t, n.x, n.y),
        distance: distance === undefined ? undefined : num(distance),
        nearbyExtractor: extractor?.id,
        nominalPerMinute: nominal || undefined,
        atSavedClock: installed === undefined ? undefined : num(installed),
      })),
    units:
      'World meters. Surface Z is estimated. Rates per minute at 100% or saved clock, before line limits and downtime. Matches use extractor proximity. Satellites need a pressurizer. Check caves, access and occupancy in game.',
  }
}

export const siteInputs = {
  ...parameters,
  ...common,
  blueprintFile: filename
    .optional()
    .describe(
      'A separate .sbp from list_files to fit into the .sav at x and y. Use instead of a production target.',
    ),
  tower: z
    .enum(['starter', 'dedicated', 'balanced', 'manifold'])
    .optional()
    .describe(
      'Screen a complete Mk.2 tower. Starter has separate plates, rods and screws. Dedicated keeps three smelters for 5 reinforced plates/min. Balanced and manifold use two. External miner.',
    ),
  fromGuide: z
    .boolean()
    .default(false)
    .describe('Check the open decks of a vertical guide from planLink.'),
  x: coordinates.optional(),
  y: coordinates.optional(),
  nodeId: z
    .string()
    .min(1)
    .max(240)
    .optional()
    .describe(
      'Anchor a measured iron line to an Iron Ore node from map_resources and compare its four orientations. Otherwise supply x and y in world meters.',
    ),
  searchTiles: z.number().int().min(0).max(6).default(2),
  module: z.number().int().min(0).max(512).default(0),
  designer: z.number().int().min(1).max(3).default(1),
  aisleMeters: z.number().min(0).max(8).default(1),
}
export const packingInputs = {
  file: common.file
    .optional()
    .describe(
      'Optional .sav from list_files to locate storage or sample for fictional data. Omit to get a packing list alone.',
    ),
  exploredOnly: common.exploredOnly,
  tower: siteInputs.tower,
  blueprintFile: siteInputs.blueprintFile,
  planLink: parameters.planLink,
  planFile: parameters.planFile,
  fromGuide: siteInputs.fromGuide,
  near: z
    .strictObject({ x: coordinates, y: coordinates })
    .optional()
    .describe('Building site in meters. Required when providing a world file.'),
  freeSlots: z.number().int().min(1).max(1000).default(24),
  copies: z.number().int().min(1).max(1000).default(1),
  trip: z.number().int().min(1).max(1e12).default(1),
  ...pagination,
}
export async function packingResult(a: z.infer<z.ZodObject<typeof packingInputs>>) {
  if ([a.blueprintFile, a.tower, a.planLink, a.planFile].filter(Boolean).length > 1)
    throw new Error('Supply one tower, blueprint file, plan link or plan file.')
  if (a.file && !a.near) throw new Error('Specify near with x and y coordinates when locating storage.')
  if (a.fromGuide && !a.planLink && !a.planFile)
    throw new Error('Supply a plan or guide link for fromGuide.')
  let supplies: Supplies, source: string
  if (a.planLink || a.planFile) {
    const p = await buildProject(a)
    if (a.fromGuide && !p.guide) throw new Error('This plan has no guide. Supply a guide link.')
    supplies = { scope: 'machines', cost: a.fromGuide ? guide(p).active.materials : plan(p).costs }
    source = p.name
  } else if (a.blueprintFile) {
    if (!/\.sbp$/i.test(a.blueprintFile)) throw new Error('Select an .sbp from list_files.')
    const w = await loadWorld(a.blueprintFile)
    const cost = cleanCost(w.cost)
    if (!cost) throw new Error('This blueprint has no readable material list.')
    supplies = { scope: 'blueprint', cost }
    source = w.name
  } else {
    const t = await buildTower(a.tower ?? 'starter')
    supplies = { scope: 'blueprint', cost: t.cost }
    source = t.name
  }
  const world = a.file ? await loadWorld(a.file) : undefined
  if (world?.source === 'blueprint')
    throw new Error('Select a save to find storage. The blueprint belongs in blueprintFile.')
  const restricted = !!world && world.source !== 'sample' && a.exploredOnly
  if (restricted && !world?.fog)
    throw new Error('This save has no exploration mask. Omit file for a list without locations.')
  const storage = world ? stores(world, restricted ? await atlas() : undefined, restricted) : []
  const pack = packingList(supplies, a.near ?? { x: 0, y: 0 }, storage, a.freeSlots, a.trip, a.copies)
  if (a.trip > Math.max(1, pack.trips)) throw new Error('This list has ' + pack.trips + ' trips.')
  return {
    source,
    scope: supplies.scope,
    copies: a.copies,
    totalStacks: pack.stacks,
    trips: pack.trips,
    trip: pack.trip,
    slotsUsed: pack.slots,
    freeSlots: a.freeSlots,
    materials: pack.lines.map((l) => ({
      item: nameOf(l.id),
      quantity: l.quantity,
      stacks: l.count,
      findElsewhere: world ? l.missing : undefined,
    })),
    checkSeparately: named(pack.unknown),
    warehouseCount: world ? pack.stops.length : undefined,
    offset: a.offset,
    pickups: world
      ? pack.stops.slice(a.offset, a.offset + a.limit).map((s) => ({
          id: s.place.id,
          atMeters: s.place.at.map(num),
          distanceMeters: num(s.distance),
          take: named(s.items),
        }))
      : undefined,
    exploredOnly: world ? a.exploredOnly : undefined,
    note:
      (supplies.scope === 'blueprint'
        ? 'Blueprint cost. Add external connections and access. '
        : 'Machine materials only. Add logistics, foundations and power. ') +
      (world
        ? 'Nearest eligible storage first, by horizontal distance. Previous trips consume stock. Verify quantities in game.'
        : 'No world was opened.'),
  }
}

export async function siteResult(a: z.infer<z.ZodObject<typeof siteInputs>>) {
  const { w, t } = await terrainFor(a)
  if (a.blueprintFile && a.tower) throw new Error('Choose either an .sbp or a tower.')
  if (a.blueprintFile && !/\.sbp$/i.test(a.blueprintFile))
    throw new Error('Pick an .sbp from list_files.')
  const tower = a.tower ? await buildTower(a.tower) : undefined
  const blueprint = tower
    ? parseFile(tower.name + '.sbp', Uint8Array.from(Buffer.from(tower.main, 'base64')).buffer)
    : a.blueprintFile
      ? await loadWorld(a.blueprintFile)
      : undefined
  const p =
    a.tower === 'starter'
      ? examplePlan('split')
      : a.tower === 'dedicated'
        ? examplePlan('upgrade')
        : blueprint
          ? { ...INITIAL, route: { ...ROUTING, distribution: a.tower ?? ROUTING.distribution } }
          : await buildProject(a)
  const options = { tier: a.designer, gap: a.aisleMeters }
  const shape = blueprint
    ? blueprintTemplate(siteGeometry(blueprint), 'vents')
    : siteTemplate(p, a.module, options, a.fromGuide)
  const node = a.nodeId
    ? t.nodes.find(
        (n) =>
          n.id === a.nodeId &&
          n.item === 'Desc_OreIron_C' &&
          n.kind === 'node' &&
          (!a.exploredOnly || explored(t, w.fog, n.x, n.y)),
      )
    : undefined
  if (a.nodeId && !node) throw new Error('Select an available Iron Ore node returned by map_resources.')
  if (node && !shape.feed)
    throw new Error('Node placement needs a measured iron line with an on-site miner.')
  if (!node && (a.x === undefined || a.y === undefined))
    throw new Error('Provide either nodeId or both x and y.')
  const point = node ?? { x: a.x!, y: a.y! }
  const results = screenSites(shape, w, t, a.exploredOnly, point, a.searchTiles, [], node)
  const supply = node ? ironFeed(shape.feed, node.purity) : undefined
  const first = results[0]
  const terminals =
    blueprint && first
      ? placeTemplate(
          shape,
          { x: first.x, y: first.y, z: first.deckZ, turn: first.clockwiseDegrees / 90 },
          w,
        ).terminals
      : undefined
  return {
    source: w.source,
    exploredOnly: a.exploredOnly,
    product: blueprint || a.fromGuide ? shape.title : nameOf(p.product),
    anchor: node
      ? {
          nodeId: node.id,
          purity: purity(node.purity),
          nominalPerMinute: supply?.supply,
          requiredPerMinute: supply?.rate,
          supplyAdvice: supply?.text,
          nearbyExtractor: w.places.find(
            (b) =>
              b.type.startsWith('Build_Miner') && Math.hypot(b.at[0] - node.x, b.at[1] - node.y) < 7,
          )?.id,
        }
      : undefined,
    tiles: [shape.nx, shape.ny],
    floors: shape.floorCount,
    blueprint: blueprint
      ? {
          name: blueprint.name,
          possibleInternalVentObstructions: shape.internal,
          beltEndsAtBestSite: terminals?.slice(0, 40).map((t) => ({
            direction: t.entry ? 'in' : 'out',
            item: t.item && nameOf(t.item),
            nominalPerMinute: t.rate,
            x: num(t.x),
            y: num(t.y),
            z: num(t.z),
          })),
          totalBeltEnds: shape.terminals?.length,
          review:
            a.tower === 'starter'
              ? 'Choose Preview starter tower then Place on map.'
              : tower
                ? 'Choose Preview compact tower then Place on map.'
                : 'In Save explorer choose Place a blueprint under Site plans. Select the matching .sbp.',
        }
      : undefined,
    module: shape.moduleCount ? a.module || 1 : undefined,
    screened: results.length,
    best: results.slice(0, 5),
    method:
      '8 m grid. X and Y mark the first foundation center. Excludes potential overhead exhaust obstructions. Ranks by possible structure and route overlaps, sampled relief and distance. Surface estimate excludes cave interiors, buildings and foliage. Leave space for external lifts and an off-grid miner. Check ground in game.',
    towerPreviewLink: a.tower ? towerLink(a.tower) : undefined,
    planLink: a.blueprintFile
      ? undefined
      : a.tower === 'starter' || a.tower === 'dedicated'
        ? planLink(p, undefined, 'guide')
        : tower
          ? planLink(p, { tier: 2, gap: 1 })
          : a.fromGuide
            ? planLink(p, undefined, 'guide')
            : planLink(
                shape.moduleCount ? p : { ...p, route: p.route ?? ROUTING },
                shape.moduleCount ? options : undefined,
              ),
  }
}
