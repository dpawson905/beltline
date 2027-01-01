import { describe, expect, it } from 'vitest'
import { areasOf, plantText } from '../src/builder/plants'
import type { Work } from '../src/builder/live'

describe('plants in the way', () => {
  const work = (steps: unknown[]) => ({ steps, byHand: [], speeds: [] }) as unknown as Work
  it('covers every floor and every lane of a road, and nothing else', () => {
    const at = { x: 4, y: 12, z: 5 }
    const areas = areasOf(
      work([
        { tool: 'build', at, type: 'Build_Foundation_8x1_01_C' },
        { tool: 'build', at, type: 'Build_SmelterMk1_C' },
        {
          tool: 'build_road',
          input: {
            width: 2,
            points: [
              { x: 0, y: 0, z: 3 },
              { x: 0, y: 8, z: 5 },
            ],
          },
        },
      ]),
    )
    expect(areas).toEqual([
      { x: 4, y: 12, low: 3, high: 13, half: 4 },
      { x: 4, y: 4, low: 2, high: 12, half: 4 },
      { x: -4, y: 4, low: 2, high: 12, half: 4 },
    ])
  })
  it('says what it will clear', () => {
    expect(plantText({ trees: 1, others: 0 })).toBe('1 plant')
    expect(plantText({ trees: 3, others: 12 })).toBe('15 plants')
  })
})
