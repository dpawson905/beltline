import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import {
  duration,
  finishTime,
  goalProject,
  nextGoal,
  productionFor,
  rateFor,
  saveGoals,
} from '../src/core/goals'
import type { Inventory } from '../src/core/inventory'
import { milestones } from '../src/core/milestones'
import { plan } from '../src/core/plan'
import { INITIAL, readProject } from '../src/core/project'
import { liveGoals, liveMachine, outputRates, parseLive, parseMilestones } from '../src/monitor/frm'
import { readInventory } from '../src/world/inventoryFile'

const STEEL = 'Schematic_3-4_C'
const inventory = (progress: Inventory['progress']): Inventory => ({
  session: '',
  players: [],
  unlocked: [],
  storage: {},
  depot: {},
  progress,
})
describe('milestone goals', () => {
  it('lists unfinished milestones with paid parts taken off', () => {
    const goals = saveGoals(
      inventory({
        done: ['Schematic_1-1_C'],
        maxTier: 4,
        paid: { [STEEL]: { Desc_Wire_C: 400, Desc_Rotor_C: 150 } },
      }),
    )
    expect(goals).toHaveLength(Object.keys(milestones).length - 1)
    const steel = goals.find((g) => g.id === STEEL)!
    expect(steel.need).toEqual({ Desc_ModularFrame_C: 50, Desc_Cement_C: 500, Desc_Wire_C: 600 })
    expect(steel.reason).toBe('')
    expect(goals.find((g) => g.tier === 5)!.reason).toContain('Space Elevator')
  })
  it('suggests the HUB selection, then the first open milestone', () => {
    const goals = saveGoals(inventory({ done: [], maxTier: 2 }))
    expect(nextGoal(goals)!.tier).toBe(1)
    expect(nextGoal(goals, STEEL)!.id).toBe(STEEL)
    expect(nextGoal([])).toBeUndefined()
  })
  it('gives every milestone a cost that can be planned', () => {
    for (const m of Object.values(milestones)) {
      const { targets, plan, error } = productionFor(m.cost, 60, INITIAL)
      expect(error).toBeUndefined()
      expect(Object.keys(targets)).toEqual(Object.keys(m.cost))
      expect(plan!.count).toBeGreaterThan(0)
    }
  })
  it('opens a valid plan that finishes in time', () => {
    const rate = rateFor(1000, 60)
    expect(rate).toBe(16.67)
    const p = goalProject('Basic Steel Production', 'Desc_Wire_C', rate, { ...INITIAL, belt: 2 })
    expect(readProject(p)).toMatchObject({ product: 'Desc_Wire_C', rate, belt: 2 })
    expect(plan(p).possible * 60).toBeGreaterThanOrEqual(1000)
    expect(rateFor(1, 10000)).toBe(0.01)
  })
  it('waits for the slowest part and says when one is not being made', () => {
    expect(finishTime({ a: 100, b: 30 }, { a: 50, b: 1 })).toBe(30)
    expect(finishTime({ a: 100, b: 30 }, { a: 50 })).toBeUndefined()
    expect([duration(0.4), duration(59.2), duration(60), duration(125)]).toEqual([
      'under a minute',
      '1 h',
      '1 h',
      '2 h 5 min',
    ])
  })
  it('reads live goals and adds up machine output', () => {
    const [goal, ...rest] = liveGoals(
      parseMilestones([
        {
          ClassName: STEEL,
          Name: 'Basic Steel Production',
          TechTier: 3,
          Purchased: false,
          LockedPhase: true,
          Cost: [
            { ClassName: 'Desc_Wire_C', Name: 'Wire', Amount: 5, RemainingCost: 40, TotalCost: 1000 },
          ],
        },
        { ClassName: 'Schematic_1-1_C', TechTier: 1, Purchased: true },
      ])!,
    )
    expect(rest).toEqual([])
    expect(goal).toMatchObject({ id: STEEL, need: { Desc_Wire_C: 40 } })
    expect(goal.reason).not.toBe('')
    const machine = (ID: string, CurrentProd: number) => ({
      ID,
      ClassName: 'Build_ConstructorMk1_C',
      production: [{ ClassName: 'Desc_Wire_C', CurrentProd, MaxProd: 30 }],
    })
    expect(liveMachine(machine('a', 30)).item).toBe('Desc_Wire_C')
    expect(outputRates(parseLive([machine('a', 30), machine('b', 12)], []))).toEqual({ Desc_Wire_C: 42 })
  })
})
// Point BELTLINE_PAID_SAVE at a copy of a save with a partly paid milestone.
const sample = process.env.BELTLINE_PAID_SAVE
describe.skipIf(!sample)('a real save', () => {
  it('reads the selected milestone and what was handed in', async () => {
    const { progress } = readInventory(await readFile(sample!))
    const [id, paid] = Object.entries(progress.paid!)[0]
    const full = milestones[id].cost
    for (const [item, n] of Object.entries(paid)) expect(n).toBeLessThanOrEqual(full[item])
    expect(progress.active).toBeDefined()
    console.log(
      id,
      paid,
      saveGoals(readInventory(await readFile(sample!))).find((g) => g.id === id),
    )
  }, 60000)
})
