import { expect, test } from '@playwright/test'
import { build } from 'vite'
import type shadowScene from './shadowScene'

// Build a test-only scene in memory. No test hooks or sample geometry ship in the app.
test('adding a smelter to the roof leaves the empty lower floor pixel-identical', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  const result = await build({
    configFile: false,
    logLevel: 'error',
    publicDir: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      minify: false,
      lib: { entry: 'tests/e2e/shadowScene.ts', formats: ['iife'], name: 'shadowScene' },
    },
  })
  const bundle = Array.isArray(result) ? result[0] : result
  if (!('output' in bundle)) throw Error('Missing shadow test bundle')
  await page.route('**/shadow-test.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Deck shadows</title>',
    }),
  )
  await page.goto('/shadow-test.html')
  await page.addScriptTag({ content: bundle.output[0].code })
  expect(errors).toEqual([])
  for (const native of process.env.BELTLINE_TEST_ATLAS ? [false, true] : [false]) {
    const results = await page.evaluate(
      (withArt) => (globalThis as unknown as { shadowScene: typeof shadowScene }).shadowScene(withArt),
      native,
    )
    expect(results).toHaveLength(2)
    for (const [index, frame] of results.entries()) {
      const label = (native ? 'local' : 'fallback') + ' · ' + (index ? 'dark' : 'light')
      // Both positive controls are important. An empty canvas cannot pass.
      expect(frame.roof[0], label).toBeGreaterThan(500)
      expect(frame.ground[2], label).toBeGreaterThan(500)
      expect(frame.roof[2], label).toBe(0)
      expect(frame.ground[0], label).toBe(0)
    }
  }
  expect(errors).toEqual([])
})
