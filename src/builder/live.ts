// Turns a design into single steps for the "Satisfactory MCP Server" mod, which
// builds them in the running game. The game uses meters, X east, Y south, Z up.
import { byRecipe, fmt, nameOf, primary, recipes } from '../core/catalog.ts'
import { wirePoles } from './power.ts'
import { reroute } from './route.ts'
import {
  FLOOR,
  INPUT,
  isEdge,
  isMachine,
  labelOf,
  LIFT,
  OUTPUT,
  portsOf,
  shardsFor,
  sizeOf,
  slabTiles,
  spin,
  type Board,
  type Part,
  type PortRef,
} from './workshop.ts'

// The middle of the design, the ground below it, and how far it is turned.
export type Site = { x: number; y: number; z: number; turn: number }
type Spot = { x: number; y: number; z: number }
export type Step = {
  tool: 'build' | 'build_belt' | 'build_road' | 'wire' | 'set_recipe' | 'set_clock'
  label: string
  input: Record<string, unknown>
  // Without these the rest has nothing to stand on.
  vital?: boolean
  at?: Spot
  yaw?: number
  // Foundations are not separate objects in the game and go another way.
  type?: string
  product?: string
}
// Clock speeds are a choice, because they can use up power shards.
export type Speed = Step & { needs: number }
export type Work = { steps: Step[]; byHand: string[]; speeds: Speed[] }
export const byHandSpeed = (s: Speed) => 'Set the clock speed: ' + s.label

const FOUNDATION = 'Build_Foundation_8x1_01_C',
  POLE = 'Build_PowerPoleMk1_C'
const TILE = 8,
  SLAB = 1,
  CLIMB = 4
// The mod finds a building by what the build menu calls it.
const menu = (type: string) => type.replace('Build_', 'Desc_')
const tidy = (n: number) => Math.round(n * 100) / 100

// Clear of the player, in line with the game's own foundation grid.
export function siteAhead(b: Board, player: Spot, yaw: number): Omit<Site, 'z'> {
  const turn = ((Math.round(yaw / 90) % 4) + 4) % 4
  const [dx, dy] = spin(sizeOf(b) / 2 + 6, 0, turn)
  const middle = (sizeOf(b) / TILE) % 2 ? TILE / 2 : 0
  const snap = (v: number) => Math.round((v - middle) / TILE) * TILE + middle
  return { x: snap(player.x + dx), y: snap(player.y + dy), turn }
}
export const inside = (b: Board, site: Omit<Site, 'z'>, p: { x: number; y: number }, edge = 0) =>
  Math.max(Math.abs(p.x - site.x), Math.abs(p.y - site.y)) < sizeOf(b) / 2 + edge
// Where to measure the ground: the corners and middle of every tile.
export function soundings(b: Board, site: Omit<Site, 'z'>) {
  const half = sizeOf(b) / 2,
    spots: { x: number; y: number }[] = []
  for (let x = -half; x <= half; x += TILE)
    for (let y = -half; y <= half; y += TILE) spots.push({ x: site.x + x, y: site.y + y })
  return spots
}

// The mod picks the first recipe whose product contains the name it is given.
export function recipeHelp(p: Part): 'sure' | 'check' | 'hand' {
  const product = nameOf(primary(byRecipe.get(p.recipe!)!)).toLowerCase()
  const makes = recipes
    .filter((r) => r.machine === p.type)
    .map((r) => Object.keys(r.outputs).map((o) => nameOf(o).toLowerCase()))
  if (makes.some((m) => m.some((n) => n !== product && n.includes(product)))) return 'hand'
  return makes.filter((m) => m.includes(product)).length > 1 ? 'check' : 'sure'
}

export function workFor(source: Board, site: Site): Work {
  const b = reroute(source),
    steps: Step[] = [],
    byHand: string[] = []
  const place = (x: number, z: number, up: number): Spot => {
    const [dx, dy] = spin(x, z, site.turn)
    return { x: tidy(site.x + dx), y: tidy(site.y + dy), z: tidy(site.z + up) }
  }
  const floorOf = (floor: number) => SLAB + (floor - 1) * FLOOR
  const build = (type: string, label: string, at: Spot, yaw: number, vital = true) => {
    const angle = (((yaw + site.turn * 90) % 360) + 360) % 360
    steps.push({
      tool: 'build',
      label,
      input: { query: menu(type), ...at, yaw: angle, flat_z: at.z },
      vital,
      at,
      yaw: angle,
      type,
    })
  }
  const { poles } = wirePoles(b)
  const speeds: Speed[] = [],
    check: string[] = [],
    choose: string[] = []
  // From the ground up, because the mod looks for a floor from above.
  for (let floor = 1; floor <= b.floors; floor++) {
    for (const t of slabTiles(b))
      if (t.floor === floor)
        build(FOUNDATION, 'Foundation', place(t.x, t.z, floorOf(floor) - SLAB / 2), 0)
    for (const p of b.parts) {
      if (p.floor !== floor || isEdge(p.type) || p.type === LIFT) continue
      const machine = isMachine(p.type)
      const at = place(p.x, p.z, floorOf(floor) + (machine ? 0 : 1))
      build(p.type, labelOf(p), at, p.turn * 90 - (machine ? 90 : 0))
      if (!machine || !p.recipe) continue
      const product = nameOf(primary(byRecipe.get(p.recipe)!)),
        help = recipeHelp(p)
      if (help === 'hand') choose.push(labelOf(p))
      else
        steps.push({
          tool: 'set_recipe',
          label: 'Recipe: ' + product,
          input: { ...at, product, radius_m: 1 },
          product,
        })
      if (help === 'check') check.push(byRecipe.get(p.recipe)!.name)
      if ((p.clock ?? 100) !== 100)
        speeds.push({
          tool: 'set_clock',
          label: `${labelOf(p)} to ${fmt(p.clock!)}%`,
          input: { ...at, percent: p.clock, radius_m: 1 },
          needs: shardsFor(p.clock),
        })
    }
    for (const p of poles)
      if (p.floor === floor) build(POLE, 'Power pole', place(p.x, p.z, floorOf(floor)), 0, false)
  }

  const port = (r: PortRef) => {
    const part = b.parts.find((p) => p.id === r.part)!,
      v = portsOf(part)[r.port]
    return { part, at: place(v.x, v.z, floorOf(v.floor) + 1), floor: v.floor }
  }
  let free = 0
  for (const l of b.belts) {
    const from = port(l.from),
      to = port(l.to),
      path = l.path ?? []
    const name = `${labelOf(from.part)} to ${labelOf(to.part)}`
    if (from.part.type === INPUT) {
      byHand.push(
        `Bring ${from.part.item ? nameOf(from.part.item) : 'items'} to the ${labelOf(to.part).toLowerCase()}`,
      )
      continue
    }
    if (from.part.type === LIFT || to.part.type === LIFT || path.some((p) => p[2])) {
      byHand.push(`Belt with a lift: ${name}`)
      continue
    }
    if (to.part.type === OUTPUT) {
      // The mod can only end a belt at something.
      byHand.push(`Take the ${labelOf(from.part).toLowerCase()}'s output where you want it`)
      continue
    }
    // With one corner there is only one way to go. With more, the game picks
    // where to turn.
    if (path.length > 3) free++
    steps.push({
      tool: 'build_belt',
      label: 'Belt: ' + name,
      input: {
        query: `Desc_ConveyorBeltMk${l.tier}_C`,
        from_x: from.at.x,
        from_y: from.at.y,
        from_z: from.at.z,
        to_x: to.at.x,
        to_y: to.at.y,
        to_z: to.at.z,
        radius_m: 0.7,
        mode: 'straight',
      },
      type: `Build_ConveyorBeltMk${l.tier}_C`,
    })
  }

  const wire = (label: string, a: Spot, c: Spot, reach: number) =>
    steps.push({
      tool: 'wire',
      label,
      input: { x1: a.x, y1: a.y, z1: a.z, x2: c.x, y2: c.y, z2: c.z, r1: 1.5, r2: reach },
    })
  poles.forEach((p, i) => {
    const top = place(p.x, p.z, floorOf(p.floor) + CLIMB + 3)
    for (const id of p.machines) {
      const m = b.parts.find((v) => v.id === id)!
      wire('Power for ' + labelOf(m), top, place(m.x, m.z, floorOf(m.floor) + 5), 6)
    }
    const last = poles[i - 1]
    if (last) wire('Power line', place(last.x, last.z, floorOf(last.floor) + CLIMB + 3), top, 1.5)
  })
  if (free) byHand.push(`Look at the belts with several corners (${free}), which may turn elsewhere`)
  if (poles.length) byHand.push('Connect one power line to any pole')
  if (choose.length) byHand.push('Choose the recipe of: ' + [...new Set(choose)].join(', '))
  if (check.length) byHand.push('Check that the recipe is: ' + [...new Set(check)].join(', '))
  return { steps, byHand, speeds }
}
