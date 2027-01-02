import { beforeEach, describe, expect, it, vi } from 'vitest'
import { lessons } from '../src/builder/lessons'
import { inside, recipeHelp, siteAhead, soundings, workFor } from '../src/builder/live'
import { isMachine, LIFT } from '../src/builder/workshop'
import { designBlueprint } from '../scripts/design'
import { solutions } from './builder-solutions'

type Input = Record<string, number> & { query: string; name: string; product: string; dry_run?: boolean }
type Thing = { type: string; x: number; y: number; z: number; yaw: number }
// Stands in for the mod: remembers what it built and answers the same way.
const game = vi.hoisted(() => ({
  things: [] as Thing[],
  ground: 0,
  refuse: '' as string,
  asked: [] as string[],
  own: false,
  shards: 0,
  me: { x: 3, y: 5, z: 2 },
  moves: [] as { x: number; y: number; z: number }[],
  loads: 0,
}))
vi.mock('../src/desktop/rust', () => ({
  call: async (name: string, request?: { tool: string; input: Input }) => {
    if (name === 'own_mod') return game.own
    const { tool, input } = request!
    game.asked.push(tool)
    const near = (t: Thing, r: number) =>
      Math.hypot(t.x - (input.near_x ?? input.x), t.y - (input.near_y ?? input.y)) < r
    if (tool === 'get_player_state') return { positionMeters: { ...game.me }, yawDegrees: 91 }
    if (tool === 'go_to') {
      game.me = { x: input.x, y: input.y, z: input.z }
      game.moves.push(game.me)
      return { ok: true }
    }
    if (tool === 'get_ground_z')
      return game.loads-- > 0 ? { error: 'no hit' } : { groundZ_m: game.ground }
    if (tool === 'find_buildables')
      return { items: game.things.filter((t) => !t.type.includes('Found') && near(t, input.radius_m)) }
    if (tool === 'lightweight_list')
      return { items: game.things.filter((t) => t.type.includes('Found') && near(t, input.radius_m)) }
    if (tool === 'build') {
      if (input.dry_run) return { valid: true }
      const type = input.query.replace('Desc_', 'Build_')
      if (game.refuse && type.includes(game.refuse))
        return {
          error: 'rejected',
          reasons: 'FGCDInitializing (Initializing); FGCDTooClose (Too close!)',
        }
      game.things.push({ type, x: input.x, y: input.y, z: input.flat_z, yaw: input.yaw })
      const at = { x: input.x, y: input.y, z: input.flat_z }
      return type.includes('Found')
        ? { built: 'lightweight-instance', at, yaw: 0 }
        : { built: type, at, yaw: input.yaw > 180 ? input.yaw - 360 : input.yaw }
    }
    if (tool === 'build_belt') {
      const at = { x: input.from_x, y: input.from_y, z: input.from_z }
      const type = input.query.replace('Desc_', 'Build_')
      game.things.push({ type, ...at, yaw: 0 })
      return { built: type, at }
    }
    if (tool === 'set_recipe') return { recipeSet: true, product: input.product }
    if (tool === 'wire') return { built: 'Build_PowerLine', at: { x: 0, y: 0, z: 0 } }
    if (tool === 'list_players')
      return {
        players: [{ id: 7, name: 'Sam', host: false }],
        items: ['Jetpack', 'Cable', ''].map((name) => ({ id: name, name, stack: 1 })),
      }
    if (tool === 'give_player')
      return input.count > 5 ? { error: 'Not enough room in their inventory.' } : { given: input.count }
    if (tool === 'get_power_shards') return { have: game.shards, unlocked: true }
    if (tool === 'set_clock') {
      if (!game.things.some((t) => near(t, 1))) return { error: 'no machine in radius' }
      const need = Math.max(0, Math.ceil((input.percent - 100) / 50))
      if (need > game.shards) return { error: `needs ${need - game.shards} more power shards` }
      game.shards -= need
      return { clock: input.percent }
    }
    if (tool !== 'dismantle' && !(game.own && tool === 'lightweight_remove'))
      throw new Error('Unexpected request.')
    const gone = game.things.findIndex(
      (t) =>
        near(t, input.radius_m) && Math.abs(t.z - input.z) < input.radius_m && t.type === input.name,
    )
    if (gone < 0) return { error: 'no buildable in radius' }
    game.things.splice(gone, 1)
    return { gone: false }
  },
}))
const { buildInGame, survey, takeAway, give, people, goTo } = await import('../src/desktop/game')

const boards = lessons.map((l) => solutions(l))
const home = { x: 0, y: 0, z: 0, turn: 0 }

describe('building in the running game', () => {
  beforeEach(() =>
    Object.assign(game, { things: [], ground: 1.23, refuse: '', asked: [], own: false, shards: 0 }),
  )

  it.each(boards.map((b) => [b.name, b] as const))(
    'puts %s where the blueprint has it',
    async (_, b) => {
      const { blueprint } = await designBlueprint(b)
      const spot = (type: string, x: number, y: number, z: number) =>
        [type, ...[x, y, z].map((n) => Math.round(n * 10) / 10 + 0)].join(' ')
      const kinds = /Foundation|Smelter|Constructor|Foundry|Assembler|Manufacturer|Attachment|PowerPole/
      const expected = blueprint.objects.flatMap((o) => {
        const type = o.typePath.split('.').at(-1)!
        const at = (o as { transform?: { translation: { x: number; y: number; z: number } } }).transform
        if (!at || !kinds.test(type)) return []
        const { x, y, z } = at.translation
        return [spot(type, x / 100, y / 100, z / 100)]
      })
      const made = workFor(b, home).steps.flatMap((s) =>
        s.at ? [spot(s.type!, s.at.x, s.at.y, s.at.z)] : [],
      )
      expect(made.sort()).toEqual(expected.sort())
    },
  )

  it('builds every floor from the ground up, and belts and wires last', () => {
    for (const b of boards) {
      const { steps, byHand } = workFor(b, home)
      const heights = steps.filter((s) => s.type?.includes('Foundation')).map((s) => s.at!.z)
      expect(heights).toEqual([...heights].sort((a, c) => a - c))
      const first = steps.findIndex((s) => s.tool === 'build_belt' || s.tool === 'wire')
      expect(steps.slice(first).every((s) => s.tool === 'build_belt' || s.tool === 'wire')).toBe(true)
      if (b.parts.some((p) => p.type === LIFT)) expect(byHand.join()).toContain('lift')
    }
  })

  it('turns a design with the player and keeps it on the foundation grid', () => {
    const b = boards[0]
    for (const yaw of [-90, 0, 90, 179]) {
      const site = siteAhead(b, { x: 103, y: -57, z: 0 }, yaw)
      expect(inside(b, site, { x: 103, y: -57 })).toBe(false)
      const { steps } = workFor(b, { ...site, z: 0 })
      for (const s of steps.filter((v) => v.type?.includes('Foundation'))) {
        expect((((s.at!.x - 4) % 8) + 8) % 8).toBe(0)
        expect((((s.at!.y - 4) % 8) + 8) % 8).toBe(0)
        expect(inside(b, site, s.at!)).toBe(true)
      }
      expect(soundings(b, site).every((p) => inside(b, site, p, 0.1))).toBe(true)
    }
  })

  it('only leaves a recipe to the mod when it cannot pick a wrong product', () => {
    const part = (type: string, recipe: string) => ({
      id: 'a',
      type,
      recipe,
      x: 0,
      z: 0,
      turn: 0,
      floor: 1,
    })
    expect(recipeHelp(part('Build_ConstructorMk1_C', 'Recipe_Wire_C'))).toBe('hand')
    expect(recipeHelp(part('Build_ConstructorMk1_C', 'Recipe_Concrete_C'))).toBe('sure')
  })

  it('builds, then takes away all it built but the floor', async () => {
    for (const b of boards) {
      const { work, site } = await survey(b)
      expect(site.z).toBe(1.3)
      expect(game.things).toEqual([])
      const result = await buildInGame(work, () => {}, new AbortController().signal)
      expect(result.stopped).toBeUndefined()
      expect(game.things.filter((t) => isMachine(t.type))).toHaveLength(
        b.parts.filter((p) => isMachine(p.type)).length,
      )
      await expect(survey(b)).rejects.toThrow('already built')
      game.things.push({ type: 'Build_StorageHypertube_C', x: 0, y: 0, z: 0, yaw: 0 })
      expect(await takeAway(result.made, () => {})).toEqual([])
      const left = game.things.map((t) => t.type)
      expect(new Set(left)).toEqual(new Set(['Build_StorageHypertube_C', 'Build_Foundation_8x1_01_C']))
      game.things = []
    }
  })

  it('stops when the game refuses a machine, and can still clean up', async () => {
    const { work } = await survey(boards[0])
    game.refuse = 'Constructor'
    if (!boards[0].parts.some((p) => p.type.includes('Constructor'))) game.refuse = 'Smelter'
    const result = await buildInGame(work, () => {}, new AbortController().signal)
    expect(result.stopped).toMatch(/: Too close!$/)
    expect(game.asked).not.toContain('build_belt')
    await takeAway(result.made, () => {})
    expect(game.things.every((t) => t.type.includes('Foundation'))).toBe(true)
  })

  it('also removes the floor with our own mod', async () => {
    game.own = true
    const b = structuredClone(boards.at(-1)!)
    b.parts.forEach((p) => delete p.clock)
    b.parts.find((p) => isMachine(p.type))!.clock = 150
    const { work } = await survey(b)
    expect(work.speeds).toHaveLength(1)
    const result = await buildInGame(work, () => {}, new AbortController().signal)
    expect(game.things.some((t) => t.type.includes('Foundation'))).toBe(true)
    expect(await takeAway(result.made, () => {})).toEqual([])
    expect(game.things).toEqual([])
  })

  it('sets clock speeds only when asked, as far as the power shards go', async () => {
    const b = structuredClone(boards.at(-1)!)
    b.parts.forEach((p) => delete p.clock)
    b.parts
      .filter((p) => isMachine(p.type))
      .slice(0, 3)
      .forEach((p, i) => (p.clock = [200, 50, 110][i]))
    for (const [use, left, byHand] of [
      [false, 2, 3],
      [true, 0, 1],
    ] as const) {
      Object.assign(game, { things: [], own: true, shards: 2 })
      const { work, shards } = await survey(b)
      expect(shards).toEqual({ have: 2, unlocked: true })
      expect(work.speeds.map((s) => s.needs)).toEqual([2, 0, 1])
      const r = await buildInGame(work, () => {}, new AbortController().signal, use)
      expect(game.shards).toBe(left)
      const list = r.byHand.filter((t) => t.includes('clock speed'))
      expect(list).toHaveLength(byHand)
      if (use) expect(list[0]).toMatch(/110%.*needs 1 more power shard/)
    }
  })

  it('gives items to someone in the world', async () => {
    const { players, items } = await people()
    expect(items.map((i) => i.name)).toEqual(['Cable', 'Jetpack'])
    expect(await give(players[0].id, 'Jetpack', 1)).toBe(1)
    await expect(give(players[0].id, 'Cable', 9)).rejects.toThrow('Not enough room')
  })

  it('moves the player onto land that has to load first, and back', async () => {
    vi.useFakeTimers()
    try {
      const home = { ...game.me }
      game.own = true
      game.ground = 41
      game.loads = 4
      const going = goTo({ x: 900, y: -700, z: 40 })
      await vi.advanceTimersByTimeAsync(5000)
      expect(await going).toEqual(home)
      // It waits above the land until there is something to stand on.
      expect(game.moves.slice(0, -1).every((m) => m.z === 70)).toBe(true)
      expect(game.me).toEqual({ x: 900, y: -700, z: 42.5 })
      await goTo(home, true)
      expect(game.me).toEqual(home)

      game.loads = 1000
      const stuck = expect(goTo({ x: 9, y: 9, z: 0 })).rejects.toThrow('did not load')
      await vi.advanceTimersByTimeAsync(60000)
      await stuck
      expect(game.me).toEqual(home)
      game.own = false
      await expect(goTo({ x: 1, y: 1 })).rejects.toThrow('Beltline Link')
    } finally {
      vi.useRealTimers()
      game.loads = 0
      game.ground = 0
    }
  })
})
