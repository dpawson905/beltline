import { describe, expect, test } from 'vitest'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildDesign } from '../scripts/native'
import { publishDesign, sessionName } from '../scripts/local-designs'
import { lessons } from '../src/builder/lessons'
import { designZip } from '../src/builder/file'
import { locksOf, needsOf } from '../src/builder/unlocks'
import { reroute } from '../src/builder/route'
import { emptyBoard, INPUT, LIFT, OUTPUT, settle, type Board, type Part } from '../src/builder/workshop'
import { machineTypes, portsOf, builderRecipes } from '../src/builder/workshop'
import { smelter, solutions } from './builder-solutions'

describe('Blueprint files from the builder', () => {
  test.each(lessons)('$name exports with every link in place', async (lesson) => {
    const b = solutions(lesson)
    const file = await buildDesign(b)
    // The reader rejects gaps, kinks, wrong-way lifts, clashes and unwired machines.
    expect(file.name).toBe('BL ' + lesson.name)
    expect(file.links).toBeGreaterThanOrEqual(b.belts.length)
    expect(file.cost.Desc_Cement_C).toBeGreaterThan(0)
    expect(designZip(file).length).toBeGreaterThan(1000)
  })
  test.each(machineTypes)('%s connects at every turn', async (type) => {
    const recipe = builderRecipes
      .filter((r) => r.machine === type)
      .sort((a, z) => Object.keys(z.inputs).length - Object.keys(a.inputs).length)[0]
    for (let turn = 0; turn < 4; turn++) {
      const base = emptyBoard('Turn ' + turn, 3)
      const machine: Part = { id: 'm', type, x: 0, z: 0, turn, floor: 1, recipe: recipe.id }
      const ports = portsOf(machine)
      const b: Board = { ...base, parts: [machine], belts: [] }
      const wanted = Object.keys(recipe.inputs)
      ports.forEach((port, i) => {
        if (!port.out && i >= wanted.length) return
        const [dx, dz] = [
          [1, 0],
          [0, 1],
          [-1, 0],
          [0, -1],
        ][port.out ? port.turn : (port.turn + 2) % 4]
        const at = { x: Math.round(port.x + dx * 30), z: Math.round(port.z + dz * 30) }
        const id = 'e' + i
        b.parts.push(
          settle(base, {
            id,
            type: port.out ? OUTPUT : INPUT,
            x: Math.max(-24, Math.min(24, at.x)),
            z: Math.max(-24, Math.min(24, at.z)),
            turn: 0,
            floor: 1,
            ...(port.out ? {} : { item: wanted[i], rate: 10 }),
          }),
        )
        const edge = { part: id, port: 0 }
        b.belts.push({
          id: 'b' + i,
          from: port.out ? port.ref : edge,
          to: port.out ? edge : port.ref,
          tier: 1,
        })
      })
      const file = await buildDesign(reroute(b))
      expect(file.belts, type + turn).toBeGreaterThanOrEqual(b.belts.length)
    }
  })
  test('writes crossings and lifts between floors', async () => {
    const b: Board = { ...emptyBoard('Two floors', 2), floors: 2 }
    b.parts = [
      settle(b, {
        id: 'i',
        type: INPUT,
        x: -20,
        z: 0,
        turn: 0,
        floor: 1,
        item: 'Desc_OreIron_C',
        rate: 30,
      }),
      { id: 'l', type: LIFT, x: -4, z: 0, turn: 0, floor: 1, to: 2, exit: 1 },
      { id: 's', type: smelter, x: 6, z: 8, turn: 0, floor: 2, recipe: 'Recipe_IngotIron_C' },
      settle(b, { id: 'o', type: OUTPUT, x: 20, z: 0, turn: 0, floor: 2 }),
      settle(b, {
        id: 'n',
        type: INPUT,
        x: -12,
        z: -20,
        turn: 0,
        floor: 1,
        item: 'Desc_Coal_C',
        rate: 30,
      }),
      settle(b, { id: 'u', type: OUTPUT, x: -12, z: 20, turn: 0, floor: 1 }),
    ]
    b.belts = (
      [
        ['i', 0, 'l', 0],
        ['l', 1, 's', 0],
        ['s', 1, 'o', 0],
        ['n', 0, 'u', 0],
      ] as const
    ).map(([part, port, to, z], i) => ({
      id: 'b' + i,
      from: { part, port },
      to: { part: to, port: z },
      tier: 2,
    }))
    const file = await buildDesign(b)
    expect(file.belts).toBeGreaterThan(5)
  })
  test('explains what stops an export', async () => {
    await expect(buildDesign(emptyBoard())).rejects.toThrow('at least one machine')
    const b = solutions(lessons[0])
    b.belts = b.belts.map((l) => ({ ...l, tier: 6 }))
    await expect(buildDesign(b)).rejects.toThrow('Mk.6')
  })
  test('sends beside existing blueprints and never replaces one', async () => {
    const root = await mkdtemp(join(tmpdir(), 'beltline-designs-'))
    try {
      const file = await buildDesign(solutions(lessons[0]))
      expect(await publishDesign(root, 'My world', file)).toBe('BL First ingots')
      expect(await publishDesign(root, 'My world', file)).toBe('BL First ingots 2')
      expect((await readdir(join(root, 'blueprints', 'My world'))).sort()).toEqual([
        'BL First ingots 2.sbp',
        'BL First ingots 2.sbpcfg',
        'BL First ingots.sbp',
        'BL First ingots.sbpcfg',
      ])
      for (const bad of ['..', '../x', 'a/b', 'a\\b', '', '.'])
        await expect(publishDesign(root, bad, file)).rejects.toThrow()
    } finally {
      await rm(root, { recursive: true })
    }
  })
  test('reads the session name from a save header', () => {
    const text = (s: string) => {
      const b = Buffer.alloc(5 + s.length)
      b.writeInt32LE(s.length + 1)
      b.write(s, 4, 'latin1')
      return b
    }
    const wide = Buffer.alloc(4 + 6)
    wide.writeInt32LE(-3)
    wide.write('Öx', 4, 'utf16le')
    const head = (n: number) => {
      const b = Buffer.alloc(12)
      b.writeInt32LE(n)
      return b
    }
    expect(sessionName(Buffer.concat([head(14), text('file'), text('Map'), text('?x'), wide]))).toBe(
      'Öx',
    )
    expect(sessionName(Buffer.concat([head(13), text('Map'), text('?x'), text('World')]))).toBe('World')
    expect(sessionName(Buffer.alloc(8))).toBeUndefined()
  })
  test('names the milestone that unlocks each piece', () => {
    const needs = needsOf(solutions(lessons[4]))
    const find = (what: string) => needs.find((n) => n.what === what)?.label
    expect(find('Blueprint Designer Mk.3')).toBe('Tier 9 · FICSIT Blueprints Mk.3')
    expect(find('Assembler')).toBe('Tier 2 · Part Assembly')
    expect(
      locksOf(
        solutions(lessons[4]),
        needs.map((n) => n.milestone!),
      ),
    ).toEqual([])
    expect(needsOf({ ...emptyBoard(), tier: 1 })).toHaveLength(1)
  })
})
