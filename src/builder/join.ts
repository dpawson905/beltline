import { belts, fmt, nameOf, parts as prices, addAmounts, type Amounts } from '../core/catalog.ts'
import { layLinks, type Lane } from './lanes.ts'
import { simulate, type Flow } from './simulate.ts'
import { locksOf, type Lock } from './unlocks.ts'
import {
  beltLength,
  blockedBy,
  crossings,
  emptyBoard,
  FLOOR,
  INPUT,
  isEdge,
  isMachine,
  LIFT,
  materialsOf,
  MERGER,
  OUTPUT,
  powerOf,
  sizeOf,
  spin,
  SPLITTER,
  type Board,
  type Part,
} from './workshop.ts'

// Several blueprints joined into one factory. Blocks sit on the foundation
// grid: x and z are the tile of their top left corner. Each one points at a
// design on the shelf, so editing the design updates every factory using it.
export type Block = { id: string; design: string; x: number; z: number; turn: number }
export type End = { block: string; part: string }
export type Link = { id: string; from: End; to: End; tier: number }
export type Site = { name: string; blocks: Block[]; links: Link[] }
export type Placed = Block & {
  name: string
  // The design as it stands on the site, already turned.
  board: Board
  size: number
  cx: number
  cz: number
}
export const TILE = 8,
  GAP = 2,
  MAX_BLOCKS = 24,
  MAX_LINKS = 120,
  // One splitter or merger serves this many belts.
  FAN = 3,
  REACH = 60

export function turnBoard(b: Board, turn: number): Board {
  if (!(turn % 4)) return b
  return {
    ...b,
    parts: b.parts.map((p) => {
      const [x, z] = spin(p.x, p.z, turn)
      return { ...p, x, z, turn: (p.turn + turn) % 4 }
    }),
    belts: b.belts.map((l) => ({
      ...l,
      path: l.path?.map(([x, z, up]) => [...spin(x, z, turn), up] as [number, number, 0 | 1]),
    })),
  }
}
export function placeBlocks(
  site: Pick<Site, 'blocks'>,
  find: (id: string) => Board | undefined,
): Placed[] {
  const seen = new Map<string, number>()
  return site.blocks.flatMap((k) => {
    const board = find(k.design)
    if (!board) return []
    const n = (seen.get(board.name) ?? 0) + 1
    seen.set(board.name, n)
    const size = sizeOf(board)
    return [
      {
        ...k,
        board: turnBoard(board, k.turn),
        name: board.name + (n > 1 ? ' ' + n : ''),
        size,
        cx: k.x * TILE + size / 2,
        cz: k.z * TILE + size / 2,
      },
    ]
  })
}
export type Gate = {
  end: End
  out: boolean
  x: number
  z: number
  // The way the belt runs here.
  turn: number
  floor: number
  item?: string
  // What the blueprint uses or makes here when it runs by itself.
  rate: number
}
const alone = new WeakMap<Board, Flow>()
export function flowOf(b: Board) {
  let flow = alone.get(b)
  if (!flow) alone.set(b, (flow = simulate(b)))
  return flow
}
export const gatesOf = (k: Placed): Gate[] =>
  k.board.parts
    .filter((p) => isEdge(p.type))
    .map((p) => {
      const out = p.type === OUTPUT,
        flow = flowOf(k.board)
      const belt = k.board.belts.find((l) => (out ? l.to : l.from).part === p.id)
      return {
        end: { block: k.id, part: p.id },
        out,
        x: k.cx + p.x,
        z: k.cz + p.z,
        turn: p.turn,
        floor: p.floor,
        item: out ? Object.keys(flow.mix[belt?.id ?? ''] ?? {})[0] : p.item,
        rate: flow.rate[belt?.id ?? ''] ?? 0,
      }
    })
export const keyOf = (e: End) => e.block + '/' + e.part
export const sameEnd = (a: End, b: End) => a.block === b.block && a.part === b.part
export const tierFor = (rate: number) => {
  const i = belts.findIndex((n) => n >= rate - 1e-3)
  return (i < 0 ? belts.length : i + 1) as number
}
const number = (list: { id: string }[], prefix: string) => {
  let n = 1
  while (list.some((v) => v.id === prefix + n)) n++
  return prefix + n
}

// Tiles each block covers, and whether two of them collide.
const tiles = (k: { board: Board } | Board) => sizeOf('board' in k ? k.board : k) / TILE
export const overlaps = (a: Placed, b: Placed, gap = 0) =>
  a.x < b.x + tiles(b) + gap &&
  b.x < a.x + tiles(a) + gap &&
  a.z < b.z + tiles(b) + gap &&
  b.z < a.z + tiles(a) + gap

// The free spot nearest to where a new block should go, with room for belts.
export function freeSpot(placed: Placed[], board: Board, beside?: Placed, left = false) {
  if (!placed.length) return { x: 0, z: 0 }
  const n = tiles(board)
  const at = beside ?? placed.reduce((a, b) => (b.x + tiles(b) > a.x + tiles(a) ? b : a))
  const wish = { x: left ? at.x - n - GAP : at.x + tiles(at) + GAP, z: at.z }
  const free = (x: number, z: number) =>
    placed.every(
      (k) =>
        x >= k.x + tiles(k) + GAP ||
        k.x >= x + n + GAP ||
        z >= k.z + tiles(k) + GAP ||
        k.z >= z + n + GAP,
    )
  let best = wish,
    near = Infinity
  for (let x = -REACH; x <= REACH; x++)
    for (let z = -REACH; z <= REACH; z++) {
      // Staying in the same column or row keeps belts short.
      const d = Math.abs(x - wish.x) * 1.5 + Math.abs(z - wish.z)
      if (d < near && free(x, z)) [best, near] = [{ x, z }, d]
    }
  return best
}
export function addBlock(
  site: Site,
  placed: Placed[],
  design: string,
  board: Board,
  beside?: Placed,
  left = false,
): { site: Site; id: string } {
  const id = number(site.blocks, 'k')
  const spot = freeSpot(placed, board, beside, left)
  return { id, site: { ...site, blocks: [...site.blocks, { id, design, turn: 0, ...spot }] } }
}
export const removeBlock = (site: Site, id: string): Site => ({
  ...site,
  blocks: site.blocks.filter((k) => k.id !== id),
  links: site.links.filter((l) => l.from.block !== id && l.to.block !== id),
})
// Why two gates cannot be joined, or nothing when they can.
export function refuse(site: Site, from: Gate, to: Gate): string {
  if (from.end.block === to.end.block) return 'Connect two different blueprints.'
  if (site.links.some((l) => sameEnd(l.from, from.end) && sameEnd(l.to, to.end)))
    return 'These two are already connected.'
  if (site.links.filter((l) => sameEnd(l.from, from.end)).length >= FAN)
    return `One output can feed up to ${FAN} inputs.`
  if (site.links.filter((l) => sameEnd(l.to, to.end)).length >= FAN)
    return `One input can take up to ${FAN} belts.`
  if (site.links.length >= MAX_LINKS) return 'This factory has no room for more belts.'
  return ''
}
export const addLink = (site: Site, from: Gate, to: Gate, rate = from.rate): Site => ({
  ...site,
  links: [
    ...site.links,
    { id: number(site.links, 'c'), from: from.end, to: to.end, tier: tierFor(rate || to.rate) },
  ],
})
// Connect every input that is still short to the nearest output with parts to spare.
export function autoLink(site: Site, placed: Placed[]): { site: Site; added: number } {
  const gates = placed.flatMap(gatesOf)
  const outs = gates.filter((g) => g.out && g.item && g.rate > 0),
    ins = gates.filter((g) => !g.out && g.item && g.rate > 0)
  const spare = new Map(outs.map((g) => [g, g.rate])),
    short = new Map(ins.map((g) => [g, g.rate]))
  const find = (list: Gate[], e: End) => list.find((g) => sameEnd(g.end, e))
  const take = (a: Gate, b: Gate) => {
    const n = Math.min(spare.get(a)!, short.get(b)!)
    spare.set(a, spare.get(a)! - n)
    short.set(b, short.get(b)! - n)
    return n
  }
  for (const l of site.links) {
    const a = find(outs, l.from),
      b = find(ins, l.to)
    if (a && b) take(a, b)
  }
  let next = site,
    added = 0
  for (;;) {
    let best: [Gate, Gate] | undefined,
      near = Infinity
    for (const b of ins)
      for (const a of outs) {
        if (a.item !== b.item || spare.get(a)! < 0.01 || short.get(b)! < 0.01) continue
        if (refuse(next, a, b)) continue
        const d =
          Math.hypot(a.x - b.x, a.z - b.z) +
          // Prefer one belt each before adding splitters and mergers.
          (next.links.some((l) => sameEnd(l.from, a.end) || sameEnd(l.to, b.end)) ? 1e4 : 0)
        if (d < near) [best, near] = [[a, b], d]
      }
    if (!best) return { site: next, added }
    next = addLink(next, ...best, take(...best))
    added++
  }
}

// One big board, where each connection is an ordinary belt. Joined inputs and
// outputs become pass-through parts, or a splitter or merger when shared.
function weld(placed: Placed[], links: Link[], lanes: Record<string, Lane>): Board {
  const feeds = (e: End) => links.filter((l) => sameEnd(l.to, e)),
    leads = (e: End) => links.filter((l) => sameEnd(l.from, e))
  const b = emptyBoard('Factory', 3)
  for (const k of placed) {
    const shift = new Map<string, number>()
    for (const p of k.board.parts) {
      const end = { block: k.id, part: p.id },
        n = p.type === INPUT ? feeds(end).length : p.type === OUTPUT ? leads(end).length : 0
      const type = !n ? p.type : n === 1 ? LIFT : p.type === INPUT ? MERGER : SPLITTER
      if (n && p.type === INPUT) shift.set(p.id, type === LIFT ? 1 : 3)
      b.parts.push({ ...p, id: keyOf(end), type })
    }
    for (const l of k.board.belts)
      b.belts.push({
        ...l,
        id: k.id + '/' + l.id,
        from: { part: k.id + '/' + l.from.part, port: shift.get(l.from.part) ?? l.from.port },
        to: { part: k.id + '/' + l.to.part, port: l.to.port },
      })
  }
  for (const l of links)
    b.belts.push({
      id: l.id,
      tier: l.tier,
      from: { part: keyOf(l.from), port: 1 + leads(l.from).indexOf(l) },
      to: { part: keyOf(l.to), port: feeds(l.to).indexOf(l) },
      path: lanes[l.id]?.path,
    })
  return b
}
export type Note = { id: string; text: string; bad: boolean; design?: boolean }
export type Need = { item: string; rate: number; gates: Gate[] }
export type Factory = {
  placed: Placed[]
  links: Link[]
  gates: Gate[]
  lanes: Record<string, Lane>
  flow: Flow
  needs: Need[]
  makes: { item: string; rate: number }[]
  notes: Note[]
  power: number
  cost: Amounts
}
// What keeps a single design from being exported.
export function blockersOf(b: Board) {
  const blocked = b.parts.some((p) => blockedBy(b, p))
  return [
    ...(b.parts.some((p) => isMachine(p.type)) ? [] : ['Place at least one machine first.']),
    ...(blocked ? ['Move the parts marked in red first.'] : []),
    ...(b.belts.some((l) => !l.path) ? ['Make room for the belts shown as dashed lines.'] : []),
    ...(b.parts.some((p) => isMachine(p.type) && !p.recipe) ? ['Pick a recipe for every machine.'] : []),
  ]
}
export function review(site: Omit<Site, 'name'>, find: (id: string) => Board | undefined): Factory {
  const placed = placeBlocks(site, find)
  const gates = placed.flatMap(gatesOf)
  const gateAt = (e: End) => gates.find((g) => sameEnd(g.end, e))
  // A connection is forgotten when its blueprint no longer has that input or output.
  const links = site.links.filter((l) => gateAt(l.from)?.out && gateAt(l.to)?.out === false)
  const lanes = layLinks(
    placed,
    links.map((l) => ({ id: l.id, from: gateAt(l.from)!, to: gateAt(l.to)! })),
  )
  const flow = simulate(weld(placed, links, lanes))
  const nameFor = (id: string) => placed.find((k) => k.id === id)!.name
  const notes: Note[] = []
  const say = (id: string, text: string, bad = true, design = false) =>
    notes.push({ id, text, bad, design })

  placed.forEach((a, i) => {
    for (const b of placed.slice(i + 1))
      if (overlaps(a, b)) say(a.id, `${a.name} overlaps ${b.name}. Move one of them.`)
  })
  for (const l of links) {
    const a = gateAt(l.from)!,
      b = gateAt(l.to)!,
      lane = lanes[l.id]
    const names = `${nameFor(l.from.block)} to ${nameFor(l.to.block)}`
    if (!lane) say(l.id, `No room for the belt from ${names}. Move the blueprints further apart.`)
    else if (lane.tangled)
      say(l.id, `The belt from ${names} runs into another belt. Leave more space there.`)
    if (a.item && b.item && a.item !== b.item)
      say(
        l.id,
        `${nameFor(l.from.block)} sends ${nameOf(a.item)}, but ${nameFor(l.to.block)} needs ${nameOf(b.item)} there.`,
      )
  }
  const needs = new Map<string, Need>(),
    makes = new Map<string, number>()
  const rateAt = (g: Gate) => {
    const k = placed.find((v) => v.id === g.end.block)!
    const belt = k.board.belts.find((l) => (g.out ? l.to : l.from).part === g.end.part)
    const id = k.id + '/' + belt?.id
    return { got: flow.rate[id] ?? 0, offered: flow.offer[id] ?? 0 }
  }
  for (const g of gates) {
    const joined = links.filter((l) => sameEnd(g.out ? l.from : l.to, g.end))
    const { got, offered } = rateAt(g)
    if (!joined.length) {
      if (g.out) {
        if (g.item && got > 0.001) makes.set(g.item, (makes.get(g.item) ?? 0) + got)
      } else if (g.item && g.rate > 0.001) {
        const need = needs.get(g.item) ?? { item: g.item, rate: 0, gates: [] }
        need.rate += g.rate
        need.gates.push(g)
        needs.set(g.item, need)
      }
      continue
    }
    if (!joined.every((l) => lanes[l.id])) continue
    const name = nameFor(g.end.block)
    const clash = joined.some((l) => {
      const other = gateAt(g.out ? l.to : l.from)!
      return other.item && g.item && other.item !== g.item
    })
    if (clash || !g.item) continue
    if (!g.out && offered < g.rate - 0.01) {
      // Either the makers fall short, or the belt between them is too slow.
      const slow = joined.find(
        (l) =>
          flow.rate[l.id] > belts[l.tier - 1] - 0.01 &&
          rateAt(gateAt(l.from)!).offered > flow.rate[l.id] + 0.01,
      )
      say(
        slow?.id ?? g.end.block,
        slow
          ? `The belt to ${name} carries only ${fmt(belts[slow.tier - 1])}/min. Use a faster one.`
          : `${name} gets ${fmt(offered)} of the ${fmt(g.rate)} ${nameOf(g.item)}/min it needs.`,
      )
    } else if (g.out && offered > got + 0.01)
      say(
        g.end.block,
        `${name} can send ${fmt(offered - got)} more ${nameOf(g.item)}/min than the next blueprint takes.`,
        false,
      )
  }
  for (const k of placed) {
    const own = flowOf(k.board).issues.filter(
      (i) => i.bad && !links.some((l) => l.to.block === k.id && l.to.part === i.id),
    )
    const text = blockersOf(k.board)[0] ?? own[0]?.text
    if (text) say(k.id, `Inside ${k.name}: ${text}`, true, true)
    if (!k.board.parts.some((p) => isEdge(p.type)))
      say(k.id, `${k.name} has no input or output to connect. Add one in the blueprint.`, true, true)
  }
  const cost: Amounts = {}
  for (const k of placed) addAmounts(cost, materialsOf(k.board))
  addAmounts(cost, linkParts(links, lanes, gateAt))
  return {
    placed,
    links,
    gates,
    lanes,
    flow,
    needs: [...needs.values()].sort((a, b) => b.rate - a.rate),
    makes: [...makes].map(([item, rate]) => ({ item, rate })),
    notes: notes.sort((a, b) => Number(b.bad) - Number(a.bad)),
    power: placed.reduce((n, k) => n + powerOf(k.board), 0),
    cost,
  }
}
const sections = (m: number) => Math.max(1, Math.ceil(m / 2))
function linkParts(
  links: Link[],
  lanes: Record<string, Lane>,
  gateAt: (e: End) => Gate | undefined,
): Amounts {
  const total: Amounts = {}
  const shared = (pick: (l: Link) => End) =>
    new Set(
      links
        .filter((l) => links.some((o) => o !== l && sameEnd(pick(o), pick(l))))
        .map((l) => keyOf(pick(l))),
    ).size
  for (const l of links) {
    const path = lanes[l.id]?.path
    if (!path) continue
    const climb = Math.abs(gateAt(l.from)!.floor - gateAt(l.to)!.floor) * FLOOR
    if (beltLength(path)) addAmounts(total, prices.belts[l.tier - 1], sections(beltLength(path)))
    addAmounts(total, prices.lifts[l.tier - 1], crossings({ ...l, path } as never) * 2 * sections(4))
    if (climb) addAmounts(total, prices.lifts[l.tier - 1], sections(climb))
  }
  addAmounts(
    total,
    prices.splitter,
    shared((l) => l.from),
  )
  addAmounts(
    total,
    prices.merger,
    shared((l) => l.to),
  )
  return total
}
// What the whole factory needs unlocked before the game lets you build it.
export function factoryLocks(f: Factory, done: string[], recipes?: string[]): Lock[] {
  const list = new Map<string, Lock>()
  for (const k of f.placed) for (const l of locksOf(k.board, done, recipes)) list.set(l.what, l)
  const between = {
    ...emptyBoard(),
    belts: f.links.map((l) => ({
      id: l.id,
      tier: l.tier,
      from: { part: '', port: 0 },
      to: { part: '', port: 0 },
      path: f.lanes[l.id]?.path,
    })),
    parts: [
      [f.links.map((l) => keyOf(l.from)), SPLITTER],
      [f.links.map((l) => keyOf(l.to)), MERGER],
    ].flatMap(([ends, type]): Part[] =>
      new Set(ends).size < ends.length
        ? [{ id: '', type: type as string, x: 0, z: 0, turn: 0, floor: 1 }]
        : [],
    ),
  }
  for (const l of locksOf(between, done, recipes))
    if (!l.what.startsWith('Blueprint Designer')) list.set(l.what, l)
  return [...list.values()]
}
// Designs that make something this factory still has to bring in.
export const makersOf = (item: string, designs: { id: string; board: Board }[]) =>
  designs.filter((d) => (flowOf(d.board).made[item] ?? 0) > 0.001)

// Flow of one block, under the names its own design uses.
export function flowIn(f: Flow, block: string): Flow {
  const pick = <T>(all: Record<string, T>) =>
    Object.fromEntries(
      Object.entries(all).flatMap(([id, v]) =>
        id.startsWith(block + '/') ? [[id.slice(block.length + 1), v]] : [],
      ),
    )
  return {
    rate: pick(f.rate),
    offer: pick(f.offer),
    mix: pick(f.mix),
    use: pick(f.use),
    made: {},
    issues: [],
  }
}

export type Step = { id: string; title: string; text: string }
const way = (n: number, plus: string, minus: string) =>
  n ? `${Math.abs(n)} foundation${Math.abs(n) === 1 ? '' : 's'} ${n > 0 ? plus : minus}` : ''
export const turnText = (turn: number) =>
  ['', 'Turn it a quarter clockwise.', 'Turn it around.', 'Turn it a quarter counterclockwise.'][turn]
export const sideText = (g: Gate) => {
  const outward = (g.turn + (g.out ? 0 : 2)) % 4
  return ['right', 'bottom', 'left', 'top'][outward]
}
// The order to build it in, in words that match the drawing.
export function buildSteps(f: Factory): Step[] {
  const first = f.placed[0]
  if (!first) return []
  const steps: Step[] = f.placed.map((k) => {
    const gap = [way(k.x - first.x, 'right', 'left'), way(k.z - first.z, 'down', 'up')].filter(Boolean)
    return {
      id: 'place-' + k.id,
      title: `Place ${k.name}`,
      text: [
        k === first
          ? 'Start on flat ground. Everything else is measured from its top left corner.'
          : `Put its top left corner ${gap.join(' and ') || 'level with'} from the top left corner of ${first.name}.`,
        turnText(k.turn),
      ]
        .filter(Boolean)
        .join(' '),
    }
  })
  const gate = (e: End) => f.gates.find((g) => sameEnd(g.end, e))!
  const nameFor = (id: string) => f.placed.find((k) => k.id === id)!.name
  for (const l of f.links) {
    const a = gate(l.from),
      b = gate(l.to),
      path = f.lanes[l.id]?.path
    const over = path ? crossings({ ...l, path } as never) : 0
    const fans = f.links.filter((o) => sameEnd(o.from, l.from)).length > 1,
      joins = f.links.filter((o) => sameEnd(o.to, l.to)).length > 1
    const length = Math.round(beltLength(path))
    steps.push({
      id: 'belt-' + l.id,
      title: `Connect ${nameFor(l.from.block)} to ${nameFor(l.to.block)}`,
      text: [
        a.item ? `Carries ${nameOf(a.item)}.` : '',
        length
          ? `Lay about ${length} m of Mk.${l.tier} belt from the ${sideText(a)} side to the ${sideText(b)} side.`
          : 'Their belt ends touch. Check that the game joined them. If not, rebuild one end.',
        fans ? 'This output is shared, so put a splitter on it.' : '',
        joins ? 'Several belts meet at this input, so put a merger there.' : '',
        over ? `It crosses another belt ${over === 1 ? 'once' : over + ' times'}. Lift it over.` : '',
        a.floor !== b.floor ? `Use a conveyor lift from floor ${a.floor} to floor ${b.floor}.` : '',
      ]
        .filter(Boolean)
        .join(' '),
    })
  }
  if (f.placed.length > 1)
    steps.push({
      id: 'power',
      title: 'Join the power',
      text: `Run a power line from a pole in each blueprint to the next. The factory uses ${fmt(f.power, 1)} MW.`,
    })
  for (const n of f.needs)
    steps.push({
      id: 'need-' + n.item,
      title: `Bring in ${fmt(n.rate)} ${nameOf(n.item)} per minute`,
      text:
        n.gates
          .map((g) => `${fmt(g.rate)} to the ${sideText(g)} side of ${nameFor(g.end.block)}`)
          .join(', ') + '.',
    })
  return steps
}

// Read a stored factory. Anything damaged is left out.
export function readSite(value: unknown): Site {
  const v = value as Partial<Site> | null
  const text = (s: unknown): s is string => typeof s === 'string' && /^[\w-]{1,40}$/.test(s)
  const whole = (n: unknown, low: number, high: number) =>
    Number.isInteger(n) && (n as number) >= low && (n as number) <= high
  const unique = <T extends { id: string }>(list: T[]) =>
    list.filter((a, i) => list.findIndex((b) => b.id === a.id) === i)
  const blocks = unique(
    (Array.isArray(v?.blocks) ? v.blocks : [])
      .filter(
        (k) =>
          text(k?.id) &&
          text(k.design) &&
          whole(k.x, -REACH, REACH) &&
          whole(k.z, -REACH, REACH) &&
          whole(k.turn, 0, 3),
      )
      .map(({ id, design, x, z, turn }) => ({ id, design, x, z, turn })),
  ).slice(0, MAX_BLOCKS)
  const known = (e: unknown) => {
    const end = e as End | undefined
    return text(end?.part) && blocks.some((k) => k.id === end.block)
  }
  const links = unique(
    (Array.isArray(v?.links) ? v.links : [])
      .filter((l) => text(l?.id) && known(l.from) && known(l.to) && whole(l.tier, 1, belts.length))
      .map(({ id, from, to, tier }) => ({
        id,
        from: { block: from.block, part: from.part },
        to: { block: to.block, part: to.part },
        tier,
      })),
  ).slice(0, MAX_LINKS)
  const name = typeof v?.name === 'string' ? v.name.trim().slice(0, 40) : ''
  return { name: name || 'My factory', blocks, links }
}
