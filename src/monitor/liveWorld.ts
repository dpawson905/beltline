import { classify, shape, type Place, type World, type XYZ } from '../world/data'
import type { Extras, LiveMachine, LivePlayer, Snapshot } from './frm'

// How much of the running game an opened save knows about.
export function matchShare(world: World, snapshot: Snapshot) {
  if (!snapshot.machines.length) return 0
  const types = new Map(world.places.map((p) => [p.id, p.type]))
  const known = snapshot.machines.filter((m) => types.get(m.id) === m.machine)
  return known.length / snapshot.machines.length
}
const fresh = (id: string, type: string, at: XYZ): Place => {
  const kind = classify(type) ?? 'machine'
  return { id, type, kind, at, size: shape(type, kind), yaw: 0, clock: 100, boost: 1 }
}
const apply = (p: Place, m: LiveMachine, steady?: number): Place => {
  const now = m.status === 'Running' ? (m.efficiency ?? 100) : 0
  return {
    ...p,
    recipe: m.recipeId.startsWith('Recipe_')
      ? m.recipeId
      : m.status === 'No recipe'
        ? undefined
        : p.recipe,
    clock: m.clock || p.clock,
    paused: m.status === 'Paused',
    running: m.status === 'Running',
    // A machine pauses between cycles, so its recent share of running time counts.
    efficiency: steady === undefined ? now : Math.min(steady, m.efficiency ?? 100),
    tripped: m.status === 'Fuse tripped',
    powerCables: m.status === 'No power' ? 0 : Math.max(1, p.powerCables ?? 1),
    input: m.inputs ?? p.input,
    output: m.outputs ?? p.output,
  }
}
export type LiveWorld = {
  world: World
  // The same world without buildings the save has no belts for.
  known?: World
  added: number
}
// Lays the live readings over the belts, pipes and wires of a save.
export function liveWorld(
  base: World | undefined,
  snapshot: Snapshot,
  extras: Extras | undefined,
  steady: Map<string, number>,
  players: LivePlayer[] = [],
): LiveWorld {
  const live = new Map([...snapshot.machines, ...(extras?.miners ?? [])].map((m) => [m.id, m]))
  const plants = new Map((extras?.plants ?? []).map((g) => [g.id, g])),
    crates = new Map((extras?.crates ?? []).map((c) => [c.id, c]))
  const landmarks: NonNullable<World['landmarks']> = [
    ...(base?.landmarks ?? []).filter((m) => m.kind !== 'player' && m.kind !== 'train'),
    ...players.flatMap((p) =>
      p.location && p.online ? [{ kind: 'player' as const, at: p.location, yaw: 0, name: p.name }] : [],
    ),
    ...snapshot.trains.flatMap((t) =>
      t.location ? [{ kind: 'train' as const, at: t.location, yaw: 0, name: t.name }] : [],
    ),
  ]
  const known: Place[] = []
  for (const p of base?.places ?? []) {
    const m = live.get(p.id),
      g = plants.get(p.id),
      c = crates.get(p.id)
    if (m && m.machine === p.type) {
      known.push(apply(p, m, steady.get(p.id)))
      live.delete(p.id)
    } else if (g) {
      known.push({ ...p, paused: g.paused, running: !g.dry, efficiency: g.dry ? 0 : 100 })
      plants.delete(p.id)
    } else if (c) {
      const spare = c.slots !== undefined && c.used !== undefined ? c.slots - c.used : undefined
      known.push({
        ...p,
        output: c.items,
        slots: c.slots ?? p.slots,
        spare: spare ?? p.spare,
        full: spare === undefined ? p.full : spare === 0,
      })
      crates.delete(p.id)
    } else if (p.kind === 'vehicle') continue
    // Gone since the save was made.
    else if (p.recipe) continue
    else known.push({ ...p, efficiency: undefined, running: undefined, paused: false })
  }
  const added = [
    ...[...live.values()].flatMap((m) =>
      m.location ? [apply(fresh(m.id, m.machine, m.location), m, steady.get(m.id))] : [],
    ),
    ...[...plants.values()].flatMap((g) =>
      g.location && classify(g.type)
        ? [{ ...fresh(g.id, g.type, g.location), paused: g.paused, efficiency: g.dry ? 0 : 100 }]
        : [],
    ),
    ...[...crates.values()].flatMap((c) =>
      c.location && classify(c.type) ? [{ ...fresh(c.id, c.type, c.location), output: c.items }] : [],
    ),
  ]
  const shell: World = base ?? {
    name: 'Live',
    source: 'save',
    places: [],
    paths: [],
    links: [],
    bases: [],
  }
  return {
    world: { ...shell, landmarks, places: [...known, ...added] },
    known: base && { ...base, landmarks, places: known },
    added: added.length,
  }
}
