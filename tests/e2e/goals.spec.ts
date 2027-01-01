import { test, expect } from '@playwright/test'

const id = '00000000-0000-4000-8000-000000000003'
test('a milestone shows missing parts and opens a plan for one', async ({ page: p }) => {
  await p.addInitScript(() => localStorage.setItem('beltline.art', 'off'))
  await p.route('**/__beltline/saves', (r) =>
    r.fulfill({ json: [{ id, name: 'World.sav', time: 1e12, bytes: 5e6 }] }),
  )
  await p.route(`**/__beltline/saves/${id}/inventory`, (r) =>
    r.fulfill({
      json: {
        session: 'World',
        progress: {
          done: ['Schematic_1-1_C'],
          maxTier: 4,
          active: 'Schematic_3-4_C',
          paid: { 'Schematic_3-4_C': { Desc_Rotor_C: 150 } },
        },
        unlocked: ['Desc_Wire_C'],
        storage: { Desc_Cement_C: 9000 },
        depot: { Desc_ModularFrame_C: 50 },
        players: [{ id: 'P1', name: 'Pioneer', slots: [{ id: 'Desc_Wire_C', count: 400 }] }],
      },
    }),
  )
  await p.addInitScript(() => sessionStorage.setItem('beltline.view', 'planner'))
  await p.goto('/')
  await p.getByRole('button', { name: 'Goals', exact: true }).click()
  const page = p.locator('.goal-page')
  const row = (part: string) => page.getByRole('row').filter({ hasText: part })
  await expect(page.getByRole('heading', { name: 'Basic Steel Production' })).toBeVisible()
  await expect(page).toContainText('Selected at the HUB')
  await expect(row('Rotor')).toHaveCount(0)
  await expect(row('Modular Frame')).toContainText('Ready')
  await expect(row('Concrete')).toContainText('Collect 500')
  await expect(row('Wire')).toContainText('Missing 600')
  await p.getByLabel('Finish in minutes').fill('30')
  await p.getByLabel('Finish in minutes').press('Enter')
  await expect(page.locator('.goal-make')).toContainText('20 /min needed')
  await expect(page.locator('.goal-totals')).toContainText('Copper Ore')
  await p.getByRole('button', { name: 'Plan Wire' }).click()
  await expect(p.getByLabel('Output item, Wire')).toBeVisible()
  await expect(p.locator('.project-menu')).toContainText('Wire for Basic Steel Production')
  await p.getByRole('button', { name: 'Goals', exact: true }).click()
  await p.getByRole('button', { name: 'Add missing in My inventory' }).click()
  await expect(p.locator('.parts-wanted')).toContainText('600 Wire')
})

test('live goals use the remaining cost and current output', async ({ page: p }) => {
  await p.addInitScript(() => localStorage.setItem('beltline.art', 'off'))
  await p.route('http://127.0.0.1:19533/**', async (r) => {
    const path = new URL(r.request().url()).pathname
    const json =
      path === '/getFactory'
        ? [
            {
              ID: 'm1',
              Name: 'Constructor',
              ClassName: 'Build_ConstructorMk1_C',
              IsProducing: true,
              production: [{ ClassName: 'Desc_Wire_C', CurrentProd: 30, MaxProd: 30 }],
            },
          ]
        : path === '/getPlayer'
          ? [{ ID: 'a', Name: 'Ada', Inventory: [{ ClassName: 'Desc_Wire_C', Amount: 100 }] }]
          : path === '/getSchematics'
            ? [
                {
                  ClassName: 'Schematic_3-4_C',
                  Name: 'Basic Steel Production',
                  TechTier: 3,
                  Type: 'Milestone',
                  Purchased: false,
                  Cost: [{ ClassName: 'Desc_Wire_C', Name: 'Wire', RemainingCost: 1000 }],
                },
              ]
            : []
    await r.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await p.addInitScript(() => sessionStorage.setItem('beltline.view', 'planner'))
  await p.goto('/')
  await p.getByRole('button', { name: 'Live monitor', exact: true }).click()
  await p.getByLabel('FRM server').fill('http://127.0.0.1:19533')
  await p.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(p.getByRole('button', { name: 'Disconnect' })).toBeVisible()
  await p.getByRole('button', { name: 'Goals', exact: true }).click()
  await expect(p.locator('.goals').getByLabel('Check against')).toHaveValue('live')
  const page = p.locator('.goal-page')
  await expect(page).toContainText('Missing 900')
  await expect(page.locator('.goal-now')).toContainText('about 30 min')
})
