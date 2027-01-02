import type { World } from './data'

type Any = Record<string, unknown>
const thing = (v: unknown): v is Any => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown): v is string => typeof v === 'string'
const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const numbers = (v: unknown, least: number) =>
  Array.isArray(v) && v.length >= least && v.every((n) => n === null || number(n))
const spot = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(number)
const list = (v: unknown, each: (v: unknown) => boolean) => Array.isArray(v) && v.every(each)
const maybe = (v: unknown, test: (v: unknown) => boolean) => v === undefined || test(v)
const amounts = (v: unknown) => thing(v) && Object.values(v).every(number)
const texts = (v: unknown) => list(v, text)
const pair = (v: unknown) => texts(v) && (v as string[]).length === 2

const KINDS = ['machine', 'logistics', 'storage', 'station', 'power', 'vehicle']
const MARKS = ['hub', 'elevator', 'mam', 'sink', 'train', 'player']
const place = (p: unknown) =>
  thing(p) &&
  text(p.id) &&
  text(p.type) &&
  KINDS.includes(p.kind as string) &&
  spot(p.at) &&
  spot(p.size) &&
  [p.yaw, p.clock, p.boost].every(number) &&
  maybe(p.actor, spot) &&
  [p.label, p.recipe].every((v) => maybe(v, text)) &&
  [p.input, p.output].every((v) => maybe(v, amounts)) &&
  [p.efficiency, p.powerCables, p.slots, p.spare].every((v) => maybe(v, number))
const path = (p: unknown) =>
  thing(p) &&
  text(p.id) &&
  text(p.type) &&
  ['belt', 'pipe', 'rail'].includes(p.kind as string) &&
  list(p.points, spot) &&
  maybe(p.capacity, number) &&
  maybe(p.items, amounts) &&
  maybe(p.lift, (l) => thing(l) && number(l.input) && number(l.output))
const end = (e: unknown) => thing(e) && text(e.id) && text(e.socket) && text(e.type) && spot(e.at)
const stop = (s: unknown) =>
  thing(s) &&
  text(s.station) &&
  [s.id, s.rule].every((v) => maybe(v, text)) &&
  [s.load, s.unload].every((v) => maybe(v, texts))

/** A world from another computer. Only one that is whole gets on screen. */
export function readShared(v: unknown, from: string): World {
  const w = v as Any
  const good =
    thing(v) &&
    text(w.name) &&
    w.source === 'save' &&
    maybe(w.session, text) &&
    [w.version, w.build, w.hours].every((n) => maybe(n, number)) &&
    list(w.places, place) &&
    list(w.paths, path) &&
    list(w.bases, (b) => numbers(b, 4)) &&
    list(w.links, pair) &&
    maybe(w.ramps, (r) => list(r, (b) => numbers(b, 4))) &&
    maybe(w.shell, (s) =>
      list(s, (p) => thing(p) && text(p.type) && list(p.parts, (n) => numbers(n, 7))),
    ) &&
    maybe(w.wires, (l) => list(l, (x) => thing(x) && text(x.id) && end(x.from) && end(x.to))) &&
    maybe(w.landmarks, (l) =>
      list(l, (m) => thing(m) && MARKS.includes(m.kind as string) && spot(m.at) && maybe(m.name, text)),
    ) &&
    maybe(w.nets, (l) =>
      list(
        l,
        (n) =>
          thing(n) &&
          maybe(n.item, text) &&
          texts(n.makers) &&
          texts(n.users) &&
          texts(n.pipes) &&
          maybe(n.joins, (j) => list(j, pair)),
      ),
    ) &&
    maybe(w.trains, (l) =>
      list(
        l,
        (t) =>
          thing(t) &&
          text(t.id) &&
          text(t.name) &&
          texts(t.vehicles) &&
          number(t.cars) &&
          number(t.engines) &&
          list(t.stops, stop),
      ),
    )
  if (!good)
    throw new Error('The map from your friend could not be read. Update Beltline on both computers.')
  const world = v as World
  world.shared = from
  return world
}
