import { describe, it, expect } from 'vitest'
import { connectionPreview, stackPreview } from '../src/core/connectionPreview'
import { decodeProposal, encodeProposal, connectionLink, stackLink } from '../src/core/share'
import { examplePlan, handPlans } from '../src/core/examples'

describe('preview all floors before saving a new plan', () => {
  it('uses the intended hand drawing for every kit including a paste of a full plan link', () => {
    for (const kit of handPlans) {
      const link = stackLink('#kit=' + kit.id)
      const data = decodeProposal(link)
      expect(data.preview).toBe('stack')
      const scene = stackPreview(data)!
      expect(scene.route.decks).toHaveLength(kit.floors)
      expect(scene.floor).toBe(0)
      expect(scene.notice).toBe('')
      const fromAI = decodeProposal(
        stackLink('#plan=' + encodeProposal(data.project, undefined, data.view)),
      )
      expect(stackPreview(fromAI)?.route).toEqual(scene.route)
    }
  })
  it('preserves the supply limit and lift selection when going from a 3-floor to a 5-floor kit', () => {
    const link = stackLink('#kit=plates4&rate=6')
    const preview = stackPreview(decodeProposal(link))!
    expect(preview.notice).toContain('12 more Iron Ore')
    expect(preview.route.lifts).toHaveLength(11)
    expect(preview.network).toHaveLength(24)
    expect(preview.network.flatMap((p) => p.issues)).toEqual([])
    const part = connectionPreview(decodeProposal(connectionLink(link, 'L2', 4)))!
    expect(part.floor).toBe(4)
    expect(part.target.from).toBe(5)
    expect(part.route).toEqual(preview.route)
    expect(stackPreview(decodeProposal('#kit=plates4'))?.route.tiles).toBe(42)
  })
  it('rejects unrelated rates and conflicting preview types', () => {
    for (const value of [
      '#kit=split4&rate=6',
      '#kit=plates4&rate=11',
      '#kit=plates4&rate=0',
      '#kit=plates4&rate=6.5',
      '#kit=plates4&part=M3&view=stack',
      '#kit=plates4&view=stack&part=M3',
    ])
      expect(() => decodeProposal(value)).toThrow()
    const placement = encodeProposal(examplePlan('plates4'), { tier: 1, gap: 1 })
    expect(() => decodeProposal(stackLink('#plan=' + placement))).toThrow()
  })
})

describe('preview a connection from the planner, guide or MCP', () => {
  it('opens the correct drawing number, direction, material, and deck from both kit types', () => {
    const splitter = connectionPreview(decodeProposal('http://127.0.0.1:5173/#kit=split4&part=s1'))!
    expect(splitter.floor).toBe(4)
    expect(splitter.target).toMatchObject({ key: 'S1', kind: 'splitter', rate: 60 })
    expect(splitter.target.outputs.map((l) => l.rate)).toEqual([20, 20, 20])
    const merger = connectionPreview(decodeProposal('#kit=plates4&part=M3'))!
    expect(merger.floor).toBe(1)
    expect(merger.target).toMatchObject({ id: 'screws', kind: 'merger', rate: 60 })
    expect(merger.target.inputs.map((l) => l.rate)).toEqual([30, 30])
    const bridge = connectionPreview(decodeProposal('#kit=plates4&part=L6'))!
    expect(bridge.target).toMatchObject({ id: 'bridge-up', from: 1, to: 1, end: 5 })
  })
  it('selects either lift end or a pass-through on a private plan link', () => {
    const p = examplePlan('split4')
    p.notes = 'Private'
    p.guide!.done = ['1']
    p.guide!.nodeId = 'local-node'
    const address = '#plan=' + encodeProposal(p, undefined, 'guide')
    for (const floor of [1, 2, 3, 4]) {
      const proposal = decodeProposal(connectionLink(address, 'L1', floor))
      const preview = connectionPreview(proposal)!
      expect(preview.target).toMatchObject({ key: 'L1', from: 1, to: 4 })
      expect(preview.floor).toBe(floor)
      expect(proposal.project.guide?.nodeId).toBeUndefined()
      expect(proposal.project.guide?.done).toEqual([])
      expect(proposal.project.notes).toBe('')
    }
    expect(p.notes).toBe('Private')
    expect(p.guide?.done).toEqual(['1'])
  })
  it('keeps older links usable and fails clearly for unknown parts and unrelated floors', () => {
    expect(decodeProposal('#kit=split4').focus).toBeUndefined()
    for (const id of ['M999', 'S1&floor=2', 'L1&floor=5'])
      expect(connectionPreview(decodeProposal('#kit=split4&part=' + id))).toBeUndefined()
    for (const id of ['X1', 'S0', 'L-1', 'M3&floor=0', 'S1&floor=2&floor=3', 'M1?x'])
      expect(() => decodeProposal('#kit=split4&part=' + id)).toThrow()
    expect(() => connectionLink('#kit=plates4', 'S1&floor=3')).toThrow()
    expect(() => connectionLink('#kit=plates4', 'L1', -1)).toThrow()
    expect(decodeProposal(encodeProposal(examplePlan('plates4'))).view).toBe('planner')
  })
})
