import { describe, expect, it } from 'vitest'
import { ALL, SIDE, colorFor, cornerOf, peopleOf, readBoard, squareAt } from '../src/world/board'

describe('planning squares', () => {
  it('covers the whole world, and every square knows its own corner', () => {
    expect(ALL).toHaveLength(100)
    for (const id of ALL) {
      const { x, y } = cornerOf(id)!
      expect(squareAt({ x, y })).toBe(id)
      expect(squareAt({ x: x + SIDE - 0.1, y: y + SIDE - 0.1 })).toBe(id)
      // On a thick line of the map's grid.
      expect(Math.abs((x + 4) % 80)).toBe(0)
      expect(Math.abs((y + 4) % 80)).toBe(0)
    }
    for (const x of [-3247, 4253]) for (const y of [-3750, 3750]) expect(squareAt({ x, y })).toBeTruthy()
    expect(squareAt({ x: 9000, y: 0 })).toBeUndefined()
    for (const id of ['K1', 'A11', 'A0', '', 'B04', '__proto__']) expect(cornerOf(id)).toBeUndefined()
  })
  it('keeps only what makes sense', () => {
    const board = readBoard({
      squares: { B4: { name: 'x'.repeat(99), who: 7, color: 'pink' }, Z9: { name: 'no' }, C1: null },
      marks: [
        { id: 'a', x: 1, y: 2, name: 'Water', color: 'blue' },
        { id: 'a', x: 3, y: 4 },
        { id: 'b', x: 'no', y: 4 },
      ],
    })
    expect(board.squares).toEqual({ B4: { name: 'x'.repeat(40), who: '', note: '', color: 'orange' } })
    expect(board.marks).toEqual([
      { id: 'a', x: 1, y: 2, name: 'Water', who: '', note: '', color: 'blue' },
    ])
    for (const v of [null, 5, [], { marks: {}, squares: 'x' }])
      expect(readBoard(v)).toEqual({ squares: {}, marks: [] })
  })
  it('remembers who has which color', () => {
    const board = readBoard({
      squares: { B4: { who: 'Sam', color: 'green' } },
      marks: [{ id: 'a', x: 0, y: 0, who: 'Darrell', color: 'blue' }],
    })
    expect(peopleOf(board)).toEqual(['Darrell', 'Sam'])
    expect(colorFor(board, ' sam ')).toBe('green')
    expect(colorFor(board, '')).toBeUndefined()
  })
})
