import { expect, test, type Page } from '@playwright/test'
import { lessons } from '../../src/builder/lessons'
import { solutions } from '../builder-solutions'
import { shelf } from '../factory-lines'

// The builder's floor is SVG, so these checks do not need the 3D view.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('beltline.view', 'guide'))
})
const open = async (page: Page) => {
  await page.goto('/')
  await page.getByLabel('Design tools').getByRole('button', { name: 'Blueprint builder' }).click()
  await expect(page.getByRole('heading', { name: 'Learn by building' })).toBeVisible()
}
const middle = async (page: Page, selector: string) => {
  const box = (await page.locator(selector).boundingBox())!
  return [box.x + box.width / 2, box.y + box.height / 2] as const
}
const drag = async (page: Page, from: readonly [number, number], to: readonly [number, number]) => {
  await page.mouse.move(...from)
  await page.mouse.down()
  await page.mouse.move((from[0] + to[0]) / 2, from[1] + 6, { steps: 3 })
  await page.mouse.move(...to, { steps: 4 })
  await page.mouse.up()
}

test('builds the first lesson by hand and keeps it after a reload', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: /First ingots/ }).click()
  const tool = page
    .getByRole('complementary', { name: 'Parts' })
    .getByRole('button', { name: /Smelter/ })
  const box = (await tool.boundingBox())!
  await drag(page, [box.x + 20, box.y + 20], await middle(page, '.bp-base'))
  await expect(page.locator('[data-part]')).toHaveCount(3)
  await drag(
    page,
    await middle(page, '[data-port="in:0"] .dot'),
    await middle(page, '[data-port="p1:0"] .dot'),
  )
  await drag(
    page,
    await middle(page, '[data-port="p1:1"] .dot'),
    await middle(page, '[data-port="out:0"] .dot'),
  )
  await expect(page.getByRole('button', { name: 'Next lesson' })).toBeVisible()
  await expect(page.locator('.bp-belt')).toHaveCount(2)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('.bp-belt')).toHaveCount(1)
  await page.getByRole('button', { name: 'Redo' }).click()
  await expect(page.locator('.bp-belt')).toHaveCount(2)
  await page.reload()
  await page.getByLabel('Design tools').getByRole('button', { name: 'Blueprint builder' }).click()
  await expect(page.getByRole('img', { name: '3 of 3 stars' })).toBeVisible()
})

test('sends a finished blueprint to the chosen session', async ({ page }) => {
  const board = solutions(lessons[4])
  await page.addInitScript(
    (value) => localStorage.setItem('beltline.designs.v1', value),
    JSON.stringify({ designs: [{ id: 'a', board, edited: 1 }], stars: {} }),
  )
  let sent: { action?: string } & Record<string, unknown> = {}
  await page.route('**/__beltline/design', async (route) => {
    if (route.request().method() === 'GET') return route.continue()
    sent = { ...route.request().headers(), ...route.request().postDataJSON() }
    await route.abort()
  })
  await open(page)
  await page.locator('.bp-saved button').first().click()
  await expect(page.getByText('Everything flows.')).toBeVisible()
  await page.getByRole('button', { name: 'Use this blueprint' }).click()
  await expect(page.getByRole('dialog')).toContainText('Materials to place it')
  await page.getByRole('button', { name: 'Blueprint files' }).click()
  await expect.poll(() => sent['x-beltline-local']).toBe('build-design')
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible()
})

test('joins two blueprints into one factory and keeps it', async ({ page }) => {
  await page.addInitScript(
    (value) => localStorage.setItem('beltline.designs.v1', value),
    JSON.stringify({
      designs: Object.entries(shelf).map(([id, board]) => ({ id, board, edited: 1 })),
      stars: {},
    }),
  )
  await open(page)
  await page.getByRole('button', { name: 'Join blueprints' }).click()
  const list = page.getByRole('complementary', { name: 'Your blueprints' })
  const status = page.getByRole('complementary', { name: 'Factory status' })
  await list.getByRole('button', { name: /Ingots/ }).click()
  await list.getByRole('button', { name: /Plates/ }).click()
  await expect(page.locator('[data-block]')).toHaveCount(2)
  await drag(
    page,
    await middle(page, '[data-gate="k1/out"] .dot'),
    await middle(page, '[data-gate="k2/in"] .dot'),
  )
  await page.keyboard.press('Escape')
  await expect(status).toContainText('Everything connected flows.')
  await expect(status).toContainText('Iron Plate20/min')
  // Dragging a blueprint takes its belt along.
  const from = await middle(page, '[data-block="k2"] .base')
  await drag(page, [from[0] + 30, from[1] + 30], [from[0] + 60, from[1] + 90])
  await page.keyboard.press('Escape')
  await expect(status).toContainText('Everything connected flows.')
  await status.getByRole('button', { name: 'Build this factory' }).click()
  const dialog = page.getByRole('dialog', { name: 'Build this factory' })
  await expect(dialog).toContainText('Ready to build. Bring in 30 Iron Ore per minute.')
  await dialog.getByRole('checkbox', { name: /Place Ingots/ }).click()
  await expect(dialog.getByRole('checkbox', { name: /Place Ingots/ })).toBeChecked()
  await expect(dialog).toContainText('Connect Ingots to Plates')
  await page.keyboard.press('Escape')
  await page.reload()
  await page.getByLabel('Design tools').getByRole('button', { name: 'Blueprint builder' }).click()
  await page.getByRole('button', { name: /My factory.*2 blueprints/ }).click()
  await expect(page.locator('[data-block]')).toHaveCount(2)
  // A blueprint in use cannot be removed from the shelf by accident.
  await page.getByRole('button', { name: 'All blueprints and lessons' }).click()
  await page.getByRole('button', { name: 'Remove Ingots' }).click()
  await page.getByRole('button', { name: 'Remove for good' }).click()
  await expect(page.getByRole('status')).toContainText('Ingots is part of My factory')
})

test('takes the guided tour through every page and into a lesson', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Help and game icons' }).click()
  await page.getByRole('button', { name: 'Take the tour' }).click()
  const tour = page.getByRole('dialog', { name: 'Guided tour' })
  for (let i = 1; i < 9; i++) {
    await expect(tour).toContainText(`${i} of 9`)
    await tour.getByRole('button', { name: 'Next' }).click()
  }
  await tour.getByRole('button', { name: 'Build something' }).click()
  await expect(tour).toBeHidden()
  await expect(page.getByText('Turn 30 iron ore into 30 ingots per minute.')).toBeVisible()
})
