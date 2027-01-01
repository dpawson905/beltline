import { test, expect } from '@playwright/test'

const id = '00000000-0000-4000-8000-000000000002'
const name = 'World.sav'
test('a plan is checked against a save and missing parts go to My inventory', async ({ page: p }) => {
  let sent: { changes: Record<string, number> } | undefined
  await p.addInitScript(() => localStorage.setItem('beltline.art', 'off'))
  await p.route('**/__beltline/saves', (r) =>
    r.fulfill({ json: [{ id, name, time: 1e12, bytes: 5e6 }] }),
  )
  await p.route(`**/__beltline/saves/${id}/inventory`, async (r) => {
    if (r.request().method() === 'POST') {
      sent = r.request().postDataJSON()
      await r.fulfill({ json: { filename: 'World_inventory.sav' } })
    } else
      await r.fulfill({
        json: {
          session: 'World',
          progress: { done: [], maxTier: 4 },
          unlocked: ['Desc_IronPlate_C', 'Desc_IronPlateReinforced_C'],
          storage: { Desc_Cable_C: 100000 },
          depot: { Desc_IronRod_C: 100000 },
          players: [
            {
              id: 'P1',
              name: 'Pioneer',
              slots: [
                { id: 'Desc_IronPlateReinforced_C', count: 1 },
                ...Array.from({ length: 20 }, () => ({ id: '', count: 0 })),
              ],
            },
          ],
        },
      })
  })
  await p.addInitScript(() => sessionStorage.setItem('beltline.view', 'planner'))
  await p.goto('/')
  await p.getByRole('button', { name: 'Build list', exact: true }).click()
  await p.getByRole('button', { name: 'Can I build this?' }).click()
  const dialog = p.getByRole('dialog')
  const row = (part: string) => dialog.getByRole('row').filter({ hasText: part })
  await expect(dialog.locator('.build-verdict')).toContainText('Not yet')
  await expect(row('Iron Rod')).toContainText('Ready')
  await expect(row('Cable')).toContainText('Collect')
  await expect(dialog).toContainText('Craft Portable Miner × 1')
  const text = await row('Reinforced Iron Plate').innerText()
  const missing = Number(/Missing ([\d,]+)/.exec(text)![1].replaceAll(',', ''))
  expect(missing).toBeGreaterThan(0)
  await dialog.getByRole('button', { name: 'Add missing in My inventory' }).click()
  await p.getByRole('button', { name: 'Add to Pioneer' }).click()
  await expect(p.locator('.saved-note')).toContainText('Not unlocked in this save')
  await expect(p.getByLabel('Reinforced Iron Plate amount')).toHaveValue(String(missing + 1))
  await p.getByRole('button', { name: 'Save as new file' }).click()
  await expect(p.locator('.saved-note')).toContainText('World_inventory.sav')
  expect(sent!.changes.Desc_IronPlateReinforced_C).toBe(missing + 1)
})

test('a stacked plan is checked against the live game, including its floors', async ({ page: p }) => {
  await p.addInitScript(() => localStorage.setItem('beltline.art', 'off'))
  await p.route('http://127.0.0.1:19532/**', async (r) => {
    const path = new URL(r.request().url()).pathname
    const json =
      path === '/getPlayer'
        ? [
            {
              ID: 'a',
              Name: 'Ada',
              Inventory: [
                { ClassName: 'BP_ItemDescriptorPortableMiner_C', Name: 'Portable Miner', Amount: 2 },
              ],
            },
          ]
        : path === '/getWorldInv'
          ? [{ ClassName: 'Desc_Cement_C', Name: 'Concrete', Amount: 50 }]
          : path === '/getCloudInv'
            ? [{ ClassName: 'Desc_Cable_C', Name: 'Cable', Amount: 1000 }]
            : []
    await r.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await p.addInitScript(() => sessionStorage.setItem('beltline.view', 'planner'))
  await p.goto('/')
  await p.getByRole('button', { name: 'Stacked', exact: true }).click()
  await p.getByRole('button', { name: 'Live monitor', exact: true }).click()
  await p.getByLabel('FRM server').fill('http://127.0.0.1:19532')
  await p.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(p.getByRole('button', { name: 'Disconnect' })).toBeVisible()
  await p.getByRole('button', { name: 'Design', exact: true }).click()
  await p.getByRole('button', { name: 'Build list', exact: true }).click()
  await p.getByRole('button', { name: 'Can I build this?' }).click()
  const dialog = p.getByRole('dialog')
  const row = (part: string) => dialog.getByRole('row').filter({ hasText: part })
  await expect(dialog.getByLabel('Check against')).toHaveValue('live')
  await expect(row('Portable Miner')).toContainText('Ready')
  await expect(row('Cable')).toContainText('Ready')
  await expect(row('Steel Beam')).toContainText('Missing')
  await expect(row('Concrete')).toContainText('Missing')
  await dialog.getByRole('switch', { name: /Include floors/ }).click()
  await expect(row('Steel Beam')).toHaveCount(0)
  await expect(row('Concrete')).toContainText('Collect 10')
})
