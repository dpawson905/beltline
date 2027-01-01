import { IRON_ORE, extractorFor, items, machines, nameOf } from '../core/catalog'
import { guide, mines, nodeRate, preset } from '../core/guide'
import { START_GUIDE } from '../core/guideConfig'
import { INITIAL, readProject, type Project } from '../core/project'
import { type Place, type World } from './data'
import { purity, type ResourceNode, type XY } from './land'

export type Extraction = {
  node: ResourceNode
  extractor?: Place
  nominal: number
  installed?: number
  distance?: number
}
const drill = (n: ResourceNode, miner: number) =>
  n.kind === 'satellite'
    ? 'Build_FrackingExtractor_C'
    : n.kind !== 'node' || !n.item
      ? undefined
      : extractorFor(n.item, miner)
export function yieldAt(node: ResourceNode, miner: number) {
  const machine = drill(node, miner)
  return ((machine && machines[machine]?.rate) || 0) * node.purity
}
// Match by horizontal position and elevation. This is intentionally an
// estimate. A modded or displaced extractor can be outside the tolerance.
export function surveyNodes(world: World, nodes: ResourceNode[], miner = 1, near?: XY) {
  const extractors = world.places.filter((b) =>
    /^Build_(Miner|OilPump|FrackingExtractor|FrackingSmasher)/.test(b.type),
  )
  const used = new Set<string>()
  const pairs: { node: ResourceNode; extractor: Place; d: number }[] = []
  for (const n of nodes) {
    const type = n.kind === 'well' ? 'Build_FrackingSmasher_C' : drill(n, 1)
    if (!type) continue
    for (const p of extractors) {
      if (type === 'Build_MinerMk1_C' ? !p.type.startsWith('Build_MinerMk') : p.type !== type) continue
      const d = Math.hypot(p.at[0] - n.x, p.at[1] - n.y)
      if (d > 7 || Math.abs(p.at[2] - n.z) > 14) continue
      pairs.push({ node: n, extractor: p, d })
    }
  }
  const assigned = new Map<ResourceNode, Place>()
  for (const { node, extractor } of pairs.sort((a, b) => a.d - b.d)) {
    if (!assigned.has(node) && !used.has(extractor.id)) {
      assigned.set(node, extractor)
      used.add(extractor.id)
    }
  }
  return nodes
    .map((node): Extraction => {
      const extractor = assigned.get(node)
      const base = extractor && machines[extractor.type]?.rate
      // Satellite clocks and power depend on a separate, associated pressurizer.
      return {
        node,
        extractor,
        nominal: yieldAt(node, miner),
        installed:
          node.kind === 'node' && extractor && base
            ? extractor.paused
              ? 0
              : (base * node.purity * extractor.clock) / 100
            : undefined,
        distance: near ? Math.hypot(node.x - near.x, node.y - near.y) : undefined,
      }
    })
    .sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0))
}
export function resourceTotals(list: Extraction[]) {
  const groups = new Map<
    string,
    {
      item: string
      kind: ResourceNode['kind']
      count: number
      impure: number
      normal: number
      pure: number
      tapped: number
      installed?: number
      nominal: number
      spare: number
    }
  >()
  for (const { node: n, extractor, nominal, installed } of list) {
    if (!n.item || n.kind === 'well') continue
    const id = n.kind + '-' + n.item
    const g = groups.get(id) ?? {
      item: n.item,
      kind: n.kind,
      count: 0,
      impure: 0,
      normal: 0,
      pure: 0,
      tapped: 0,
      nominal: 0,
      spare: 0,
    }
    g.count++
    if (n.purity === 2) g.pure++
    else if (n.purity === 1) g.normal++
    else g.impure++
    if (extractor) g.tapped++
    else g.spare += nominal
    g.nominal += nominal
    if (installed !== undefined) g.installed = (g.installed ?? 0) + installed
    groups.set(id, g)
  }
  return [...groups.values()].sort((a, b) => nameOf(a.item).localeCompare(nameOf(b.item)))
}

export function canSplit(n: ResourceNode) {
  return n.kind === 'node' && !!n.item && !!items[n.item] && mines.includes(n.item)
}

export function projectAtNode(n: ResourceNode, miner = 1, preferences: Project = INITIAL) {
  if (!canSplit(n)) throw new Error('Choose a solid resource node to start a split.')
  const resource = n.item!
  const cfg = preset(
    {
      ...START_GUIDE,
      miner,
      purity: n.purity,
      growth: 'up',
      smoke: preferences.guide?.smoke ?? preferences.route?.smoke ?? START_GUIDE.smoke,
    },
    resource,
  )
  const capacity = nodeRate(cfg)
  const branch = guide(INITIAL, cfg).branches[0]
  const product = resource === IRON_ORE ? INITIAL.product : branch.item
  const rate = resource === IRON_ORE ? capacity / 12 : branch.original
  const name = purity(n.purity) + ' ' + nameOf(resource) + ' · Mk.' + miner
  return readProject({
    ...INITIAL,
    name,
    product,
    rate,
    miner,
    purity: n.purity,
    belt: preferences.belt,
    pipe: preferences.pipe,
    limits: { [resource]: capacity },
    guide: { ...cfg, nodeId: n.id },
  })
}
