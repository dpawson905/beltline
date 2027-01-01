import {
  boxOf,
  findPort,
  isEdge,
  LIFT,
  MERGER,
  portsOf,
  same,
  sizeOf,
  span,
  SPLITTER,
  steps,
  type Belt,
  type Board,
  type PathPoint,
  type Port,
} from './workshop.ts'

// Belts run on a 1 m grid. A bend needs 2 m of belt on each side of its
// corner, so two corners stay 4 m apart. A crossing climbs 4 m on a lift.
const BEND = 2,
  APART = 4,
  MAX_JUMP = 28
const TURN_COST = 5,
  LIFT_COST = 16,
  KEEP_CLEAR = 9
type Cells = { n: number; half: number; low: Uint8Array; high: Uint8Array; soft: Uint8Array }

function block(c: Cells, layer: Uint8Array, x0: number, z0: number, x1: number, z1: number) {
  const { n, half } = c
  for (let x = Math.max(0, Math.ceil(x0 + half)); x <= Math.min(n - 1, Math.floor(x1 + half)); x++)
    for (let z = Math.max(0, Math.ceil(z0 + half)); z <= Math.min(n - 1, Math.floor(z1 + half)); z++)
      layer[x * n + z] = 1
}
function addPath(c: Cells, path: PathPoint[]) {
  for (const [i, b] of path.entries()) {
    if (!i) continue
    const a = path[i - 1]
    if (a[2] !== b[2]) {
      for (const layer of [c.low, c.high]) block(c, layer, a[0] - 1, a[1] - 1, a[0] + 1, a[1] + 1)
      continue
    }
    // Ends sit in a socket, so they need no room beyond it.
    const [u, v] = [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])]
    const s = i === 1 ? 0 : 1,
      e = i === path.length - 1 ? 0 : 1
    block(
      c,
      a[2] ? c.high : c.low,
      Math.min(a[0] - (u ? u * s : 1), b[0] + (u ? u * e : -1)),
      Math.min(a[1] - (v ? v * s : 1), b[1] + (v ? v * e : -1)),
      Math.max(a[0] - (u ? u * s : -1), b[0] + (u ? u * e : 1)),
      Math.max(a[1] - (v ? v * s : -1), b[1] + (v ? v * e : 1)),
    )
  }
}
function survey(b: Board, floor: number, skip: Belt | undefined, own: string[] = []): Cells {
  const half = sizeOf(b) / 2,
    n = half * 2 + 1
  const c: Cells = {
    n,
    half,
    low: new Uint8Array(n * n),
    high: new Uint8Array(n * n),
    soft: new Uint8Array(n * n),
  }
  for (const p of b.parts) {
    const [low, high] = span(p)
    if (floor < low || floor > high || own.includes(p.id)) continue
    const [x0, z0, x1, z1] = boxOf(p)
    const flat = p.type === SPLITTER || p.type === MERGER || isEdge(p.type)
    const m = p.type === LIFT || isEdge(p.type) ? 0.5 : 0.7
    block(c, c.low, x0 - m, z0 - m, x1 + m, z1 + m)
    if (!flat) block(c, c.high, x0 - m, z0 - m, x1 + m, z1 + m)
    for (const port of portsOf(p)) {
      if (port.floor !== floor || b.belts.some((l) => same(l.from, port.ref) || same(l.to, port.ref)))
        continue
      const [x, z] = stub(b, port)
      block(c, c.soft, x - 1, z - 1, x + 1, z + 1)
    }
  }
  for (const l of b.belts)
    if (l !== skip && l.id !== skip?.id && l.path && findPort(b, l.from)?.floor === floor)
      addPath(c, l.path)
  return c
}
// The game needs half a meter for a straight piece between a socket and a bend.
const roomy = (n: number) => n === BEND || n >= BEND + 0.5
// The first point outside the building where a belt may turn.
function stub(b: Board, port: Port): [number, number] {
  const p = b.parts.find((v) => v.id === port.ref.part)!
  const [dx, dz] = steps[port.out ? port.turn : (port.turn + 2) % 4]
  if (isEdge(p.type)) return [port.x + dx * 2, port.z + dz * 2]
  const [x0, z0, x1, z1] = boxOf(p)
  const edge = dx > 0 ? x1 - port.x : dx < 0 ? port.x - x0 : dz > 0 ? z1 - port.z : port.z - z0
  let far = Math.max(BEND, edge + 1)
  const start = dx ? port.x : port.z,
    way = dx + dz
  far = Math.abs((way > 0 ? Math.ceil(start + far) : Math.floor(start - far)) - start)
  if (!roomy(far)) far++
  return [port.x + dx * far, port.z + dz * far]
}

export function tidy(points: PathPoint[]): PathPoint[] {
  const out: PathPoint[] = []
  for (const p of points) {
    const a = out.at(-1),
      z = out.at(-2)
    if (a && a[0] === p[0] && a[1] === p[1] && a[2] === p[2]) continue
    if (a && z && a[2] === p[2] && z[2] === p[2]) {
      const straight = (z[0] === a[0] && a[0] === p[0]) || (z[1] === a[1] && a[1] === p[1])
      if (straight) out.pop()
    }
    out.push(p)
  }
  return out
}

// A path from an output to an input on the same floor, or nothing if none fits.
export function routeBelt(b: Board, belt: Belt): PathPoint[] | undefined {
  const from = findPort(b, belt.from),
    to = findPort(b, belt.to)
  if (!from || !to || from.floor !== to.floor || from.ref.part === to.ref.part) return
  const [fx, fz] = steps[from.turn],
    [tx, tz] = steps[to.turn]
  const near = survey(b, from.floor, belt, [from.ref.part, to.ref.part])
  const clear = (x0: number, z0: number, x1: number, z1: number) => {
    const dx = Math.sign(x1 - x0),
      dz = Math.sign(z1 - z0)
    for (let i = 0; i <= Math.abs(x1 - x0) + Math.abs(z1 - z0); i++) {
      const x = Math.round(x0 + dx * i) + near.half,
        z = Math.round(z0 + dz * i) + near.half
      if (near.low[x * near.n + z]) return false
    }
    return true
  }
  const along = (to.x - from.x) * fx + (to.z - from.z) * fz
  const aside = Math.abs((to.x - from.x) * fz) + Math.abs((to.z - from.z) * fx)
  if (from.turn === to.turn && aside < 0.01 && along >= 1 && clear(from.x, from.z, to.x, to.z))
    return [
      [from.x, from.z, 0],
      [to.x, to.z, 0],
    ]
  const c = survey(b, from.floor, belt)
  const { n, half } = c
  // One corner, when both ends are close.
  if ((from.turn + to.turn) % 2 === 1) {
    const cx = fx ? to.x : from.x,
      cz = fx ? from.z : to.z
    const first = (cx - from.x) * fx + (cz - from.z) * fz,
      second = (to.x - cx) * tx + (to.z - cz) * tz
    const [sx, sz] = stub(b, from),
      [ex, ez] = stub(b, to)
    const outside =
      first >= Math.abs(sx - from.x + sz - from.z) && second >= Math.abs(ex - to.x + ez - to.z)
    if (
      outside &&
      roomy(first) &&
      roomy(second) &&
      clear(from.x, from.z, cx, cz) &&
      clear(cx, cz, to.x, to.z)
    )
      return [
        [from.x, from.z, 0],
        [cx, cz, 0],
        [to.x, to.z, 0],
      ]
  }
  const [sx, sz] = stub(b, from),
    [ex, ez] = stub(b, to)
  const inside = (x: number, z: number) => Math.abs(x) <= half - 1 && Math.abs(z) <= half - 1
  if (!inside(sx, sz) || !inside(ex, ez)) return
  const cell = (x: number, z: number) => (x + half) * n + z + half
  const goal = cell(ex, ez)
  if (c.low[cell(sx, sz)] || c.low[goal]) return
  const cost = new Float64Array(n * n * 4).fill(Infinity)
  const back = new Int32Array(n * n * 4).fill(-1)
  const jumped = new Uint8Array(n * n * 4)
  const heap: [number, number][] = []
  const push = (f: number, s: number) => {
    let i = heap.length
    heap.push([f, s])
    while (i) {
      const up = (i - 1) >> 1
      if (heap[up][0] <= heap[i][0]) break
      ;[heap[up], heap[i]] = [heap[i], heap[up]]
      i = up
    }
  }
  const pop = () => {
    const top = heap[0],
      last = heap.pop()!
    if (heap.length) {
      heap[0] = last
      for (let i = 0; ;) {
        let k = 2 * i + 1
        if (k >= heap.length) break
        if (k + 1 < heap.length && heap[k + 1][0] < heap[k][0]) k++
        if (heap[i][0] <= heap[k][0]) break
        ;[heap[k], heap[i]] = [heap[i], heap[k]]
        i = k
      }
    }
    return top
  }
  const visit = (x: number, z: number, d: number, g: number, prev: number, jump: number) => {
    const s = cell(x, z) * 4 + d
    if (g >= cost[s]) return
    cost[s] = g
    back[s] = prev
    jumped[s] = jump
    push(g + Math.abs(x - ex) + Math.abs(z - ez), s)
  }
  // Cost of the cells after (x, z), or -1 when something is in the way.
  const run = (x: number, z: number, dx: number, dz: number, count: number) => {
    let sum = 0
    for (let i = 1; i <= count; i++) {
      if (!inside(x + dx * i, z + dz * i)) return -1
      const at = cell(x + dx * i, z + dz * i)
      if (c.low[at]) return -1
      sum +=
        1 + (c.soft[at] && Math.abs(x + dx * i - ex) + Math.abs(z + dz * i - ez) > 2 ? KEEP_CLEAR : 0)
    }
    return sum
  }
  visit(sx, sz, from.turn, 0, -1, 0)
  let last = -1
  while (heap.length) {
    const [f, s] = pop()
    const d = s % 4,
      at = (s - d) / 4
    const x = Math.floor(at / n) - half,
      z = (at % n) - half,
      g = cost[s]
    if (f > g + Math.abs(x - ex) + Math.abs(z - ez) + 1e-9) continue
    if (at === goal && d === to.turn) {
      last = s
      break
    }
    // A corner right at the end uses the straight piece into the port.
    if (at === goal && (d + to.turn) % 2 === 1) visit(x, z, to.turn, g + TURN_COST, s, 0)
    const [dx, dz] = steps[d]
    const ahead = run(x, z, dx, dz, 1)
    if (ahead > 0) visit(x + dx, z + dz, d, g + ahead, s, 0)
    for (const t of [(d + 1) % 4, (d + 3) % 4]) {
      const [ux, uz] = steps[t]
      const side = run(x, z, ux, uz, APART)
      if (side > 0) visit(x + ux * APART, z + uz * APART, t, g + side + TURN_COST, s, 0)
    }
    if (c.high[at] || c.low[at]) continue
    for (let l = 1; l <= MAX_JUMP; l++) {
      const jx = x + dx * l,
        jz = z + dz * l
      if (!inside(jx, jz) || c.high[cell(jx, jz)]) break
      if (l < 4 || c.low[cell(jx, jz)]) continue
      const g2 = g + l + LIFT_COST
      if (cell(jx, jz) === goal && d === to.turn) visit(jx, jz, d, g2, s, l)
      const rest = run(jx, jz, dx, dz, BEND)
      if (rest > 0) visit(jx + dx * BEND, jz + dz * BEND, d, g2 + rest, s, l)
    }
  }
  if (last < 0) return
  const route: PathPoint[] = [[to.x, to.z, 0]]
  for (let s = last; s >= 0; s = back[s]) {
    const d = s % 4,
      at = (s - d) / 4
    const x = Math.floor(at / n) - half,
      z = (at % n) - half
    route.push([x, z, 0])
    if (jumped[s]) {
      const p = (back[s] - (back[s] % 4)) / 4
      const px = Math.floor(p / n) - half,
        pz = (p % n) - half
      const [dx, dz] = steps[d],
        l = jumped[s]
      route.push([px + dx * l, pz + dz * l, 0], [px + dx * l, pz + dz * l, 1], [px, pz, 1], [px, pz, 0])
    }
  }
  route.push([from.x, from.z, 0])
  return tidy(route.reverse())
}

// Is a stored path still free of every part and belt around it?
function stillFits(b: Board, belt: Belt) {
  const from = findPort(b, belt.from),
    to = findPort(b, belt.to),
    path = belt.path
  if (!path || !from || !to) return false
  const end = path.at(-1)!
  if (path[0][0] !== from.x || path[0][1] !== from.z || end[0] !== to.x || end[1] !== to.z) return false
  const c = survey(b, from.floor, belt, [from.ref.part, to.ref.part])
  for (const [i, q] of path.entries()) {
    if (!i) continue
    const p = path[i - 1]
    const dx = Math.sign(q[0] - p[0]),
      dz = Math.sign(q[1] - p[1])
    for (let k = 0; k <= Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]); k++) {
      const x = Math.round(p[0] + dx * k) + c.half,
        z = Math.round(p[1] + dz * k) + c.half
      if ((p[2] && q[2] ? c.high : c.low)[x * c.n + z]) return false
    }
  }
  return true
}
// Reroute only what no longer fits. Everything else stays where it was drawn.
export function reroute(b: Board, moved: string[] = []): Board {
  const next: Board = { ...b, belts: b.belts.map((l) => ({ ...l })) }
  const todo = next.belts.filter(
    (l) => moved.includes(l.from.part) || moved.includes(l.to.part) || !stillFits(b, l),
  )
  for (const l of todo) l.path = undefined
  const reach = (l: Belt) => {
    const a = findPort(b, l.from),
      z = findPort(b, l.to)
    return a && z ? Math.abs(a.x - z.x) + Math.abs(a.z - z.z) : 0
  }
  for (const l of todo.sort((a, z) => reach(a) - reach(z))) l.path = routeBelt(next, l)
  // A short belt placed first can wall in a longer one. Try the other order.
  if (todo.length > 1 && todo.some((l) => !l.path)) {
    const other: Board = { ...next, belts: next.belts.map((l) => ({ ...l })) }
    const ids = [...todo].sort((a, z) => Number(!!a.path) - Number(!!z.path)).map((l) => l.id)
    const again = ids.map((id) => other.belts.find((l) => l.id === id)!)
    for (const l of again) l.path = undefined
    for (const l of again) l.path = routeBelt(other, l)
    if (again.filter((l) => !l.path).length < todo.filter((l) => !l.path).length) return other
  }
  return next
}
