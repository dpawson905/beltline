import { expect, test } from '@playwright/test'

test('names a square, adds a mark and keeps both after a reload', async ({ page }) => {
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.locator('nav button', { hasText: 'World' }).first().click()
    await button('Plan the map in squares').click()
  }
  await open()
  const map = (await page.locator('.world-canvas').boundingBox())!
  const click = (x: number, y: number) => page.mouse.click(map.x + map.width * x, map.y + map.height * y)
  const panel = page.getByRole('complementary', { name: 'Plan the map' })
  await click(0.7, 0.5)
  await panel.getByLabel('Name').fill('Steel')
  await panel.getByLabel('Who builds here').fill('Sam')
  await button('Green').click()
  await button('Back to the list').click()
  await button('Add a mark').click()
  await click(0.8, 0.7)
  await panel.getByLabel('Name').fill('Water')
  await panel.getByLabel('Who builds here').fill('sam')
  await expect(button('Green')).toHaveAttribute('aria-pressed', 'true')
  await button('Remove mark').click()
  await button('Undo').click()
  await expect(panel.getByRole('listitem')).toHaveCount(2)
  await page.reload()
  await open()
  await expect(panel.getByRole('listitem')).toHaveText([/[A-J]\d+SteelSam/, /Watersam/])
})
