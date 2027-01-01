import { expect, it, vi } from 'vitest'
import { stepBatches, requestRows } from '../src/core/nativeRows'
import { plan } from '../src/core/plan'
import { INITIAL } from '../src/core/project'

// The app carries the blueprint library with it, where the server reads it from disk.
it('makes the same blueprint files inside the app as on the server', async () => {
  const request = requestRows(stepBatches(plan(INITIAL).steps), 2)
  const build = async () => {
    const { buildRows } = await import('../scripts/native')
    const { rows, skipped } = await buildRows(request)
    return { skipped, rows: rows.map(({ main, config, ...r }) => ({ ...r, main: main.length, config })) }
  }
  const server = await build()
  vi.resetModules()
  await import('../src/desktop/kit')
  expect(server.rows.length).toBeGreaterThan(0)
  expect(await build()).toEqual(server)
})
