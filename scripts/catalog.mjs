// Generate numeric planning data from the local community export. No game art,
// textures, saves, descriptions or binaries are embedded in the catalogue.
import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const source =
  process.argv[2] ||
  process.env.SATISFACTORY_DOCS ||
  [
    'C:/Program Files (x86)/Steam/steamapps/common/Satisfactory',
    'D:/SteamLibrary/steamapps/common/Satisfactory',
    '/mnt/c/Program Files (x86)/Steam/steamapps/common/Satisfactory',
    '/mnt/d/SteamLibrary/steamapps/common/Satisfactory',
  ]
    .map((root) => resolve(root, 'CommunityResources/Docs/en-US.json'))
    .find((path) => existsSync(path))
if (!source)
  throw new Error('Pass the path to CommunityResources/Docs/en-US.json to npm run catalog -- "path"')
const bytes = await readFile(source)
const text = new TextDecoder(bytes[0] === 255 ? 'utf-16le' : 'utf-8').decode(bytes)
const blocks = JSON.parse(text)
const groups = new Map(blocks.map((g) => [g.NativeClass.split('.').pop().replace(/'/g, ''), g.Classes]))
const classes = new Map(blocks.flatMap((b) => b.Classes.map((c) => [c.ClassName, c])))
const recipes = groups.get('FGRecipe')
const resources = new Set(groups.get('FGResourceDescriptor').map((c) => c.ClassName))
const items = {}
function item(id) {
  if (items[id]) return items[id]
  const c = classes.get(id)
  if (!c?.mDisplayName) throw new Error('Missing item ' + id)
  return (items[id] = {
    name: c.mDisplayName,
    ...(resources.has(id) ? { resource: true } : {}),
    ...(['RF_GAS', 'RF_LIQUID'].includes(c.mForm) ? { fluid: true } : {}),
    stack: +c.mCachedStackSize || 1,
  })
}
function amounts(s) {
  if (!s || s === '()') return {}
  const entries = [...s.matchAll(/\.([A-Za-z0-9_]+_C)'",Amount=(\d+)/g)]
  if (!entries.length || entries.length !== s.split('Amount=').length - 1)
    throw new Error('Unexpected ingredient syntax ' + s)
  return Object.fromEntries(entries.map(([, id, n]) => [id, +n / (item(id).fluid ? 1000 : 1)]))
}
// Unreal stores each collision volume in local centimeters. Compute a
// conservative envelope including the antenna and any tilted sub-boxes.
function clearance(raw) {
  const low = [Infinity, Infinity, Infinity],
    high = low.map((x) => -x)
  for (const piece of raw.split(/,(?=\((?:Type=CT_[A-Za-z]+,)?ClearanceBox=)/)) {
    function vector(key, fallback) {
      const body = piece.split(key + '=(')[1]?.split(')')[0]
      if (!body) return fallback
      return fallback.map((n, i) => {
        const value = body.match(new RegExp('XYZW'[i] + '=([-0-9.]+)'))
        return value ? +value[1] : n
      })
    }
    const lo = vector('Min', [0, 0, 0]),
      hi = vector('Max', [0, 0, 0])
    const move = vector('Translation', [0, 0, 0]),
      scale = vector('Scale3D', [1, 1, 1])
    const [x, y, z, w] = vector('Rotation', [0, 0, 0, 1])
    const rot = [
      [1 - 2 * y * y - 2 * z * z, 2 * x * y - 2 * z * w, 2 * x * z + 2 * y * w],
      [2 * x * y + 2 * z * w, 1 - 2 * x * x - 2 * z * z, 2 * y * z - 2 * x * w],
      [2 * x * z - 2 * y * w, 2 * y * z + 2 * x * w, 1 - 2 * x * x - 2 * y * y],
    ]
    for (let k = 0; k < 8; k++)
      for (let i = 0; i < 3; i++) {
        const v = move[i] + rot[i].reduce((s, a, j) => s + a * scale[j] * (k & (1 << j) ? hi : lo)[j], 0)
        low[i] = Math.min(low[i], v)
        high[i] = Math.max(high[i], v)
      }
  }
  return {
    size: high
      .map((n, i) => Math.ceil((n - low[i]) * 0.1 - 1e-6) * 0.1)
      .map((n) => Number(n.toFixed(1))),
    center: high.map((n, i) => Number(((n + low[i]) / 200).toFixed(3))),
  }
}
const machines = {}
for (const type of [
  'Manufacturer',
  'ManufacturerVariablePower',
  'ResourceExtractor',
  'WaterPump',
  'FrackingExtractor',
  'FrackingActivator',
]) {
  for (const c of groups.get('FGBuildable' + type)) {
    const id = c.ClassName
    const descriptor = id.replace(/^Build_/, 'Desc_')
    const recipe = recipes.find(
      (r) => r.mProduct.includes('.' + descriptor + "'") && r.mProducedIn.includes('BP_BuildGun'),
    )
    if (!recipe) throw new Error('Unknown building ' + id)
    const extractor = c.mExtractCycleTime !== undefined
    machines[id] = {
      name: c.mDisplayName,
      descriptor,
      cost: amounts(recipe.mIngredients),
      power: +c.mPowerConsumption,
      ...clearance(c.mClearanceData),
      exponent: +c.mPowerConsumptionExponent,
      slots: c.mCanChangeProductionBoost === 'True' ? +c.mProductionShardSlotSize || 1 : 0,
      ...(extractor
        ? { rate: (60 * +c.mItemsPerCycle) / +c.mExtractCycleTime / (id.includes('Miner') ? 1 : 1000) }
        : {}),
    }
  }
}
const production = []
for (const r of recipes) {
  const machine = Object.keys(machines).find((id) => r.mProducedIn.includes('.' + id + '"'))
  if (!machine) continue
  const outputs = amounts(r.mProduct)
  const inputs = amounts(r.mIngredients)
  if (!Object.keys(outputs).length || !(+r.mManufactoringDuration > 0))
    throw new Error('Bad recipe ' + r.ClassName)
  const power = +r.mVariablePowerConsumptionConstant
  production.push({
    id: r.ClassName,
    name: r.mDisplayName,
    machine,
    seconds: +r.mManufactoringDuration,
    inputs,
    outputs,
    ...(power ? { power: [power, power + +r.mVariablePowerConsumptionFactor] } : {}),
  })
}
const belts = groups
  .get('FGBuildableConveyorBelt')
  .map((c) => Number(c.mSpeed) / 2)
  .sort((a, b) => a - b)
const pipes = [...new Set(groups.get('FGBuildablePipeline').map((c) => Number(c.mFlowLimit) * 60))].sort(
  (a, b) => a - b,
)
const designers = groups
  .get('FGBuildableBlueprintDesigner')
  .map((d) => +d.mDimensions.match(/X=(\d+)/)[1] * 8)
  .sort((a, b) => a - b)
// Native row exports use paths from this exact installation instead of
// guessing Unreal folder names from display strings.
const recipePaths = Object.fromEntries(
  recipes
    .filter((r) => production.some((v) => v.id === r.ClassName))
    .map((r) => [r.ClassName, r.FullName.replace(/^\S+\s+/, '')]),
)
const construction = Object.fromEntries(
  recipes
    .filter(
      (r) =>
        r.mProducedIn.includes('BP_BuildGun') &&
        /^(?:Recipe_(?:Foundation_8x1_01|PowerLine|PowerPole|Conveyor|Pipeline|Smelter|Foundry|Constructor|Assembler|Manufacturer|OilRefinery|Blender|Packager))/.test(
          r.ClassName,
        ),
    )
    .map((r) => [
      r.ClassName,
      Object.fromEntries(
        [...r.mIngredients.matchAll(/ItemClass="[^']+'([^']+)'",Amount=(\d+)/g)].map(([, k, v]) => [
          k,
          Number(v),
        ]),
      ),
    ]),
)
await writeFile(
  fileURLToPath(new URL('../scripts/blueprint-data.json', import.meta.url)),
  JSON.stringify({ recipePaths, construction }, null, 2) + '\n',
)
// Survey footprints for buildings that do not run production recipes.
// Preserve the actor offset for belt sockets and exhaust outlets.
const structures = {}
for (const [id, c] of classes) {
  if (
    !/^Build_(?:Generator|Power|PriorityPower|AlienPowerBuilding|Train|TruckStation|FluidTruckStation|DroneStation|StorageContainer|PipeStorage|IndustrialTank|CentralStorage|ResourceSink|Railroad(?:Block|Path)Signal)/.test(
      id,
    ) ||
    !c.mClearanceData?.includes('ClearanceBox=')
  )
    continue
  const data = clearance(c.mClearanceData)
  if (data.size.every((n) => Number.isFinite(n) && n > 0))
    structures[id] = { name: c.mDisplayName, ...data }
}
// Construction costs for the pieces a routed layout adds around its machines.
// Belts, lifts and pipes charge this amount for every 2 m.
const cost = (name) => {
  const recipe = recipes.find((r) => r.ClassName === `Recipe_${name}_C`)
  if (!recipe) throw new Error('Unknown building ' + name)
  return amounts(recipe.mIngredients)
}
const parts = {
  belts: belts.map((_, i) => cost('ConveyorBeltMk' + (i + 1))),
  lifts: belts.map((_, i) => cost('ConveyorLiftMk' + (i + 1))),
  pipes: [cost('Pipeline'), cost('PipelineMK2')],
  splitter: cost('ConveyorAttachmentSplitter'),
  merger: cost('ConveyorAttachmentMerger'),
  foundation: cost('Foundation_8x1_01'),
}
const database = { belts, pipes, designers, items, machines, structures, parts, recipes: production }
// Solid items a player can carry, with the object path a save stores for each.
// Equipment is left out because the game keeps extra state with every piece.
// Descriptors omit their own path, so read it from recipes and schematics.
const paths = new Map([...text.matchAll(/\/Game\/[\w\/-]+\.(\w+_C)\b/g)].map(([path, id]) => [id, path]))
const carried = Object.fromEntries(
  [...groups]
    .filter(([type]) => !/^FG(?:Equipment|Building|Vehicle)Descriptor$/.test(type))
    .flatMap(([, list]) => list)
    .filter(
      (c) =>
        c.mForm === 'RF_SOLID' && +c.mCachedStackSize > 0 && c.mDisplayName && paths.has(c.ClassName),
    )
    .map((c) => [
      c.ClassName,
      { name: c.mDisplayName, stack: +c.mCachedStackSize, path: paths.get(c.ClassName) },
    ]),
)
const products = Object.fromEntries(
  recipes
    .map((r) => [
      r.ClassName,
      [...r.mProduct.matchAll(/\.([A-Za-z0-9_]+_C)'/g)].map(([, id]) => id).filter((id) => carried[id]),
    ])
    .filter(([, list]) => list.length),
)
await writeFile(
  fileURLToPath(new URL('../src/core/inventory.json', import.meta.url)),
  JSON.stringify({ items: carried, recipes: products }, null, 2) + '\n',
)
// Everything a HUB milestone records in a save, including the hidden
// schematics it unlocks along the way. Stop if a game update adds a new kind.
const flags = {
  BP_UnlockMap_C: 'mIsMapUnlocked',
  BP_UnlockBuildEfficiency_C: 'mIsBuildingEfficiencyUnlocked',
  BP_UnlockBuildOverclock_C: 'mIsBuildingOverclockUnlocked',
  BP_UnlockBlueprints_C: 'mIsBlueprintsUnlocked',
  BP_UnlockCustomizer_C: 'mIsCustomizerUnlocked',
}
// The game rebuilds these from the purchased schematics when a save loads.
const derived = new Set([
  'BP_UnlockInfoOnly_C',
  'BP_UnlockScannableResource_C',
  'BP_UnlockScannableObject_C',
  'BP_UnlockCheckmark_C',
])
const classPaths = (value = '') => [...value.matchAll(/'(\/[^']+_C)'/g)].map(([, path]) => path)
function unlocked(id, result, seen = new Set()) {
  if (seen.has(id)) return result
  seen.add(id)
  const schematic = classes.get(id)
  if (!schematic) throw new Error('Unknown schematic ' + id)
  result.schematics.push(schematic.FullName.replace(/^\S+\s+/, ''))
  for (const u of schematic.mUnlocks || []) {
    if (u.Class === 'BP_UnlockRecipe_C') result.recipes.push(...classPaths(u.mRecipes))
    else if (u.Class === 'BP_UnlockItemDescriptor_C')
      result.items.push(...classPaths(u.mItemDescriptors))
    else if (u.Class === 'BP_UnlockInventorySlot_C') result.slots += +u.mNumInventorySlotsToUnlock
    else if (u.Class === 'BP_UnlockArmEquipmentSlot_C') result.hands += +u.mNumArmEquipmentSlotsToUnlock
    else if (u.Class === 'BP_UnlockSchematic_C')
      for (const path of classPaths(u.mSchematics)) unlocked(path.split('.').pop(), result, seen)
    else if (flags[u.Class]) result.flags.push(flags[u.Class])
    else if (!derived.has(u.Class)) throw new Error('Unknown unlock ' + u.Class + ' in ' + id)
  }
  return result
}
const milestones = Object.fromEntries(
  groups
    .get('FGSchematic')
    .filter((c) => c.mType === 'EST_Milestone')
    .sort((a, b) => a.mTechTier - b.mTechTier || a.ClassName.localeCompare(b.ClassName))
    .map((c) => [
      c.ClassName,
      {
        name: c.mDisplayName,
        tier: +c.mTechTier,
        cost: amounts(c.mCost),
        ...unlocked(c.ClassName, {
          schematics: [],
          recipes: [],
          items: [],
          flags: [],
          slots: 0,
          hands: 0,
        }),
      },
    ]),
)
await writeFile(
  fileURLToPath(new URL('../src/core/milestones.json', import.meta.url)),
  JSON.stringify(milestones, null, 2) + '\n',
)
const dest = fileURLToPath(new URL('../src/core/catalog.json', import.meta.url))
await writeFile(dest, JSON.stringify(database, null, 2) + '\n')
console.log(
  Object.keys(items).length,
  'items,',
  Object.keys(machines).length,
  'machines,',
  production.length,
  'automated recipes.',
)
