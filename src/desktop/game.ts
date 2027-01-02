import {
  byHandSpeed,
  inside,
  siteAhead,
  soundings,
  workFor,
  type Site,
  type Step,
  type Work,
} from '../builder/live'
import { sizeOf, type Board } from '../builder/workshop'
import {
  between,
  blocked,
  rowsOf,
  spotKey,
  spotsOf,
  tilesOf,
  workForDrawing,
  type Drawing,
  type Ends,
  type Floor,
} from '../builder/drawing'
import {
  courseOf,
  curveBlocked,
  heightsOf,
  probesOf,
  trackOf,
  workForCurve,
  type Road,
} from '../builder/curve'
import { areasOf, type Plants } from '../builder/plants'
import { call } from './rust'

type Answer = Record<string, unknown> & { error?: string; reasons?: string }
export type Spot = { x: number; y: number; z: number }
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
// The mod lists "FGCDName (What the player would read)", and a state of its own.
const plainly = (reasons = '') =>
  [...reasons.matchAll(/FGCD(\w+) \(([^)]*)\)/g)]
    .filter(([, name]) => name !== 'Initializing')
    .map(([, , text]) => text)
    .join(' ') || reasons.trim()
const ask = async (tool: string, input: Record<string, unknown> = {}) => {
  const answer = await call<Answer>('ask_game', { tool, input })
  if (answer.error) throw new Error(plainly(answer.reasons) || answer.error)
  if (answer.valid === false) throw new Error(plainly(answer.reasons) || 'The game refused this spot.')
  return answer
}
// Animals usually walk on.
async function patiently(step: Step) {
  for (let tries = 0; ; tries++)
    try {
      return await ask(step.tool, step.input)
    } catch (e) {
      if (tries >= 4 || !/creature/i.test((e as Error).message)) throw e
      await wait(1000)
    }
}

// What a build left in the world, newest last, so it can be taken away again.
type Made = Spot & { type: string; floor?: boolean }
export type Progress = { done: number; of: number; label: string }
export type Outcome = { made: Made[]; byHand: string[]; missed: number; stopped?: string; own: boolean }
export type Found = {
  work: Work
  slope: number
  own: boolean
  shards?: Shards
  note?: string
  plants?: Plants
}
// Only our own mod can set clock speeds.
export type Shards = { have: number; unlocked: boolean }
// Older versions of our mod can't do this, which is no reason to stop.
const plantsIn = async (work: Work, own: boolean) => {
  const areas = own ? areasOf(work) : []
  if (!areas.length) return
  try {
    const p = (await ask('clear_plants', { areas, dry_run: true })) as unknown as Plants
    return p.trees + p.others ? p : undefined
  } catch {
    return
  }
}
export const ownMod = () => call<boolean>('own_mod')

// Looks at the ground in front of the player without changing anything.
export async function survey(b: Board): Promise<Found & { site: Site }> {
  const me = await ask('get_player_state')
  const player = me.positionMeters as Spot
  const flat = siteAhead(b, player, me.yawDegrees as number)
  const heights: number[] = []
  for (const s of soundings(b, flat)) {
    const z = (await ask('get_ground_z', s)).groundZ_m
    if (typeof z === 'number') heights.push(z)
  }
  if (!heights.length) throw new Error('There is no ground in front of you.')
  const low = Math.min(...heights),
    top = Math.max(...heights)
  const reach = sizeOf(b)
  const near = await ask('find_buildables', {
    near_x: flat.x,
    near_y: flat.y,
    near_z: top,
    radius_m: reach,
    limit: 500,
  })
  const slabs = await ask('lightweight_list', { x: flat.x, y: flat.y, z: top, radius_m: reach })
  const things = [...(near.items as Spot[]), ...(slabs.items as Spot[])]
  if (things.some((t) => inside(b, flat, t, 3)))
    throw new Error('Something is already built there. Turn to an open spot and try again.')
  const site = { ...flat, z: Math.ceil(top * 10) / 10 }
  const own = await ownMod()
  const work = workFor(b, site)
  // The game itself checks every tile on the ground, and whether you can pay for it.
  for (const s of work.steps)
    if (s.type?.includes('Foundation') && s.at!.z < site.z + 1)
      await ask(s.tool, { ...s.input, dry_run: true })
  const shards =
    own && work.speeds.length ? ((await ask('get_power_shards')) as unknown as Shards) : undefined
  return { site, work, slope: top - low, own, shards, plants: await plantsIn(work, own) }
}

// The same for something drawn on the map.
export async function surveyDrawing(d: Drawing, tell: (p: Progress) => void): Promise<Found> {
  const curve = d.kind === 'curve',
    own = await ownMod()
  if (curve && !own) throw new Error('Curved roads need the Beltline Link mod in the game.')
  const whole = curve ? trackOf(d) : rowsOf(d).flatMap((r) => r.at)
  const heights = new Map<string, number>()
  const far = 'The game has not loaded the land there. Walk closer and try again.'
  const center = {
    x: whole.reduce((n, c) => n + c.x, 0) / whole.length,
    y: whole.reduce((n, c) => n + c.y, 0) / whole.length,
  }
  const reach =
    Math.max(...whole.map((c) => Math.hypot(c.x - center.x, c.y - center.y))) +
    12 +
    (curve ? d.width * 4 : 0)
  const me = (await ask('get_player_state')).positionMeters as Spot
  if (Math.hypot(me.x - center.x, me.y - center.y) > reach + 300) throw new Error(far)
  const measure = async (s: { x: number; y: number }) => {
    const z = (await ask('get_ground_z', s)).groundZ_m
    if (typeof z !== 'number') throw new Error(far)
    return z
  }
  // The ends may be on a platform, so look there first.
  const ends = [await measure(whole[0]), await measure(whole.at(-1)!)]
  const floors = (
    await ask('lightweight_list', {
      ...center,
      z: (ends[0] + ends[1]) / 2,
      radius_m: Math.hypot(reach, Math.abs(ends[0] - ends[1]) / 2 + 20),
    })
  ).items as Floor[]
  const roads = curve
    ? ((await ask('list_roads', { ...center, radius_m: reach + 30 })).items as Road[])
    : []
  const course = curve ? courseOf(d, floors, roads) : undefined
  const plan = course ? { rows: [], ...course } : between(d, floors)
  const probes = course ? probesOf(d, course, floors) : []
  const spots = course ? new Map(probes.flat().map((p) => [spotKey(p), p])) : spotsOf(plan.rows, floors)
  if (!(course?.track ?? plan.rows).length)
    throw new Error('There is a platform everywhere you drew already.')
  for (const [key, s] of spots) {
    tell({ done: heights.size, of: spots.size, label: 'Measuring the ground' })
    heights.set(key, await measure(s))
  }
  const all = [...heights.values()],
    low = Math.min(...all),
    top = Math.max(...all)
  const mid = (low + top) / 2
  const radius_m = Math.hypot(reach, (top - low) / 2 + 20)
  const near = await ask('find_buildables', {
    near_x: center.x,
    near_y: center.y,
    near_z: mid,
    radius_m,
    limit: 5000,
  })
  const slabs = await ask('lightweight_list', { ...center, z: mid, radius_m })
  const others = slabs.items as Floor[]
  // Other roads are checked along their whole length instead of at one place.
  const things = (near.items as (Spot & { class: string })[]).filter(
    (t) => !curve || !t.class.startsWith('Build_Road_'),
  )
  if (course ? curveBlocked(d, course, others, things, roads) : blocked(plan.rows, others, things))
    throw new Error('Something is already built there. Draw around it.')
  const ground = (p: { x: number; y: number }) => heights.get(spotKey(p))
  let work: Work, tops: [number, number]
  if (course) {
    const line = heightsOf(
      d,
      course,
      probes.map((list) => Math.max(...list.map((p) => ground(p)!))),
    )
    work = workForCurve(d, course, line)
    tops = [line[0], line.at(-1)!]
  } else {
    const tiles = tilesOf(d, ground, plan),
      last = tiles.at(-1)!
    work = workForDrawing(tiles)
    tops = [tiles[0].top, last.top + last.rise]
  }
  for (const [i, s] of work.steps.entries()) {
    tell({
      done: i,
      of: work.steps.length,
      label: curve ? 'Checking the road' : 'Checking each foundation',
    })
    await ask(s.tool, { ...s.input, dry_run: true })
  }
  return {
    work,
    slope: d.kind === 'platform' || d.level ? top - low : 0,
    own,
    note: joins(d, plan, tops),
    plants: await plantsIn(work, own),
  }
}

// Says how a drawing meets the platforms next to it.
function joins(d: Drawing, { start, end }: Ends, [first, last]: [number, number]) {
  const met = [
    [start, first],
    [end, last],
  ].filter(([at]) => at !== undefined) as [number, number][]
  if (!met.length) return
  const off = Math.max(...met.map(([at, top]) => Math.abs(at - top)))
  if (off > 0.05) return `It can't meet what it joins exactly. There is a step of ${off.toFixed(1)} m.`
  return d.kind !== 'platform' && met.length > 1
    ? 'It lines up with what is at both ends.'
    : 'It lines up with what is next to it.'
}

function check(step: Step, answer: Answer) {
  const at = answer.at as Spot | undefined
  if (step.at && at) {
    const off = Math.hypot(at.x - step.at.x, at.y - step.at.y, at.z - step.at.z)
    if (off > 0.3) throw new Error(`It landed ${off.toFixed(1)} m from its place.`)
  }
  // Foundations do not report how they are turned, and it makes no difference.
  if (step.yaw !== undefined && !step.type?.includes('Foundation')) {
    const turn = Math.abs(((Number(answer.yaw) - step.yaw + 540) % 360) - 180)
    if (turn > 2) throw new Error('It was turned the wrong way.')
  }
  if (step.product && answer.product !== step.product) throw new Error('Another recipe was chosen.')
}
// Foundations are not separate objects. Only our own mod can remove one.
const remains = (step: Step, answer: Answer, own: boolean): Made | undefined =>
  ['build', 'build_belt', 'build_road'].includes(step.tool)
    ? answer.built === 'lightweight-instance'
      ? own
        ? { ...(answer.at as Spot), type: step.type!, floor: true }
        : undefined
      : { ...(answer.at as Spot), type: String(answer.built) }
    : undefined

export async function buildInGame(
  work: Work,
  tell: (p: Progress) => void,
  signal: AbortSignal,
  setSpeeds = false,
  clear = false,
) {
  const own = await ownMod()
  if (clear) {
    tell({ done: 0, of: work.steps.length, label: 'Clearing the plants' })
    await ask('clear_plants', { areas: areasOf(work) })
  }
  const made: Made[] = [],
    missed: string[] = []
  let stopped: string | undefined
  for (const [i, step] of work.steps.entries()) {
    if (signal.aborted) {
      stopped = 'Stopped.'
      break
    }
    tell({ done: i, of: work.steps.length, label: step.label })
    try {
      const answer = await patiently(step)
      const left = remains(step, answer, own)
      if (left) made.push(left)
      check(step, answer)
    } catch (e) {
      if (step.vital) {
        stopped = `${step.label}: ${(e as Error).message}`
        break
      }
      missed.push(step.label)
    }
  }
  const slow: string[] = []
  for (const s of work.speeds) {
    let why = ''
    if (setSpeeds && !stopped)
      try {
        tell({ done: work.steps.length, of: work.steps.length, label: s.label })
        await ask(s.tool, s.input)
        continue
      } catch (e) {
        why = ` (${(e as Error).message})`
      }
    slow.push(byHandSpeed(s) + why)
  }
  return {
    made,
    byHand: [...missed, ...work.byHand, ...slow],
    missed: missed.length,
    stopped,
    own,
  } satisfies Outcome
}
const NEAR = 0.5
// The game takes a moment to remove something, so its first answer says too little.
async function isGone({ x, y, z, type, floor }: Made) {
  for (let tries = 0; tries < 8; tries++) {
    const around = { near_x: x, near_y: y, near_z: z, radius_m: NEAR, name: type }
    const left = floor
      ? await ask('lightweight_list', { x, y, z, radius_m: NEAR })
      : await ask('find_buildables', around)
    if (!(left.items as unknown[]).length) return true
    await wait(300)
  }
  return false
}
// Without our own mod the floor stays. Returns what could not be removed.
export async function takeAway(made: Made[], tell: (p: Progress) => void) {
  for (const [i, { x, y, z, type, floor }] of [...made].reverse().entries()) {
    tell({ done: i, of: made.length, label: 'Removing' })
    try {
      await ask(floor ? 'lightweight_remove' : 'dismantle', { x, y, z, radius_m: NEAR, name: type })
    } catch {
      // Something may have gone along with its neighbor. What counts is what is left.
    }
  }
  const left: Made[] = []
  for (const m of made) if (!(await isGone(m))) left.push(m)
  return left
}

export type Person = { id: number; name: string; host: boolean }
export type Gift = { id: string; name: string; stack: number }
// Who is in the world you host, and what they can be given.
export async function people() {
  const a = (await ask('list_players')) as unknown as { players: Person[]; items: Gift[] }
  const named = (x: Gift, y: Gift) => x.name.localeCompare(y.name)
  return { players: a.players, items: a.items.filter((i) => i.name).sort(named) }
}
export async function give(player: number, item: string, count: number) {
  return (await ask('give_player', { player, item, count })).given as number
}

// Far away the game still has to load the land, so wait above it until there is ground to
// stand on. Returns where the player was. Going back needs no ground, they stood there.
export async function goTo(to: { x: number; y: number; z?: number }, back = false) {
  if (!(await ownMod())) throw new Error('This needs the Beltline Link mod in the game.')
  const from = (await ask('get_player_state')).positionMeters as Spot
  const { x, y, z } = to
  const move = (height: number) => ask('go_to', { x, y, z: height })
  if (back && z !== undefined) {
    await move(z)
    return from
  }
  const above = (z ?? 300) + 30
  let last: number | undefined
  try {
    for (let tries = 0; tries < 60; tries++) {
      await move(above)
      await wait(300)
      const { groundZ_m: ground } = await call<Answer>('ask_game', {
        tool: 'get_ground_z',
        input: { x, y },
      })
      // The map shows the top of the land. Far below it is only what has loaded so far.
      const found = typeof ground === 'number' && (z === undefined || ground > z - 15)
      if (found && last !== undefined && Math.abs(ground - last) < 0.1) {
        await move(ground + 1.5)
        return from
      }
      last = found ? ground : undefined
    }
    throw new Error('The land there did not load. You are back where you were.')
  } catch (e) {
    await ask('go_to', from).catch(() => {})
    throw e
  }
}
