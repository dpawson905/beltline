import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, symlink, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { INITIAL, serializeProject } from '../src/core/project'
import { examplePlan } from '../src/core/examples'
import { guide as makeGuide } from '../src/core/guide'
import { guideSteps } from '../src/core/progress'
import { encodeProposal, decodeProposal } from '../src/core/share'
import { connectionPreview, stackPreview } from '../src/core/connectionPreview'
const directory = await mkdtemp(join(tmpdir(), 'beltline-client-'))
const path = fileURLToPath(new URL('../mcp.mjs', import.meta.url))
const client = new Client({ name: 'beltline-check', version: '1.0.0' })
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path],
  cwd: directory,
  env: { BELTLINE_LIBRARY: directory },
})
const call = async (name: string, args: Record<string, unknown>, error = false) => {
  const result = await client.callTool({ name, arguments: args })
  const text = result.content[0]
  assert.equal(text.type, 'text')
  if (error) {
    assert.ok(result.isError, name + ' should reject invalid input')
    return
  }
  assert(!result.isError, name + ' failed. ' + text.text.slice(0, 280))
  assert.deepEqual(result.structuredContent, JSON.parse(text.text))
  return JSON.parse(text.text)
}
try {
  await writeFile(join(directory, 'Starter.beltline.json'), serializeProject(INITIAL))
  await writeFile(join(directory, 'Broken.sav'), 'bad')
  if (process.platform !== 'win32')
    await symlink(join(directory, 'Starter.beltline.json'), join(directory, 'Alias.beltline.json'))
  await client.connect(transport)
  const { tools } = await client.listTools()
  assert(tools.every((t) => t.annotations?.readOnlyHint))
  console.log(tools.length, 'tools ready via stdio')
  const prompt = await client.getPrompt({ name: 'factory_audit', arguments: { file: 'sample' } })
  assert(prompt.messages.length > 0)
  const guide = await client.readResource({ uri: 'beltline://planning/guide' })
  assert(guide.contents.length)
  const catalog = await call('search_catalog', { query: 'Screws' })
  assert(catalog.results.some((a: { name: string }) => a.name === 'Alternate: Cast Screws'))
  const files = await call('list_files', {})
  assert.deepEqual(files.files, ['Broken.sav', 'Starter.beltline.json'])
  const start = await call('plan_factory', { planFile: 'Starter.beltline.json', detail: 'full' })
  assert.equal(start.inputsPerMinute['Iron Ore'], 60)
  assert.equal(start.machines, 9)
  assert.equal(decodeProposal(start.planLink).project.rate, 5)
  const bad = await call('plan_factory', {
    planLink: start.planLink,
    limits: [{ item: 'Iron Ore', rate: 30 }],
  })
  assert.equal(bad.estimatedRateWithinLimits, 2.5)
  const ready = examplePlan('split')
  const order = guideSteps(makeGuide(ready))
  ready.guide!.done = order.slice(0, 2).map((t) => t.id)
  const onlyOne = await call('read_build_step', {
    planLink: encodeProposal(ready, undefined, 'guide', true),
  })
  assert.equal(onlyOne.step, 3)
  assert.equal(onlyOne.completedSteps, 2)
  assert.equal(onlyOne.openRoof, true)
  assert(onlyOne.map.placements.length > 0)
  assert.equal(
    (await call('read_build_step', { planLink: encodeProposal(ready, undefined, 'guide') })).step,
    1,
  )
  assert.equal((await call('read_build_step', { planFile: 'Starter.beltline.json', step: 2 })).step, 2)
  const stress = await call('stress_factory', {
    planLink: start.planLink,
    offline: { item: 'Iron Plate', count: 1 },
    allSteps: true,
  })
  assert.equal(stress.existing.perMinute, 2.5)
  assert.equal(stress.existing.requiredOutputReserve, 25)
  assert(Math.abs(stress.retuned.perMinute - 10 / 3) < 0.001)
  assert.equal(stress.isolatedOutages.length, 6)
  await call(
    'stress_factory',
    { planLink: start.planLink, offline: { item: 'Iron Plate', count: 3 } },
    true,
  )
  const candidate = await call('optimize_factory', {
    planLink: start.planLink,
    alternates: ['Stitched Iron Plate', 'Iron Wire'],
    objective: 'machines',
  })
  assert.equal(candidate.best.machines, 7)
  const design = await call('design_blueprint', { planLink: candidate.planLink, designer: 2 })
  assert.equal(design.placed, 6)
  assert.equal(decodeProposal(design.planLink).design?.tier, 2)
  const baseline = await call('design_blueprint', { product: 'Reinforced Iron Plate', rate: 5 })
  assert.equal(baseline.placed, 8)
  assert.equal(baseline.modules, 1)
  const game = await call('blueprint_rows', { product: 'Reinforced Iron Plate', rate: 5, designer: 2 })
  assert.equal(game.rows.length, 5)
  assert.equal(game.compactTower.foundations, 65)
  assert.equal(game.compactTower.lifts, 5)
  assert.equal(game.compactTower.main, undefined)
  assert.equal(game.manualSteps.length, 0)
  assert.equal(game.rows[4].sizeMeters, 40)
  assert(
    game.rows.every((r: { checks: { links: number }; main?: string }) => r.checks.links > 0 && !r.main),
  )
  const split = await call('guide_factory', {})
  assert.equal(split.micro.machines, 11)
  assert.equal(split.mega.machines, 9)
  assert.equal(decodeProposal(split.planLink).view, 'guide')
  const rooftop = await call('guide_factory', { planLink: split.planLink, growth: 'up', deck: 2 })
  assert.equal(rooftop.drawing.mode, 'three-way')
  assert.equal(rooftop.drawing.placements.length, 3)
  assert(rooftop.drawing.placements.every((v: { type: string }) => v.type.includes('Smelter')))
  assert.equal(rooftop.drawing.liftCount, 6)
  const roofFiles = await call('blueprint_rows', { planLink: rooftop.planLink, fromGuide: true })
  assert.equal(roofFiles.rows.filter((v: { floor: number }) => v.floor === 2).length, 3)
  assert(
    roofFiles.rows
      .filter((v: { floor: number }) => v.floor === 2)
      .every((v: { openAir: boolean }) => v.openAir),
  )
  assert.equal(rooftop.drawing.minimumBeltMk, 2)
  await call('guide_factory', { planLink: rooftop.planLink, deck: 3 }, true)
  const compactPad = await call('guide_factory', {
    planLink: split.planLink,
    padTiles: { width: 4, depth: 4 },
    deck: 4,
  })
  assert.equal(compactPad.drawing.mode, 'three-way')
  assert.equal(compactPad.drawing.foundationCount, 53)
  assert.equal(compactPad.drawing.placements.length, 3)
  assert.equal(compactPad.drawing.fittings.length, 1)
  assert.equal(compactPad.drawing.liftCount, 7)
  assert.deepEqual(compactPad.drawing.connectionCheck.findings, [])
  const traced = await call('guide_factory', {
    planLink: 'http://127.0.0.1:5173/#kit=split4',
    connection: 'S1',
  })
  assert.equal(traced.drawing.trace.fromFloor, 4)
  const guideView = decodeProposal(traced.drawing.previewLink)
  assert.equal(guideView.preview, 'stack')
  assert.equal(stackPreview(guideView)?.route.tiles, 53)
  const linkToSplit = traced.drawing.trace.previewLink
  assert.deepEqual(decodeProposal(linkToSplit).focus, { key: 'S1', floor: 4 })
  assert.equal(connectionPreview(decodeProposal(linkToSplit))?.target.id, 'ore-split')
  const splitFocus = await call('guide_factory', { planLink: linkToSplit })
  assert.equal(splitFocus.drawing.trace.key, 'S1')
  assert.equal(splitFocus.drawing.trace.outputs.length, 3)
  assert.equal(traced.drawing.trace.inputs[0].key, 'L1')
  assert.deepEqual(
    traced.drawing.trace.outputs.map((v: { rate: number }) => v.rate),
    [20, 20, 20],
  )
  const roofStep = await call('read_build_step', { planLink: '#kit=split4', step: 3 })
  assert.equal(roofStep.map.placements[1].key, 'S1')
  assert.equal(roofStep.map.placements[1].connections.length, 4)
  await call('guide_factory', { planLink: compactPad.planLink, connection: 'M999' }, true)
  const limited = await call('guide_factory', {
    planLink: compactPad.planLink,
    localBelts: false,
    deck: 3,
  })
  assert.equal(limited.drawing.mode, 'transfers')
  assert.equal(limited.drawing.foundationCount, 40)
  assert.equal(limited.drawing.decks[2].holes.length, 4)
  assert.equal(limited.drawing.placements.length, 3)
  assert.equal(limited.micro.padFits, true)
  const starter = await call('blueprint_rows', {
    planLink: limited.planLink,
    fromGuide: true,
    designer: 2,
  })
  assert.equal(starter.compactTower.distribution, 'starter')
  assert(starter.compactTower.previewLink.endsWith('#tower=starter'))
  assert.equal(starter.compactTower.withinGuideDimensions, false)
  assert.equal(starter.compactTower.lifts, 6)
  const connect = await call('read_build_step', { planLink: limited.planLink, step: 2 })
  assert.deepEqual(
    connect.map.placements.map((t: { key: string }) => t.key),
    ['L1', 'L2', 'L3'],
  )
  const narrow = await call('guide_factory', {
    planLink: limited.planLink,
    padTiles: { width: 3, depth: 3 },
  })
  assert.equal(narrow.micro.padFits, false)
  assert.deepEqual(narrow.suggestedChange, { padTiles: { width: 4, depth: 4 } })
  assert.equal(
    (await call('guide_factory', { planLink: limited.planLink, padTiles: null })).drawing.mode,
    'three-way',
  )
  await call('guide_factory', { padTiles: { width: 1, depth: 4 } }, true)
  const upgraded = await call('guide_factory', {
    planLink: rooftop.planLink,
    goals: [{ item: 'Reinforced Iron Plate', rate: 5 }],
    reserves: [{ item: 'Iron Rod', rate: 0 }],
    distribution: 'balanced',
    bridge: false,
    deck: 3,
  })
  assert.equal(upgraded.drawing.mode, 'reinforced')
  assert.equal(upgraded.drawing.placements.length, 3)
  assert.equal(upgraded.drawing.liftCount, 6)
  const dedicated = await call('blueprint_rows', {
    planLink: upgraded.planLink,
    fromGuide: true,
    designer: 2,
  })
  assert.equal(dedicated.compactTower.distribution, 'dedicated')
  assert.equal(dedicated.compactTower.machines, 9)
  const expanded = await call('guide_factory', {
    planLink: split.planLink,
    goals: [{ item: 'Reinforced Iron Plate', rate: 5 }],
    growth: 'remote',
  })
  assert.equal(expanded.requiredPerMinute, 80)
  assert.equal(expanded.shortBy, 20)
  assert.equal(
    expanded.transfers.filter((l: { method: string }) => l.method.includes('truck')).length,
    2,
  )
  const redirected = await call('guide_factory', {
    planLink: expanded.planLink,
    reserves: [{ item: 'Iron Rod', rate: 0 }],
    block: 1,
  })
  assert.equal(redirected.shortBy, 0)
  assert.equal(redirected.requiredPerMinute, 60)
  assert.equal(redirected.blocks.length, 1)
  assert.equal(redirected.blocks[0].instructions[0].clockPercent, 100)
  const layout = await call('route_factory', {
    planLink: redirected.singleTargetLink,
    build: 'up',
    distribution: 'balanced',
    bridge: true,
    floor: 3,
  })
  assert.equal(layout.foundations, 84)
  assert.deepEqual(layout.openRoof, ['smelt-a', 'smelt-b'])
  assert.equal(layout.floor.floor, 3)
  const ground = await call('route_factory', { planLink: layout.planLink, floor: 1 })
  assert(ground.runs.some((r: { bridge: boolean }) => r.bridge))
  assert(ground.lifts.some((l: { toFloor: number }) => l.toFloor === 3))
  assert.equal(layout.liftCount, 7)
  assert.equal(decodeProposal(layout.planLink).project.route?.distribution, 'balanced')
  const left = await call('route_factory', { planLink: '#kit=plates4', rate: 6, maxFloors: 4 })
  assert.equal(left.suggestedChange.maxFloors, 5)
  const taller = await call('route_factory', {
    planLink: left.planLink,
    maxFloors: 5,
    connection: 'l2',
    floor: 4,
  })
  assert.equal(taller.foundations, 67)
  const towerView = decodeProposal(taller.previewLink)
  assert.equal(towerView.preview, 'stack')
  assert.equal(stackPreview(towerView)?.route.tiles, 67)
  assert.equal((await call('route_factory', { planLink: taller.previewLink })).liftCount, 11)
  assert.equal(taller.trace.fromFloor, 5)
  assert.equal(taller.trace.toFloor, 4)
  const selectedLift = connectionPreview(decodeProposal(taller.trace.previewLink))!
  assert.equal(selectedLift.floor, 4)
  assert.equal(selectedLift.target.id, taller.trace.id)
  const focused = await call('route_factory', { planLink: taller.trace.previewLink })
  assert.equal(focused.trace.key, 'L2')
  assert.equal(decodeProposal(focused.trace.previewLink).focus?.floor, 4)
  const merger = await call('route_factory', { planLink: '#kit=plates4&part=M3' })
  assert.equal(merger.trace.id, 'screws')
  assert.equal(merger.trace.outputs[0].key, 'L6')
  assert.equal(connectionPreview(decodeProposal(merger.trace.previewLink))?.floor, 1)
  await call('route_factory', { planLink: '#kit=plates4&part=M3000' }, true)
  assert.deepEqual(taller.connectionCheck.findings, [])
  const smallPad = await call('route_factory', {
    product: 'Reinforced Iron Plate',
    rate: 10,
    padTiles: { width: 4, depth: 4 },
    maxFloors: 5,
  })
  assert.equal(smallPad.decks.length, 5)
  const restored = await call('route_factory', { planLink: smallPad.planLink, connection: 'M1' })
  assert.equal(restored.trace.key, 'M1')
  assert.equal(restored.foundations, smallPad.foundations)
  await call('route_factory', { planLink: '#kit=split4' }, true)
  const scaled = await call('route_factory', {
    product: 'Reinforced Iron Plate',
    rate: 6,
    build: 'up',
    distribution: 'balanced',
    floor: 4,
  })
  assert.equal(scaled.openRoof.length, 3)
  assert.equal(scaled.connectionCheck.checked, 26)
  assert.deepEqual(scaled.connectionCheck.findings, [])
  assert.equal(scaled.junctions.length, 7)
  assert.equal(scaled.liftCount, 10)
  const again = await call('route_factory', { planLink: scaled.planLink, floor: 1 })
  assert.equal(again.runs.filter((r: { bridge: boolean }) => r.bridge).length, 2)
  assert.equal(again.minimumBeltTier, 2)
  const plateRows = await call('route_factory', {
    product: 'Iron Plate',
    rate: 60,
    build: 'up',
    floor: 2,
  })
  assert.equal(plateRows.minimumBeltTier, 2)
  assert.equal(plateRows.openRoof.length, 3)
  assert(plateRows.junctions.length >= 4)
  assert.deepEqual(plateRows.connectionCheck.findings, [])
  assert(plateRows.runs.some((l: { rate: number }) => l.rate === 90))
  await call('route_factory', { product: 'Iron Rod', rate: 5, build: 'out' }, true)
  await call('map_resources', { file: 'sample' }, true)
  await call('survey_site', { file: 'sample', x: 0, y: 0, planLink: layout.planLink }, true)
  const sample = await call('inspect_factory', { file: 'sample' })
  assert.equal(sample.source, 'sample')
  const trains = await call('inspect_trains', { file: 'sample', query: 'North' })
  assert.equal(trains.total, 1)
  assert.equal(trains.trains[0].stops[1].station, 'South Factory')
  const pure = await call('guide_factory', { miner: 2, purity: 'pure' })
  assert.deepEqual(
    pure.branches.map((b: { originalAllocation: number }) => b.originalAllocation),
    [80, 80, 80],
  )
  const west = {
    file: 'sample',
    west: -120,
    east: 0,
    north: -60,
    south: 0,
    product: 'Reinforced Iron Plate',
  }
  const section = await call('inspect_area', west)
  assert.equal(section.rebuild.floorCount, 3)
  assert.equal(section.rebuild.machines, 9)
  assert.equal(section.demandPerMinute.Screws, 20)
  await call('inspect_area', { ...west, west: 20 }, true)
  const review = await call('diagnose_factory', {
    file: 'sample',
    includeChecks: true,
    query: 'Iron Plate',
    limit: 1,
  })
  assert.equal(review.findings[0].checks.length, 4)
  assert.deepEqual(review.findings[0].checks[1].atMeters, [-81, 38, 0])
  assert(review.findings[0].checks[1].action.includes('100% or less'))
  const findings = await call('diagnose_factory', { file: 'sample' })
  assert.equal(findings.roof.machinesChecked, 11)
  const withPuffs = await call('diagnose_factory', { file: 'sample', smoke: 'all', query: 'roof' })
  assert(withPuffs.roof.machinesChecked > findings.roof.machinesChecked)
  const link = findings.findings.find((v: { code: string }) => v.code === 'belt')
  const trace = await call('trace_connections', { file: 'sample', id: link.id })
  assert(trace.reached.some((x: { maxPerMinute?: number }) => x.maxPerMinute === 60))
  const comparison = await call('compare_saves', { before: 'sample', after: 'sample' })
  assert.equal(comparison.totalModified, 0)
  const snapshot = await call('read_live', { demo: true })
  assert.equal(snapshot.source, 'demo')
  assert.equal(snapshot.matched, 2)
  await call('read_live', {}, true)
  const shopping = await call('pack_for_site', {
    tower: 'starter',
    freeSlots: 3,
    trip: 2,
    near: { x: 0, y: 0 },
    file: 'sample',
  })
  assert.equal(shopping.scope, 'blueprint')
  assert.equal(shopping.trips, 3)
  assert.equal(shopping.totalStacks, 7)
  assert.equal(shopping.pickups.length, 2)
  assert.equal(shopping.materials[0].quantity, 59)
  assert.equal(shopping.materials[1].findElsewhere, 29)
  const machineKit = await call('pack_for_site', { fromGuide: true, planLink: limited.planLink })
  assert.equal(machineKit.scope, 'machines')
  assert(machineKit.materials.length > 0)
  assert.equal(machineKit.pickups, undefined)
  await call('pack_for_site', { file: 'sample' }, true)
  await call('pack_for_site', { trip: 5 }, true)
  const delivery = await call('plan_delivery', { distanceMeters: 500, riseMeters: 12 })
  assert.equal(delivery.receiver.clockPercent, 44.444444)
  assert.equal(delivery.receiver.suppliedOutputPerMinute, 2.222222)
  assert.equal(delivery.requested.missingPerMinute['Iron Plate'], 16.666667)
  assert.deepEqual(delivery.receiver.missingPerMinute, {})
  assert.equal(delivery.remainingPerMinute.Screws, 53.333333)
  assert.equal(delivery.remainingPerMinute['Iron Rod'], 20)
  assert.equal(delivery.transfers.length, 2)
  assert.equal(delivery.transfers[1].via, 'truck')
  assert.equal(delivery.transfers[0].riseMeters, 12)
  assert.equal(decodeProposal(delivery.receiver.planLink).project.overrides.Desc_IronScrew_C, 'external')
  assert.equal(delivery.source.preview.endsWith('#tower=starter'), true)
  const underfed = await call('plan_delivery', {
    sourceLink: limited.planLink,
    distanceMeters: 450,
    useAvailable: false,
  })
  assert.equal(underfed.receiver.clockPercent, 100)
  assert.equal(underfed.receiver.missingPerMinute['Iron Plate'], 16.666667)
  assert.equal(underfed.transfers[0].via, 'belt')
  assert.equal(underfed.remainingPerMinute.Screws, 20)
  const little = await call('plan_delivery', {
    available: [
      { item: 'Iron Plate', rate: 6 },
      { item: 'Screws', rate: 12 },
    ],
    distanceMeters: 20,
  })
  assert.equal(little.receiver.targetPerMinute, 1)
  assert.equal(little.receiver.clockPercent, 20)
  await call('plan_delivery', { distanceMeters: 10, targetRate: 10 }, true)
  await call(
    'plan_delivery',
    { distanceMeters: 10, sourceLink: limited.planLink, available: [{ item: 'Screws', rate: 6 }] },
    true,
  )
  const freight = await call('estimate_transport', { item: 'Iron Ore', rate: 120, roundTripMinutes: 10 })
  assert(freight.minimums['Freight cars required'] >= 1)
  await call('inspect_factory', { file: '../../.ssh/id_rsa.sav' }, true)
  await call('inspect_factory', { file: 'Broken.sav' }, true)
  await call('plan_factory', { planFile: 'Alias.beltline.json' }, true)
  await call('plan_factory', { product: 'Fake item', rate: 75 }, true)
  const fixtureRoot = process.env.BELTLINE_FIXTURES
  if (fixtureRoot) {
    for (const file of ['Release-032.sav', 'Another-1-2.sav', 'two-foundations-1-2.sbp']) {
      await copyFile(join(fixtureRoot, file), join(directory, file))
      const snapshot = await call('inspect_factory', { file })
      console.log(file, snapshot.totals)
      if (file === 'Release-032.sav') assert.equal(snapshot.totals.machines, 37)
      if (file === 'Another-1-2.sav' && process.env.BELTLINE_TEST_ATLAS) {
        const resources = await call('map_resources', { file, near: { x: 2737, y: -1482 }, limit: 3 })
        assert(resources.exploredOnly)
        assert.equal(resources.total, 8)
        assert.equal(resources.summary[0].matched, 1)
        assert.equal(resources.summary[0].untappedAt100, 450)
        assert.equal(resources.summary[0].atSavedClocks, 240)
        const tower = await call('survey_site', { file, x: 2728, y: -1464, tower: 'balanced' })
        assert.deepEqual(tower.tiles, [5, 5])
        assert.equal(tower.floors, 3)
        assert.equal(tower.blueprint.beltEndsAtBestSite.length, 2)
        assert.equal(tower.blueprint.possibleInternalVentObstructions, 0)
        const three = await call('survey_site', { file, x: 2728, y: -1464, tower: 'starter' })
        assert.equal(three.blueprint.beltEndsAtBestSite.length, 4)
        assert.equal(
          three.blueprint.beltEndsAtBestSite.find((p: { item: string }) => p.item === 'Screws')
            .nominalPerMinute,
          80,
        )
        assert.equal(three.blueprint.possibleInternalVentObstructions, 0)
        await copyFile(join(fixtureRoot, 'two-foundations-1-2.sbp'), join(directory, 'Plan.sbp'))
        const site = await call('survey_site', { file, x: 2728, y: -1464, blueprintFile: 'Plan.sbp' })
        assert.deepEqual(site.tiles, [5, 5])
        assert.equal(site.blueprint.totalBeltEnds, 0)
        assert(!site.planLink)
        const sites = await call('survey_site', { file, x: 2728, y: -1464, planLink: layout.planLink })
        assert(sites.best.length)
        const whole = await call('survey_site', {
          file,
          x: 2728,
          y: -1464,
          planLink: rooftop.planLink,
          fromGuide: true,
        })
        assert.equal(whole.floors, 2)
        assert.deepEqual(whole.tiles, [6, 7])
        assert(whole.best.length)
        const iron = await call('map_resources', { file, resource: 'Iron Ore' })
        assert(iron.total > 0)
        const anchored = await call('survey_site', {
          file,
          nodeId: iron.nodes[0].id,
          planLink: rooftop.planLink,
          fromGuide: true,
        })
        assert.equal(anchored.anchor.requiredPerMinute, 60)
        assert(anchored.anchor.nominalPerMinute > 0)
        assert(anchored.screened <= 4)
        await call('survey_site', { file, nodeId: 'unexplored', planLink: layout.planLink }, true)
        assert(sites.best.every((s: { x: number; y: number }) => s.x % 8 === 0 && s.y % 8 === 0))
        console.log(resources.total, 'explored resources and', sites.screened, 'candidate sites checked')
      }
      if (file === 'two-foundations-1-2.sbp') assert.equal(snapshot.totals.foundations, 2)
    }
  }
  console.log(
    'Connected, read guide, ran audit prompt, exercised all tools and tested refusal of invalid inputs.',
  )
} finally {
  await client.close()
  await rm(directory, { recursive: true, force: true })
}
