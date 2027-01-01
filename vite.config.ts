import { localBlueprints } from './scripts/local-blueprints.ts'
import { localDesigns } from './scripts/local-designs.ts'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { localSaves } from './scripts/local-saves.ts'
import { localMap } from './scripts/local-map.ts'
import { localArt } from './scripts/local-art.ts'

// The blueprint library expects files on disk. Inside the app they come bundled.
const bundledFiles = (): Plugin => ({
  name: 'beltline-bundled-files',
  enforce: 'pre',
  resolveId(source, importer) {
    if (/^node:(fs|path|url)$/.test(source) && importer?.includes('/satisfactory-blueprints/src/'))
      return fileURLToPath(new URL('./src/desktop/files.ts', import.meta.url))
  },
})

export default defineConfig({
  plugins: [
    bundledFiles(),
    localArt(),
    localMap(),
    localSaves(),
    localBlueprints(),
    localDesigns(),
    react(),
  ],
  server: {
    // Building the desktop app writes thousands of files there.
    watch: { ignored: ['**/src-tauri/**'] },
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        '**/.beltline/**',
        '**/*.sav',
        '**/*.sbp',
        '**/*.sbpcfg',
        '**/exports/**',
        '**/*.beltline.json',
        '**/.codex/**',
        '**/.mcp.json',
      ],
    },
  },
  base: './',
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three-core', test: /three[\\/]build[\\/]three\.core\.js/ },
            { name: 'three-webgl', test: /three[\\/]build[\\/]three\.module\.js/ },
          ],
        },
      },
    },
  },
  worker: { format: 'es', plugins: () => [bundledFiles()] },
  optimizeDeps: { exclude: ['satisfactory-blueprints'] },
  test: { include: ['tests/**/*.test.ts'] },
})
