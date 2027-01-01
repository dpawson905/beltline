import { byRecipe, fmt, items, nameOf } from '../core/catalog'
import { nameOfPlace, type Finding, type Place, type World, type XYZ } from './data'
import type { VentReport } from './exhaust'

// A dismissal belongs to one specific condition. Changing the clock, recipe,
// blockage, or recorded condition gives the new finding a fresh identity.
export function condition(f: Finding, p: Place) {
  return JSON.stringify([f.id, f.code, p.type, p.recipe, p.clock, p.boost, f.material, f.reason])
}
export type Check = { title: string; action: string; focusId: string; at: XYZ }
export type Review = { place: Place; finding: Finding; checks: Check[]; highlight: string[] }
type Direction = 'upstream' | 'downstream'
type PathStop = { place?: Place; segments: string[]; ceiling: number; branched: boolean }
export function reviewReader(world: World, vents: VentReport) {
  const places = new Map(world.places.map((p) => [p.id, p]))
  const paths = new Map(world.paths.filter((p) => p.kind === 'belt').map((p) => [p.id, p]))
  const up = new Map<string, string[]>(),
    down = new Map<string, string[]>()
  for (const [a, b] of world.links) {
    if (!down.has(a)) down.set(a, [])
    if (!up.has(b)) up.set(b, [])
    down.get(a)!.push(b)
    up.get(b)!.push(a)
  }
  // Only follow a single, unambiguous chain of recorded belt connections.
  // At the first junction or buffer there is no longer a dedicated source.
  function follow(p: Place, direction: Direction): PathStop {
    const adj = direction === 'upstream' ? up : down
    const visited = new Set([p.id])
    let id = p.id,
      ceiling = Infinity
    const segments: string[] = []
    for (let i = 0; i < 80; i++) {
      const links = adj.get(id) ?? []
      if (links.length !== 1 || visited.has(links[0])) break
      id = links[0]
      visited.add(id)
      const path = paths.get(id)
      if (path) {
        segments.push(id)
        if (path.capacity) ceiling = Math.min(ceiling, path.capacity)
        continue
      }
      const place = places.get(id)
      const branched =
        !!place && (place.kind === 'logistics' || (adj === up ? down : up).get(id)!.length > 1)
      return { place, segments, ceiling, branched }
    }
    return { segments, ceiling, branched: true }
  }
  return (f: Finding): Review => {
    const p = places.get(f.id)
    if (!p) throw new Error('This finding refers to a missing machine.')
    const checks: Check[] = [],
      highlight = [p.id]
    function add(title: string, action: string, target = p!, at = target.at) {
      checks.push({ title, action, focusId: target.id, at })
      if (!highlight.includes(target.id)) highlight.push(target.id)
    }
    if (f.story) {
      const { steps, trail } = f.story
      for (const [i, s] of steps.entries()) {
        const target = places.get(s.id)
        if (target)
          add(
            i === steps.length - 1
              ? i
                ? 'The cause'
                : 'What holds it up'
              : i
                ? 'Held up by'
                : 'Start here',
            s.text + (i === steps.length - 1 ? ' ' + f.next : ''),
            target,
          )
      }
      highlight.push(...trail)
      return { place: p, finding: f, checks, highlight }
    }
    const input = f.material
    const material = input ? nameOf(input) : 'parts'
    const recipe = byRecipe.get(p.recipe ?? '')
    const flows = f.code === 'belt' || f.code === 'empty' || f.code === 'full' || f.code === 'slow'
    if (flows) {
      const direction = f.code === 'full' ? 'downstream' : 'upstream'
      const solids = Object.keys(recipe?.inputs ?? {}).filter((k) => !items[k].fluid)
      const beltData = (!input || !items[input]?.fluid) && (f.code === 'full' || solids.length === 1)
      const chain: PathStop = beltData
        ? follow(p, direction)
        : { segments: [], ceiling: Infinity, branched: true }
      const other = chain.place
      highlight.push(...chain.segments)
      if (f.code === 'belt')
        add(
          'Check the attached belt',
          'Confirm the tier on the last belt or lift. Check the upstream rate before upgrading it.',
        )
      else if (f.code === 'empty')
        add(
          'Watch the input',
          'Watch ' +
            material +
            ' for several cycles. A single empty buffer can be normal. Continue only if this machine waits for parts.',
        )
      else if (f.code === 'full')
        add(
          'Watch the output',
          'Check whether ' +
            material +
            ' leaves the machine over several cycles. If the buffer drains, check for another cause.',
        )
      else
        add(
          'Watch a production cycle',
          'Look for a wait on inputs, a full output, or a loss of power. The saved percentage alone cannot identify the cause.',
        )
      if (other) {
        const label = nameOfPlace(other)
        if (f.code === 'full') {
          add(
            'Follow the output',
            'Look at the next ' +
              label +
              '. Check free space and whether its outgoing belt can move ' +
              material +
              '.',
            other,
          )
        } else {
          const source = byRecipe.get(other.recipe ?? '')
          const made =
            input &&
            source?.outputs[input] &&
            ((((source.outputs[input] * 60) / source.seconds) * other.clock) / 100) * other.boost
          const demand =
            input &&
            recipe?.inputs[input] &&
            (((recipe.inputs[input] * 60) / recipe.seconds) * p.clock) / 100
          const onlySolid = solids.length === 1
          if (other.paused)
            add(
              'Inspect the source',
              label + ' is on standby. Verify that this is the intended source before changing it.',
              other,
            )
          else if (!chain.branched && made && demand && onlySolid) {
            const bound = Math.min(made, chain.ceiling)
            const safeClock = Math.floor((bound / demand) * p.clock * 100 + 0.000001) / 100
            const rate =
              'This ' +
              label.toLowerCase() +
              ' can make ' +
              fmt(made, 3) +
              ' ' +
              material.toLowerCase() +
              '/min at its saved clock.'
            if (bound < demand - 0.0001) {
              const adjustment =
                safeClock >= 1
                  ? ' With this feed, try a receiving clock of ' + fmt(safeClock, 2) + '% or less.'
                  : ' Add supply or run the receiver intermittently.'
              add(
                'Check the source rate',
                rate +
                  (bound < made - 0.0001 ? ' The belt limits this to ' + fmt(bound, 3) + '/min.' : '') +
                  adjustment,
                other,
              )
            } else
              add(
                'Check the source rate',
                rate + ' Confirm that it runs continuously and the full route is connected.',
                other,
              )
          } else
            add(
              'Follow the feed',
              'Check ' +
                label +
                ' for a steady supply. Verify the material, branch rules and any shared demand before changing the clock.',
              other,
            )
        }
      } else
        add(
          'Trace the line',
          direction === 'upstream'
            ? 'Follow the required input through any splitters, lifts and pipes. The saved connections do not identify one source.'
            : 'Follow the output through any mergers and buffers. Check shared belts for a backup.',
        )
      if (f.code === 'belt')
        add(
          'Match the belt to the target',
          'If keeping the original target, supply enough material first. ' + f.next,
        )
      add(
        'Verify the change',
        'Return to this machine. Watch several cycles and check both buffers. Open a newer save or a live reading to confirm the result.',
      )
    } else if (f.code === 'roof') {
      const blocked = vents.get(p.id)?.blocked
      add(
        'Check overhead clearance',
        'Look straight above the outlet. The marker estimates the stack or vent position. Check the actual opening in game.',
        p,
        blocked?.at,
      )
      add(
        'Keep the exhaust clear',
        'Move this machine to the open roof or leave a clear opening. Check supports and the belt or pipe connections before changing a deck.',
        p,
        blocked?.deck.slice(0, 3) as XYZ | undefined,
      )
      add(
        'Check the next save',
        'Reopen a fresh save and enable Roof check. Inspect any remaining rings above this machine. The roof rule is your layout preference.',
      )
    } else if (f.code === 'power') {
      add(
        'Inspect the wire',
        'Check the power socket in game. A missing wire in a snapshot may mean the connection was not parsed.',
      )
      add(
        'Check the circuit',
        'If disconnected, connect to a powered circuit with spare capacity. If already connected, check switches, fuses and grid demand.',
      )
      add(
        'Confirm production',
        'Watch for a full cycle with power. If production still stops, inspect the input and output buffers.',
      )
    } else if (f.code === 'standby') {
      add(
        'Check the reason',
        'If this machine is deliberately paused, set this finding aside. Otherwise confirm its ingredients and available power.',
      )
      add(
        'Test one cycle',
        'When ready, turn off standby in game and watch the output. Reopen a fresh save to verify the setting.',
      )
    } else {
      add(
        'Identify the product',
        'Check which parts are arriving and what the next machine needs. Leave spare machines idle if they are reserved for expansion.',
      )
      add(
        'Test the recipe',
        'Select the intended recipe in game. Verify all ingredients, the output path and the clock over several cycles.',
      )
    }
    return { place: p, finding: f, checks, highlight }
  }
}
