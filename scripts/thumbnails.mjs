// Build previews of our own models. Run after changing geometry or the catalog.
import { chromium } from 'playwright'
import { chromiumOptions } from './chromium.ts'
import { createServer } from 'vite'
import { mkdir, writeFile } from 'node:fs/promises'
const server = await createServer({
  // Keep the thumbnail bundler separate from a running planner.
  cacheDir: 'node_modules/.vite-thumbnails',
  server: { host: '127.0.0.1', port: 0 },
  appType: 'custom',
  plugins: [
    {
      name: 'preview',
      configureServer(vite) {
        vite.middlewares.use('/preview', (_, res) => {
          res.setHeader('Content-Type', 'text/html')
          res.end('<!doctype html><title>Render models</title>')
        })
      },
    },
  ],
})
await server.listen()
let browser
try {
  browser = await chromium.launch({ ...chromiumOptions(), args: ['--enable-unsafe-swiftshader'] })
  const page = await browser.newPage()
  page.on('pageerror', (e) => console.error(e))
  await page.goto(server.resolvedUrls.local[0] + 'preview')
  const files = await page.evaluate(async () => (await import('/scripts/render-icons.ts')).render())
  const map = {}
  await mkdir('public/models', { recursive: true })
  for (const [id, data] of Object.entries(files)) {
    if (!data.startsWith('data:')) map[id] = data
    else await writeFile('public/models/' + id + '.webp', Buffer.from(data.split(',')[1], 'base64'))
  }
  await writeFile('src/core/thumbnails.json', JSON.stringify(map, null, 2) + '\n')
  console.log('Rendered', Object.keys(files).length - Object.keys(map).length, 'distinct thumbnails.')
} finally {
  await browser?.close()
  await server.close()
}
