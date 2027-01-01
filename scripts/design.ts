// Turns a design from the blueprint builder into a game blueprint. Meters in,
// X east, Y south, Z up. The writer uses centimeters.
import type { Blueprint } from '@etothepii/satisfactory-file-parser'
import { designers, fmt, nameOf } from '../src/core/catalog.ts'
import { wirePoles } from '../src/builder/power.ts'
import { reroute } from '../src/builder/route.ts'
import { simulate } from '../src/builder/simulate.ts'
import {
  FLOOR,
  INPUT,
  isEdge,
  isMachine,
  LIFT,
  portsOf,
  slabTiles,
  steps,
  type Board,
} from '../src/builder/workshop.ts'
import { blockedBy, findPart } from '../src/builder/workshop.ts'
import data from './blueprint-data.json' with { type: 'json' }
import { library, powerSockets, type Point, type Terminal } from './iron-tower.ts'

const BEND = 2,
  CLIMB = 4
const pole = 'Build_PowerPoleMk1_C',
  foundation = 'Build_Foundation_8x1_01_C'
const beltType = (tier: number) => `Build_ConveyorBeltMk${tier}_C`,
  liftType = (tier: number) => `Build_ConveyorLiftMk${tier}_C`
const cm = (x: number, y: number, z: number): Point => ({ x: x * 100, y: y * 100, z: z * 100 })
const base = (floor: number) => 1 + (floor - 1) * FLOOR
export class DesignError extends Error {
  name = 'DesignError'
}

export async function designBlueprint(
  source: Board,
): Promise<{ blueprint: Blueprint; machines: number; poles: number }> {
  const board = reroute(source)
  const machines = board.parts.filter((p) => isMachine(p.type))
  if (!machines.length) throw new DesignError('Place at least one machine first.')
  for (const p of board.parts) {
    const why = blockedBy(board, p)
    if (why) throw new DesignError('Move the parts marked in red first. ' + why + '.')
    if (isMachine(p.type) && !p.recipe) throw new DesignError('Choose what every machine makes first.')
  }
  if (board.belts.some((l) => !l.path)) throw new DesignError('Some belts have no room yet.')
  const wiring = wirePoles(board)
  if (wiring.missing.length)
    throw new DesignError('Leave a free spot near each machine for a power pole.')
  const tiers = new Set(board.belts.map((l) => l.tier))
  if (board.parts.some((p) => p.type === LIFT)) tiers.add(board.belt)
  if (tiers.has(6)) throw new DesignError('Mk.6 belts cannot be written yet. Use Mk.5 or slower.')
  const lib = await library([
    ...board.parts.filter((p) => !isEdge(p.type) && p.type !== LIFT).map((p) => p.type),
    ...[...tiers].flatMap((t) => [beltType(t), liftType(t)]),
  ])
  const b = lib.create()
  type Actor = ReturnType<typeof b.place>
  const actors = new Map<string, Actor>(),
    ends = new Map<string, Terminal>()
  const key = (part: string, port: number) => part + ':' + port

  for (const t of slabTiles(board)) b.place(foundation, lib.transform(cm(t.x, t.z, base(t.floor) - 0.5)))
  for (const p of board.parts) {
    const ports = portsOf(p)
    if (isEdge(p.type)) {
      ends.set(key(p.id, 0), { position: cm(p.x, p.z, base(p.floor) + 1) })
      continue
    }
    if (p.type === LIFT) {
      const from = base(p.floor) + 1,
        to = base(p.to ?? p.floor) + 1
      const made = b.lift(
        liftType(board.belt),
        cm(p.x, p.z, from),
        (to - from) * 100,
        p.turn * 90,
        ((p.turn + (p.exit ?? 0)) % 4) * 90,
      )
      ends.set(key(p.id, 0), { building: made.lift, name: 'ConveyorAny0', position: made.input })
      ends.set(key(p.id, 1), { building: made.lift, name: 'ConveyorAny1', position: made.output })
      continue
    }
    // Machines face south in their own frame. Splitters and mergers face east.
    const machine = isMachine(p.type)
    const actor = b.place(
      p.type,
      lib.transform(cm(p.x, p.z, base(p.floor) + (machine ? 0 : 1)), p.turn * 90 - (machine ? 90 : 0)),
    )
    actors.set(p.id, actor)
    if (machine) {
      const path = (data.recipePaths as Record<string, string>)[p.recipe!]
      if (!path) throw new DesignError('That recipe cannot be written yet.')
      b.setRecipe(actor, path)
      // A file cannot bring its own power shards.
      b.setClock(actor, Math.min(100, p.clock ?? 100) / 100)
    }
    for (const port of ports)
      ends.set(key(p.id, port.ref.port), {
        building: actor,
        name: port.name,
        position: b.worldPoint(actor, lib.connector(p.type, port.name).offset),
      })
  }

  for (const l of board.belts) {
    const type = beltType(l.tier),
      path = l.path!
    const floor = portsOf(findPart(board, l.from.part)!)[l.from.port].floor
    const last = ends.get(key(l.to.part, l.to.port))!
    let at = ends.get(key(l.from.part, l.from.port))!
    const point = ([x, z, up]: (typeof path)[number]) => cm(x, z, base(floor) + 1 + (up ? CLIMB : 0))
    const heading = (i: number) => {
      const [a, z] = [path[i], path[i + 1]]
      return steps.findIndex(
        ([dx, dz]) => dx === Math.sign(z[0] - a[0]) && dz === Math.sign(z[1] - a[1]),
      )
    }
    const straight = (to: Terminal) => {
      const gap = Math.hypot(to.position.x - at.position.x, to.position.y - at.position.y)
      if (gap < 1) return false
      if (gap < 49) throw new DesignError('A belt is too short to build. Move its parts further apart.')
      at = { building: b.belt(type, at, to), name: 'ConveyorAny1', position: to.position }
      return true
    }
    for (let i = 1; i < path.length; i++) {
      const p = path[i],
        next = path[i + 1]
      if (!next) {
        // A bend can end right at the socket. Then only the link is missing.
        if (!straight(last) && at.building && last.building) b.link(at, last)
        break
      }
      const enter = heading(i - 1)
      if (next[2] !== p[2]) {
        const start = point(p)
        const climb = b.lift(
          liftType(l.tier),
          start,
          (next[2] ? CLIMB : -CLIMB) * 100,
          enter * 90,
          heading(i + 1) * 90,
        )
        const foot: Terminal = { building: climb.lift, name: 'ConveyorAny0', position: climb.input }
        if (!straight(foot)) b.link(at, foot)
        at = { building: climb.lift, name: 'ConveyorAny1', position: climb.output }
        i++
        continue
      }
      const leave = heading(i)
      const [ex, ey] = steps[enter],
        [lx, ly] = steps[leave]
      const corner = point(p)
      straight({
        position: { ...corner, x: corner.x - ex * BEND * 100, y: corner.y - ey * BEND * 100 },
      })
      at = b.beltTurn(type, at, { x: ex, y: ey, z: 0 }, { x: lx, y: ly, z: 0 }, BEND * 100)
    }
  }

  let before: Terminal | undefined
  for (const spot of wiring.poles) {
    const post = b.place(pole, lib.transform(cm(spot.x, spot.z, base(spot.floor))))
    const top: Terminal = {
      building: post,
      name: b.powerConnector(post),
      position: b.worldPoint(post, cm(...powerSockets[pole])),
    }
    for (const id of spot.machines) {
      const actor = actors.get(id)!,
        { type } = findPart(board, id)!
      b.wire(top, {
        building: actor,
        name: b.powerConnector(actor),
        position: b.worldPoint(actor, cm(...(powerSockets[type] ?? [0, 0, 6]))),
      })
    }
    if (before) b.wire(before, top)
    before = top
  }

  const flow = simulate(board)
  const needs = board.parts
    .filter((p) => p.type === INPUT && p.item && p.rate)
    .map((p) => `${fmt(p.rate!)} ${nameOf(p.item!)}`)
  const makes = Object.entries(flow.made).map(([id, n]) => `${fmt(n)} ${nameOf(id)}`)
  const name =
    'BL ' +
    (board.name
      .replace(/[^\w .-]+/g, '')
      .trim()
      .slice(0, 36)
      .replace(/[. ]+$/, '') || 'Design')
  const blueprint = b.build(name, {
    description:
      (needs.length ? `In per minute: ${needs.join(', ')}. ` : '') +
      (makes.length ? `Out: ${makes.join(', ')}. ` : '') +
      'Connect one power line to any pole.',
    designerSize: designers[board.tier - 1] / 8,
  })
  return { blueprint, machines: machines.length, poles: wiring.poles.length }
}
