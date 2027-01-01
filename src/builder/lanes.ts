import type { Gate, Placed } from './join.ts'
import { steps, type PathPoint } from './workshop.ts'

// Belts between blueprints. They run on a 1 m grid around the blocks, leave
// and arrive straight, and lift over belts that were laid before them.
export type Lane = { path: PathPoint[]; tangled?: boolean }
type Job = { id: string; from: Gate; to: Gate }
const STRAIGHT = 2,
  ROOM = 40,
  TURN = 5,
  CROSS = 8,
  CLEAR = 8,
  SOFT = 4,
  MOST = 900_000
const EAST_WEST = 1,
  NORTH_SOUTH = 2,
  NO_TURN = 4,
  KEEP_OUT = 1,
  NEAR_WALL = 2

export function layLinks(placed: Placed[], jobs: Job[]): Record<string, Lane> {
  const lanes: Record<string, Lane> = {}
  const done: { job: Job; path: PathPoint[] }[] = []
  // Short hops first. They have the least freedom.
  const order = [...jobs].sort(
    (a, b) =>
      Math.hypot(a.from.x - a.to.x, a.from.z - a.to.z) -
      Math.hypot(b.from.x - b.to.x, b.from.z - b.to.z),
  )
  for (const job of order) {
    const near = done.filter(
      (d) =>
        d.job.from.floor === job.from.floor &&
        // Belts that share an output or an input start or end together.
        d.job.from !== job.from &&
        d.job.to !== job.to,
    )
    const keep = jobs
      .flatMap((j) => [j.from, j.to])
      .filter((g) => ![job.from, job.to].includes(g) && g.floor === job.from.floor)
    const clear = lay(
      placed,
      job,
      near.map((d) => d.path),
      keep,
    )
    const lane = clear ?? lay(placed, job, [], keep)
    if (!lane) continue
    lanes[job.id] = clear ? lane : { ...lane, tangled: true }
    done.push({ job, path: lane.path })
  }
  return lanes
}
function lay(
  placed: Placed[],
  { from, to }: Job,
  others: PathPoint[][],
  keep: Gate[],
): Lane | undefined {
  if (from.x === to.x && from.z === to.z && from.turn === to.turn)
    return {
      path: [
        [from.x, from.z, 0],
        [to.x, to.z, 0],
      ],
    }
  const ox = Math.min(from.x, to.x) - ROOM,
    oz = Math.min(from.z, to.z) - ROOM
  const w = Math.max(from.x, to.x) + ROOM - ox + 1,
    h = Math.max(from.z, to.z) + ROOM - oz + 1
  if (w * h > MOST) return
  const solid = new Uint8Array(w * h),
    marks = new Uint8Array(w * h),
    soft = new Uint8Array(w * h)
  const fill = (layer: Uint8Array, bits: number, x0: number, z0: number, x1: number, z1: number) => {
    for (let z = Math.max(0, z0 - oz); z <= Math.min(h - 1, z1 - oz); z++)
      for (let x = Math.max(0, x0 - ox); x <= Math.min(w - 1, x1 - ox); x++) layer[z * w + x] |= bits
  }
  for (const k of placed) {
    if (k.board.floors < from.floor) continue
    const r = k.size / 2
    // Hugging a wall is allowed, but leave a walkway when there is room.
    fill(soft, NEAR_WALL, k.cx - r - 4, k.cz - r - 4, k.cx + r + 4, k.cz + r + 4)
    fill(solid, 1, k.cx - r, k.cz - r, k.cx + r, k.cz + r)
  }
  // Leave room in front of every other opening, so its own belt can get out.
  for (const g of keep) {
    const [dx, dz] = steps[g.turn]
    for (const way of [1, -1]) {
      const [x, z] = [g.x + dx * way * CLEAR, g.z + dz * way * CLEAR]
      const side = (v: number) => (v ? 0 : 2)
      fill(
        soft,
        KEEP_OUT,
        Math.min(g.x, x) - side(dx),
        Math.min(g.z, z) - side(dz),
        Math.max(g.x, x) + side(dx),
        Math.max(g.z, z) + side(dz),
      )
    }
  }
  for (const path of others)
    path.forEach(([x, z], i) => {
      const a = path[i - 1],
        next = path[i + 1]
      if (a) {
        const flat = a[1] === z
        const [x0, x1] = [Math.min(a[0], x), Math.max(a[0], x)],
          [z0, z1] = [Math.min(a[1], z), Math.max(a[1], z)]
        fill(marks, NO_TURN, x0 - 2, z0 - 2, x1 + 2, z1 + 2)
        fill(marks, flat ? EAST_WEST : NORTH_SOUTH, x0 - +!flat, z0 - +flat, x1 + +!flat, z1 + +flat)
      }
      // Nothing crosses a bend or a lift.
      const bend = a && next && ((a[0] === x) !== (next[0] === x) || a[2] !== path[i][2])
      if (bend) fill(marks, EAST_WEST | NORTH_SOUTH, x - 1, z - 1, x + 1, z + 1)
    })
  const [ax, az] = steps[from.turn],
    [bx, bz] = steps[to.turn]
  const cell = (x: number, z: number) => (z - oz) * w + (x - ox)
  const start = cell(from.x + ax * STRAIGHT, from.z + az * STRAIGHT),
    goal = cell(to.x - bx * STRAIGHT, to.z - bz * STRAIGHT)
  if (solid[start] || solid[goal]) return
  const cost = new Int32Array(w * h * 4).fill(-1),
    came = new Int8Array(w * h * 4).fill(-1)
  const ring: number[][] = Array.from({ length: 32 }, () => [])
  let waiting = 1
  const first = start * 4 + from.turn,
    last = goal * 4 + to.turn
  cost[first] = 0
  ring[0].push(first)
  search: for (let now = 0; waiting; now++) {
    const bucket = ring[now % 32]
    while (bucket.length) {
      const state = bucket.pop()!
      waiting--
      if (cost[state] !== now) continue
      if (state === last) break search
      const at = state >> 2,
        dir = state & 3
      const x = at % w,
        z = (at - x) / w
      const reach = (next: number, d: number, price: number, back: number) => {
        const s = next * 4 + d,
          total = now + price
        if (cost[s] >= 0 && cost[s] <= total) return
        cost[s] = total
        came[s] = back
        ring[total % 32].push(s)
        waiting++
      }
      if (!marks[at]) for (const d of [(dir + 1) % 4, (dir + 3) % 4]) reach(at, d, TURN, dir)
      const [dx, dz] = steps[dir]
      const nx = x + dx,
        nz = z + dz
      if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue
      const next = nz * w + nx
      if (solid[next] || marks[next] & (dx ? EAST_WEST : NORTH_SOUTH)) continue
      reach(
        next,
        dir,
        1 +
          (soft[next] & KEEP_OUT ? SOFT : 0) +
          (soft[next] & NEAR_WALL ? 1 : 0) +
          (marks[next] & 3 && !(marks[at] & 3) ? CROSS : 0),
        4,
      )
    }
  }
  if (cost[last] < 0) return
  // Walk back from the goal, keeping every cell to see where belts cross.
  const cells: { x: number; z: number; over: boolean }[] = []
  for (let s = last; ;) {
    const at = s >> 2,
      dir = s & 3,
      x = at % w,
      z = (at - x) / w
    if (came[s] === 4 || s === first) cells.push({ x: x + ox, z: z + oz, over: !!(marks[at] & 3) })
    if (s === first) break
    s = came[s] === 4 ? (at - steps[dir][0] - steps[dir][1] * w) * 4 + dir : at * 4 + came[s]
  }
  cells.reverse()
  // The lift stands one step clear of the belt it crosses.
  const high = cells.map((_, i) => cells.slice(Math.max(0, i - 1), i + 2).some((c) => c.over))
  const path: PathPoint[] = [[from.x, from.z, 0]]
  cells.forEach((c, i) => {
    const up = high[i],
      before = i > 0 && high[i - 1],
      after = i < cells.length - 1 && high[i + 1]
    if (up && !before) path.push([c.x, c.z, 0], [c.x, c.z, 1])
    else if (up && !after) path.push([c.x, c.z, 1], [c.x, c.z, 0])
    else path.push([c.x, c.z, up ? 1 : 0])
  })
  path.push([to.x, to.z, 0])
  return {
    path: path.filter((p, i) => {
      const a = path[i - 1],
        b = path[i + 1]
      if (!a || !b) return true
      if (a[2] !== p[2] || b[2] !== p[2]) return true
      const straight = (a[0] === p[0] && b[0] === p[0]) || (a[1] === p[1] && b[1] === p[1])
      return !straight
    }),
  }
}
