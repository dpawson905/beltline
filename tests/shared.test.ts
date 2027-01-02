import { expect, it } from 'vitest'
import { sampleWorld } from '../src/world/sample'
import { readShared } from '../src/world/shared'

it('shows a whole world from a friend and refuses a broken one', () => {
  const sent = () => JSON.parse(JSON.stringify({ ...sampleWorld(), source: 'save' }))
  expect(readShared(sent(), 'Ann').shared).toBe('Ann')
  const breaks: ((w: ReturnType<typeof sent>) => void)[] = [
    (w) => delete w.places,
    (w) => (w.places[0].at = [1, 2]),
    (w) => (w.places[0].kind = 'other'),
    (w) => (w.places[0].label = { html: 'x' }),
    (w) => (w.paths[0].points[0][1] = 'x'),
    (w) => w.links.push(['a']),
    (w) => (w.source = 'blueprint'),
    (w) => (w.wires = [{ id: 'a' }]),
  ]
  for (const act of breaks) {
    const w = sent()
    act(w)
    expect(() => readShared(w, 'Ann')).toThrow()
  }
  for (const v of [null, 5, [], 'x']) expect(() => readShared(v, 'Ann')).toThrow()
})
