import { globSync } from 'node:fs'
import { expect, it } from 'vitest'

it('has no files that Windows and Mac would take for the same one', () => {
  // An import leaves the ending out, so Floors.tsx and floors.ts clash too.
  const seen = new Map<string, string>()
  const clashes: string[][] = []
  for (const file of globSync('{src,tests,scripts,mcp}/**/*.{ts,tsx,css,mjs}')) {
    const name = file.toLowerCase().replace(/\.tsx?$/, '')
    if (seen.has(name)) clashes.push([seen.get(name)!, file])
    seen.set(name, file)
  }
  expect(seen.size).toBeGreaterThan(100)
  expect(clashes).toEqual([])
})
