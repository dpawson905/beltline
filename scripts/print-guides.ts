import { chromium } from '@playwright/test'
import { chromiumOptions } from './chromium'

// Use the same buttons and styles as the offline guide. Keep printing an
// optional build step so ordinary exports need no browser installation.
const plans = [
  ['split', 'hand', 'split', '01-iron-split', 3],
  ['upgrade', 'hand', 'upgrade', '02-keep-three-smelters', 4],
  ['compact', 'hand', 'compact', '03-share-smelters', 4],
  ['split', 'tower', 'starter', '04-starter-tower', 4],
  ['upgrade', 'tower', 'dedicated', '05-dedicated-tower', 4],
  ['compact', 'tower', 'balanced', '06-balanced-tower', 4],
  ['compact', 'tower', 'manifold', '07-manifold-tower', 4],
  ['split', 'pad', 'split4', '08-iron-split-4x4', 5],
  ['upgrade', 'pad', 'upgrade4', '09-keep-three-4x4', 4],
  ['compact', 'pad', 'plates4', '10-reinforced-4x4', 4],
] as const

export async function printGuides(html: string) {
  const browser = await chromium.launch(chromiumOptions())
  try {
    const page = await browser.newPage({ colorScheme: 'light', viewport: { width: 1400, height: 968 } })
    await page.setContent(html)
    const files = new Map<string, Uint8Array>()
    for (const [tab, way, stage, file, pages] of plans) {
      await page.locator('[data-way="' + way + '"]').click()
      await page.locator('[data-id="' + tab + '"]').click()
      if (stage === 'balanced' || stage === 'manifold')
        await page.locator('[data-version="' + stage + '"]').click()
      const active = page.locator('article:visible')
      if ((await active.getAttribute('data-stage')) !== stage)
        throw new Error('Unexpected selection for ' + file)
      const pdf = await page.pdf({ landscape: true, preferCSSPageSize: true, printBackground: true })
      const count = pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length
      if (count !== pages)
        throw new Error('Expected ' + pages + ' pages for ' + file + ' but found ' + count)
      files.set(file + '.pdf', pdf)
    }
    return files
  } finally {
    await browser.close()
  }
}
