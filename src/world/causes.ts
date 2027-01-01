import { belts, byRecipe, fmt, items, nameOf, type Amounts } from '../core/catalog.ts'
import { nameOfPlace, productOf, type Finding, type Place, type World } from './data.ts'
import { extractor, need, network, stateOf, works, yieldOf, type Reach, type State } from './network.ts'

// Follows a machine that is waiting back to whatever it is really waiting for.
// Short of a part: go up the belts to the machines that make it. Full: go down
// to the machines that should take it. Repeat until something explains itself.
export type CauseKind =
  | 'paused'
  | 'no-recipe'
  | 'fuse'
  | 'power'
  | 'wrong-part'
  | 'no-feed'
  | 'no-source'
  | 'empty-storage'
  | 'station-empty'
  | 'short-supply'
  | 'between'
  | 'slow-belt'
  | 'no-exit'
  | 'full-storage'
  | 'station-full'
  | 'surplus'
  | 'loop'
  | 'unclear'
export type Step = { id: string; title: string; text: string }
export type Cause = {
  key: string
  kind: CauseKind
  // The building to look at first.
  id: string
  item?: string
  title: string
  text: string
  fix: string
  // The save shows it directly, rather than suggesting it.
  sure: boolean
  // Nothing is short. Machines only wait because enough has been made.
  calm: boolean
  affected: string[]
  // From one affected building back to the cause, with the belts in between.
  routes: Record<string, { steps: Step[]; trail: string[] }>
}
type Root = Omit<Cause, 'affected' | 'routes' | 'calm'>
type Trace = { root: Root; steps: Step[]; trail: string[]; short: boolean }
const many = (n: number, one: string, more = one + 's') =>
  `${n === 1 ? 'One' : n} ${n === 1 ? one : more}`

// In a live reading the belts come from an older save, so what lies on them is not evidence.
export function findCauses(world: World, live = false): Cause[] {
  if (world.source === 'blueprint' || world.source === 'design') return []
  const { places, paths, up, gives, takes, partners } = network(world)
  const states = new Map(world.places.filter(works).map((p) => [p.id, stateOf(p)]))
  const stateAt = (p: Place) => states.get(p.id)!

  const label = (p: Place) => {
    const item = productOf(p)
    return item && !extractor(p) && p.kind === 'machine'
      ? `${nameOfPlace(p)} (${nameOf(item)})`
      : nameOfPlace(p)
  }
  const near = (p: Place, list: Reach[]) =>
    [...list].sort((a, b) => a.trail.length - b.trail.length || gap(p, a.place) - gap(p, b.place))
  const gap = (a: Place, b: Place) => Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1], a.at[2] - b.at[2])

  const memo = new Map<string, Trace>()
  const finish = (
    p: Place,
    root: Omit<Root, 'key' | 'id'> & { id?: string; key?: string },
    step: string,
    trail: string[] = [],
  ): Trace => {
    const id = root.id ?? p.id
    const here: Step[] = [{ id: p.id, title: label(p), text: step }]
    return {
      root: { ...root, id, key: root.key ?? root.kind + ':' + id },
      steps: id === p.id ? here : [...here, { id, title: label(places.get(id)!), text: root.text }],
      trail,
      short: false,
    }
  }
  function trace(p: Place, stack: Set<string>): Trace {
    const known = memo.get(p.id)
    if (known) return known
    const s = stateAt(p)
    const inner = new Set(stack).add(p.id)
    const result = solve(p, s, inner)
    // A result found while inside a loop depends on where the loop was entered.
    if (result.root.kind !== 'loop' || !stack.size) memo.set(p.id, result)
    return result
  }
  const then = (p: Place, step: string, next: Reach, stack: Set<string>, short: boolean): Trace => {
    const t = trace(next.place, stack)
    return {
      root: t.root,
      steps: [{ id: p.id, title: label(p), text: step }, ...t.steps],
      trail: [...next.trail, ...t.trail],
      short: short || t.short,
    }
  }
  function solve(p: Place, s: State, stack: Set<string>): Trace {
    const name = label(p)
    if (s.why === 'paused')
      return finish(
        p,
        {
          kind: 'paused',
          title: `${name} is switched off`,
          text: 'It is on standby, so it makes nothing.',
          fix: 'Turn standby off in game if it should run.',
          sure: true,
        },
        'On standby.',
      )
    if (s.why === 'no-recipe')
      return finish(
        p,
        {
          kind: 'no-recipe',
          title: `${name} has no recipe`,
          text: 'Parts may arrive, but it does not know what to make.',
          fix: 'Choose its recipe in game.',
          sure: true,
        },
        'No recipe chosen.',
      )
    if (s.why === 'fuse')
      return finish(
        p,
        {
          kind: 'fuse',
          // One fuse stops a whole circuit, so it counts as one cause.
          key: 'fuse',
          title: 'A fuse has tripped',
          text: 'The circuit used more power than it makes, so everything on it stopped.',
          fix: 'Add power or switch something off. Then reset the fuse at a generator or switch.',
          sure: true,
        },
        'Its circuit has no power.',
      )
    if (s.why === 'power')
      return finish(
        p,
        {
          kind: 'power',
          title: `${name} has no power line`,
          text: 'No wire is connected to it in this save.',
          fix: 'Connect it to a power pole.',
          sure: true,
        },
        'No power line.',
      )
    if (s.why === 'short') return short(p, s.item, stack)
    if (s.why === 'full') return full(p, s.item, stack)
    return finish(
      p,
      {
        kind: 'unclear',
        title: `${name} runs at ${fmt(p.efficiency ?? 0, 0)}%`,
        text: 'It has parts and room right now. It may have just recovered, or its supply comes in bursts.',
        fix: 'Watch it for a few minutes, or check a later save.',
        sure: false,
      },
      'Waiting now and then, for no reason this save shows.',
    )
  }
  function short(p: Place, item: string, stack: Set<string>): Trace {
    const what = nameOf(item),
      name = label(p)
    const step = `Short of ${what}.`
    const mark = (t: Trace): Trace => ({ ...t, short: true })
    // Something it cannot use sits on a belt that leads only to it.
    const r = byRecipe.get(p.recipe ?? '')
    if (r && !live)
      for (const b of up.get(p.id) ?? []) {
        const wrong = Object.keys(paths.get(b)?.items ?? {}).find((id) => !(id in r.inputs))
        if (wrong)
          return mark(
            finish(
              p,
              {
                kind: 'wrong-part',
                item: wrong,
                title: `${nameOf(wrong)} blocks ${name}`,
                text: `${nameOf(wrong)} lies on the belt into it, and it cannot use that. Nothing behind it gets through.`,
                fix: `Clear the belt, then keep ${nameOf(wrong)} off it with a smart splitter or a separate belt.`,
                sure: true,
              },
              `${nameOf(wrong)} is stuck at its input.`,
              [b],
            ),
          )
      }
    const { list, joined } = partners(p, item, 'up')
    if (!joined)
      return mark(
        finish(
          p,
          {
            kind: 'no-feed',
            item,
            title: `Nothing feeds ${name}`,
            text: `No ${items[item]?.fluid ? 'pipe' : 'belt'} brings ${what} to it.`,
            fix: `Connect a supply of ${what}, or fill it by hand.`,
            sure: true,
          },
          step,
        ),
      )
    const makers = near(
      p,
      list.filter((v) => works(v.place) && gives(v.place, item)),
    )
    const sick = makers.filter((m) => !['well', 'full'].includes(stateAt(m.place).why))
    const open = sick.filter((m) => !stack.has(m.place.id))
    if (open.length) {
      // Most lost output first. Nearest among equals.
      const lost = (m: Reach) => (100 - (m.place.efficiency ?? 0)) * (yieldOf(m.place, item) ?? 1)
      const worst = open.reduce((a, b) => (lost(b) > lost(a) + 1e-6 ? b : a))
      const also =
        sick.length > 1
          ? ` ${sick.length - 1} more that make it ${sick.length === 2 ? 'is' : 'are'} held up too.`
          : ''
      return mark(
        then(
          p,
          `Short of ${what}. The ${nameOfPlace(worst.place).toLowerCase()} making it is held up.${also}`,
          worst,
          stack,
          true,
        ),
      )
    }
    if (sick.length)
      return mark(
        finish(
          p,
          {
            kind: 'loop',
            item,
            title: `A loop around ${name} ran dry`,
            text: `It needs ${what}, and the machines making ${what} need what it makes.`,
            fix: `Put some ${what} in by hand to start the loop again.`,
            sure: false,
          },
          step,
        ),
      )
    const stores = near(
        p,
        list.filter((v) => v.place.kind === 'storage'),
      ),
      docks = near(
        p,
        list.filter((v) => v.place.kind === 'station'),
      )
    if (!makers.length) {
      const stocked = stores.find((v) => (v.place.output?.[item] ?? 0) > 0)
      if (stocked) return mark(between(p, item, stocked, step))
      if (docks.length)
        return mark(
          finish(
            p,
            {
              kind: 'station-empty',
              id: docks[0].place.id,
              item,
              title: `No ${what} arriving at ${nameOfPlace(docks[0].place)}`,
              text: `The platform is the only source of ${what} here, and it does not bring enough.`,
              fix: `Check that a train or truck loads ${what} and stops here. Add one if they already run full.`,
              sure: false,
            },
            step,
            docks[0].trail,
          ),
        )
      if (stores.length)
        return mark(
          finish(
            p,
            {
              kind: 'empty-storage',
              id: stores[0].place.id,
              item,
              title: `The ${what} container ran empty`,
              text: `It feeds this line, but nothing refills it.`,
              fix: `Connect a machine that makes ${what}, or fill the container again.`,
              sure: true,
            },
            step,
            stores[0].trail,
          ),
        )
      return mark(
        finish(
          p,
          {
            kind: 'no-source',
            item,
            title: `No source of ${what} for ${name}`,
            text: `Its belts lead back to nothing that makes ${what}.`,
            fix: `Follow its input belt. Look for a gap, or connect something that makes ${what}.`,
            sure: false,
          },
          step,
        ),
      )
    }
    // Every maker does its job. Either that is too little, or it gets lost on the way.
    const own = need(p, item)
    const tight = makers[0].trail.find((id) => own && (paths.get(id)?.capacity ?? Infinity) < own - 0.01)
    if (tight) {
      const cap = paths.get(tight)!.capacity!,
        tier = belts.findIndex((n) => n >= own! - 0.01) + 1
      return mark(
        finish(
          p,
          {
            kind: 'slow-belt',
            item,
            title: `The ${items[item].fluid ? 'pipe' : 'belt'} to ${name} is too slow`,
            text: `It needs ${fmt(own!)} ${what}/min, but one piece on the way carries only ${fmt(cap)}.`,
            fix:
              items[item].fluid || !tier
                ? 'Split the work over more machines.'
                : `Upgrade that line to Mk.${tier}.`,
            sure: true,
          },
          step,
          makers[0].trail,
        ),
      )
    }
    const waiting = makers.filter((m) => stateAt(m.place).why === 'full')
    if (waiting.length) return mark(between(p, item, waiting[0], step))
    const users = new Map<string, Place>()
    for (const m of makers)
      for (const u of partners(m.place, item, 'down').list)
        if (works(u.place) && takes(u.place, item)) users.set(u.place.id, u.place)
    const made = makers.reduce((n, m) => n + (yieldOf(m.place, item) ?? NaN), 0),
      wanted = [...users.values()].reduce((n, u) => n + (need(u, item) ?? NaN), 0)
    const counted = Number.isFinite(made) && Number.isFinite(wanted)
    if (counted && made >= wanted * 0.995) return mark(between(p, item, makers[0], step))
    const anchor = [...makers].sort((a, b) => a.place.id.localeCompare(b.place.id))[0]
    return mark(
      finish(
        p,
        {
          kind: 'short-supply',
          key: 'short-supply:' + item + ':' + anchor.place.id,
          id: makers[0].place.id,
          item,
          title: `Not enough ${what}`,
          text: counted
            ? `${many(makers.length, 'machine makes', 'machines make')} ${fmt(made)}/min at full speed. Everything connected wants ${fmt(wanted)}/min.`
            : `${many(makers.length, 'source runs', 'sources run')} at full speed, and the machines on that line still want more.`,
          fix: counted
            ? `Add ${fmt(wanted - made)}/min more ${what}, or lower the clock on the machines that use it.`
            : `Add another source of ${what}, or raise its clock.`,
          sure: false,
        },
        step,
        makers[0].trail,
      ),
    )
  }
  function between(p: Place, item: string, source: Reach, step: string): Trace {
    const what = nameOf(item)
    const direct = !items[item]?.fluid && source.trail.every((id) => paths.has(id))
    return finish(
      p,
      {
        kind: 'between',
        // Neighbors on the same line share one cause.
        key: 'between:' + item + ':' + source.place.id,
        item,
        title: `${what} does not get through to ${label(p)}`,
        text: direct
          ? `${label(source.place)} makes enough, and its line leads straight here. It may have started again just before this save.`
          : `${label(source.place)} has ${what} to give, but too little reaches it. Something on the way holds it back.`,
        fix: direct
          ? 'Look for a gap in the line. If parts are moving again, nothing is left to fix.'
          : 'Follow the highlighted line. Look for a belt slower than the rest, a splitter that favors another branch, or a mixed belt.',
        sure: false,
      },
      step,
      source.trail,
    )
  }
  function full(p: Place, item: string, stack: Set<string>): Trace {
    const what = nameOf(item),
      name = label(p)
    const step = `Full of ${what}.`
    const { list, joined } = partners(p, item, 'down')
    if (!joined || !list.length)
      return finish(
        p,
        {
          kind: 'no-exit',
          item,
          title: `${what} has nowhere to go`,
          text: `${name} is full, and its output leads to no machine or container.`,
          fix: `Connect the ${what} output to something that uses or stores it.`,
          sure: !joined,
        },
        step,
      )
    const users = near(
      p,
      list.filter((v) => works(v.place) && takes(v.place, item)),
    )
    const held = users.filter((u) => {
      const s = stateAt(u.place)
      if (stack.has(u.place.id)) return false
      // It waits for this very item, so the trouble lies in between.
      return !(s.why === 'well' || s.why === 'unclear' || (s.why === 'short' && s.item === item))
    })
    // A stopped user explains more than one that is only full itself.
    const first = held.find((u) => stateAt(u.place).why !== 'full') ?? held[0]
    if (first)
      return then(
        p,
        `Full of ${what}. The ${nameOfPlace(first.place).toLowerCase()} that takes it is held up.`,
        first,
        stack,
        false,
      )
    const hungry = users.find((u) => {
      const s = stateAt(u.place)
      return s.why === 'short' && s.item === item
    })
    if (hungry) {
      const t = between(hungry.place, item, { place: p, trail: hungry.trail }, `Short of ${what}.`)
      return { ...t, steps: [{ id: p.id, title: name, text: step }, ...t.steps], short: true }
    }
    const stores = near(
        p,
        list.filter((v) => v.place.kind === 'storage'),
      ),
      docks = near(
        p,
        list.filter((v) => v.place.kind === 'station'),
      )
    const packed = stores.find((v) => v.place.full)
    if (!users.length && !packed && docks.length)
      return finish(
        p,
        {
          kind: 'station-full',
          id: docks[0].place.id,
          item,
          title: `Too much ${what} at ${nameOfPlace(docks[0].place)}`,
          text: 'Parts reach the platform faster than they are taken away.',
          fix: 'Check that the train or truck still runs. Add another if it always leaves full.',
          sure: !!docks[0].place.full,
        },
        step,
        docks[0].trail,
      )
    if (packed)
      return finish(
        p,
        {
          kind: 'full-storage',
          id: packed.place.id,
          item,
          title: `Storage is full of ${what}`,
          text: `${nameOfPlace(packed.place)} has no room left, so the line behind it waits.`,
          fix: `Use some ${what}, add storage, or send the extra to an AWESOME Sink.`,
          sure: true,
        },
        step,
        packed.trail,
      )
    return finish(
      p,
      {
        kind: 'surplus',
        // Makers of one item for the same users are one story.
        key: 'surplus:' + item,
        item,
        title: `More ${what} than needed`,
        text: 'Everything that uses it has enough, so the machines making it wait their turn.',
        fix: `Nothing is wrong. You have ${what} to spare for something new.`,
        sure: false,
      },
      step,
      list[0].trail,
    )
  }

  const calmKinds: CauseKind[] = ['surplus', 'full-storage', 'station-full']
  const groups = new Map<string, Cause>()
  for (const [id, s] of states) {
    if (s.why === 'well') continue
    const p = places.get(id)!
    const t = trace(p, new Set())
    const g = groups.get(t.root.key)
    const calm = !t.short && calmKinds.includes(t.root.kind)
    const route = { steps: t.steps, trail: [...new Set(t.trail)] }
    if (g) {
      g.affected.push(id)
      g.routes[id] = route
      g.calm &&= calm
    } else groups.set(t.root.key, { ...t.root, calm, affected: [id], routes: { [id]: route } })
  }
  // A full platform matters when the other end of the track goes without.
  const starved = new Set(
    [...groups.values()].filter((g) => g.kind === 'station-empty').map((g) => g.item),
  )
  for (const g of groups.values()) if (g.kind === 'station-full' && starved.has(g.item)) g.calm = false
  const weight: Partial<Record<CauseKind, number>> = { fuse: 1000, unclear: -1000 }
  const rank = (c: Cause) =>
    c.affected.length + (weight[c.kind] ?? 0) + (c.sure ? 0.5 : 0) - (c.calm ? 5000 : 0)
  return [...groups.values()].sort((a, b) => rank(b) - rank(a))
}

// The longest way back tells the whole story.
export const storyOf = (c: Cause, from?: string) =>
  c.routes[from ?? ''] ??
  Object.values(c.routes).reduce((a, b) => (b.steps.length > a.steps.length ? b : a))
export const causeFinding = (c: Cause, from?: string): Finding => {
  const story = storyOf(c, from)
  return {
    code: 'cause',
    id: c.id,
    reason: c.title + '. ' + c.text,
    next: c.fix,
    evidence: c.sure ? 'observed' : 'possible',
    material: c.item,
    story: { title: c.title, ...story },
  }
}
export const lostParts = (c: Cause, world: World): Amounts => {
  const sum: Amounts = {}
  for (const p of world.places) {
    if (!c.affected.includes(p.id)) continue
    const id = productOf(p),
      rate = id && yieldOf(p, id)
    if (id && rate) sum[id] = (sum[id] ?? 0) + rate * (1 - (p.efficiency ?? 0) / 100)
  }
  return sum
}
