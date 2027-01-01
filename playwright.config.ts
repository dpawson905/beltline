import { defineConfig } from '@playwright/test'
import { chromiumOptions } from './scripts/chromium'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// Give each parallel shard its own port. See README.
const port = Number(process.env.BELTLINE_E2E_PORT) || 4173
const baseURL = 'http://127.0.0.1:' + port
const library = (process.env.BELTLINE_E2E_TMP ??= mkdtempSync(join(tmpdir(), 'beltline-e2e-')))
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 95_000,
  workers: 1,
  reporter: 'list',
  expect: { timeout: 15_000 },
  globalTeardown: './tests/e2e/teardown.ts',
  use: {
    baseURL,
    viewport: { width: 1568, height: 1003 },
    acceptDownloads: true,
    reducedMotion: 'reduce',
    launchOptions: { ...chromiumOptions(), args: ['--enable-unsafe-swiftshader'] },
    screenshot: 'only-on-failure',
    actionTimeout: 20_000,
  },
  webServer: {
    command: `npm run preview -- --port ${port} --strictPort${process.env.BELTLINE_E2E_PORT ? ' --bypass-lock' : ''}`,
    url: baseURL,
    reuseExistingServer: false,
    env: {
      BELTLINE_SAVES: process.env.BELTLINE_FIXTURES || 'off',
      BELTLINE_LIBRARY: library,
      BELTLINE_MAP: process.env.BELTLINE_MAP || 'off',
    },
    timeout: 30_000,
  },
})
