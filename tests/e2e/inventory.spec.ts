import { test, expect } from '@playwright/test'

const id = '00000000-0000-4000-8000-000000000001'
test('inventory lists unlocked items only and saves chosen amounts as a new file', async ({
  page: p,
}) => {
  let sent: unknown
  await p.addInitScript(() => localStorage.setItem('beltline.art', 'off'))
  await p.route('**/__beltline/saves', (r) =>
    r.fulfill({ json: [{ id, name: 'World_autosave_1.sav', time: 1e12, bytes: 5e6 }] }),
  )
  await p.route(`**/__beltline/saves/${id}/inventory`, async (r) => {
    if (r.request().method() === 'POST') {
      expect(r.request().headers()['x-beltline-local']).toBe('write-inventory')
      sent = r.request().postDataJSON()
      await r.fulfill({ json: { filename: 'World_inventory_20261231-101500.sav' } })
    } else
      await r.fulfill({
        json: {
          session: 'World',
          progress: { done: ['Schematic_1-1_C'], maxTier: 4 },
          unlocked: ['Desc_IronPlate_C', 'Desc_WAT2_C'],
          players: [
            {
              id: 'Char_Player_C_1',
              name: 'Pioneer',
              slots: [
                { id: 'Desc_WAT2_C', count: 3 },
                { id: 'BP_EquipmentDescriptorJetPack_C', count: 1, fixed: true },
                { id: '', count: 0 },
              ],
            },
          ],
        },
      })
  })
  await p.addInitScript(() => sessionStorage.setItem('beltline.view', 'planner'))
  await p.goto('/')
  await p.getByRole('button', { name: 'My inventory', exact: true }).click()
  await p.getByRole('button', { name: /World_autosave_1/ }).click()
  await expect(p.locator('.item-row:not(.table-head)')).toHaveCount(2)
  await expect(p.getByRole('button', { name: 'Save as new file' })).toBeDisabled()
  await p.getByLabel('Find an item').fill('somersloop')
  await expect(p.locator('.inventory-editor')).toContainText('No unlocked item matches')
  await p.getByLabel('Find an item').fill('mercer')
  const amount = p.getByLabel('Mercer Sphere amount')
  await amount.fill('101')
  await amount.press('Enter')
  await expect(p.getByRole('alert')).toContainText('Not enough room for 1 more Mercer Sphere')
  await expect(p.getByRole('button', { name: 'Save as new file' })).toBeDisabled()
  await amount.fill('13')
  await p.getByRole('button', { name: 'Milestones', exact: true }).click()
  await expect(p.getByRole('checkbox', { name: 'Oil Processing' })).toHaveCount(0)
  await expect(p.getByRole('checkbox', { name: 'Base Building' })).toHaveCount(0)
  await p.getByRole('checkbox', { name: 'Basic Steel Production' }).click()
  await p.getByRole('button', { name: 'Items', exact: true }).click()
  await p.getByLabel('Find an item').fill('steel ingot')
  await expect(p.getByLabel('Steel Ingot amount')).toBeVisible()
  await p.getByRole('button', { name: 'Save as new file' }).click()
  await expect(p.locator('.saved-note')).toContainText('World_inventory_20261231-101500.sav')
  expect(sent).toEqual({
    player: 'Char_Player_C_1',
    changes: { Desc_WAT2_C: 13 },
    milestones: ['Schematic_3-4_C'],
  })
})
