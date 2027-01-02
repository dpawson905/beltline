import { expect, test } from '@playwright/test'

// Stands in for the desktop app. It answers what the screen asks and keeps a list.
function standIn() {
  type Any = Record<string, unknown>
  const callbacks = new Map<number, (v: unknown) => void>()
  let count = 0,
    channel = 0,
    index = 0
  const asked: [string, unknown][] = []
  const state: Any = { name: '', friends: [], hosts: [], hosting: null, visiting: null }
  let world: Any = {}
  const send = (next: Any) => {
    Object.assign(state, next)
    callbacks.get(channel)?.({ index: index++, message: JSON.parse(JSON.stringify(state)) })
  }
  const pack = () => {
    const text = new TextEncoder().encode(JSON.stringify({ world }))
    const out = new Uint8Array(4 + text.length)
    new DataView(out.buffer).setUint32(0, text.length, true)
    out.set(text, 4)
    return out.buffer
  }
  Object.assign(window, {
    app: { asked, send, world: (w: Any) => (world = w) },
    __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      convertFileSrc: (path: string, scheme: string) => `${scheme}://localhost/${path}`,
      transformCallback: (f: (v: unknown) => void) => {
        callbacks.set(++count, f)
        return count
      },
      unregisterCallback: () => {},
      invoke: async (name: string, body: Any) => {
        asked.push([name, body])
        if (name === 'together_watch') {
          channel = (body.tell as { id: number }).id
          send({})
        } else if (name === 'list_saves')
          return [{ id: 'a', name: 'Home_autosave_0.sav', bytes: 5, time: Date.now() }]
        else if (name === 'together_world') return pack()
        else if (name === 'list_sessions') return []
        else if (!name.startsWith('together_')) throw 'Not here.'
        return null
      },
    },
  })
}
type App = {
  asked: [string, Record<string, unknown>][]
  send: (v: unknown) => void
  world: (v: unknown) => void
}
declare const app: App

test('share a world, invite a friend and let them in', async ({ page }) => {
  await page.addInitScript(standIn)
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Plan together').click()
  await expect(button('Share this world')).toBeDisabled()
  await page.getByLabel('Your name').fill('Ann')
  await button('Share this world').click()
  const hosting = { world: 'Home', ready: true, code: null, until: null, asking: [] as unknown[] }
  await page.evaluate((h) => app.send({ name: 'Ann', hosting: h }), hosting)
  await button('Invite a friend').click()
  await page.evaluate((h) => app.send({ hosting: h }), { ...hosting, code: 'BL1-ABC' })
  await expect(page.locator('.together-code')).toHaveValue('BL1-ABC')
  await page.screenshot({ path: test.info().outputPath('host.png') })
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await page.evaluate((h) => app.send({ hosting: h }), {
    ...hosting,
    asking: [{ id: 'b', name: 'Bob' }],
  })
  await expect(page.getByText('Bob wants to see your world')).toBeVisible()
  await button('Answer').click()
  await page.screenshot({ path: test.info().outputPath('asks.png') })
  await button('Let in').click()
  const asked = () => page.evaluate(() => app.asked.filter(([n]) => /^together_(?!watch)/.test(n)))
  await expect.poll(asked).toEqual([
    ['together_share', { name: 'Ann', save: 'a' }],
    ['together_code', {}],
    ['together_answer', { id: 'b', yes: true }],
  ])
  await page.evaluate((h) => {
    const friends = [{ id: 'b', name: 'Bob', online: true, way: 'direct' }]
    app.send({ hosting: h, friends })
  }, hosting)
  await expect(page.getByText('Connected directly')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('in.png') })
})

test("a friend's map opens by itself and renews without moving", async ({ page }) => {
  await page.addInitScript(standIn)
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const machine = (id: string, x: number) => ({
    id,
    type: 'Build_ConstructorMk1_C',
    kind: 'machine',
    at: [x, 0, 0],
    size: [8, 10, 8],
    yaw: 0,
    clock: 100,
    boost: 1,
  })
  const world = {
    name: 'Home',
    session: 'Home',
    source: 'save',
    places: [machine('m1', 0), machine('m2', 40)],
    paths: [],
    bases: [],
    links: [],
  }
  await button('Plan together').click()
  await page.getByLabel('Your name').fill('Bob')
  await page.screenshot({ path: test.info().outputPath('start.png') })
  await page.getByLabel('Code from your friend').fill('BL1-ABC')
  await button('Join').click()
  const visiting = {
    host: { id: 'a', name: 'Ann' },
    stage: 'waiting',
    problem: null,
    way: null,
    stamp: 0,
  }
  await page.evaluate((v) => app.send({ visiting: v }), visiting)
  await expect(page.getByText('Waiting for Ann to let you in')).toBeVisible()
  const arrive = (w: unknown, stamp: number) =>
    page.evaluate(
      ([w, v]) => {
        app.world(w)
        app.send({ visiting: v })
      },
      [w, { ...visiting, stage: 'open', way: 'relay', stamp }],
    )
  await arrive(world, 1)
  const machines = page.getByRole('button', { name: /^Machines/ }).first()
  await expect(machines).toContainText('2')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // What would act on your own game is not offered on a friend's map.
  await expect(button('Plan the map in squares')).toBeVisible()
  await expect(button('Go here in the game')).toHaveCount(0)
  await expect(button('Draw a platform or road')).toHaveCount(0)
  await button('Plan the map in squares').click()
  await arrive({ ...world, places: [...world.places, machine('m3', 900)] }, 2)
  await expect(machines).toContainText('3')
  await expect(button('Plan the map in squares')).toHaveAttribute('aria-pressed', 'true')
  // A broken map is refused and the last good one stays.
  await arrive({ ...world, places: [{ id: 5 }] }, 3)
  await button('Plan together').click()
  await expect(page.getByRole('alert')).toContainText('could not be read')
  await page.screenshot({ path: test.info().outputPath('visit.png') })
  await button('Show the map').click()
  await expect(machines).toContainText('3')
})
