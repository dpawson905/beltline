import type { Layout } from '../../src/scene/layout'
import { viewer } from '../../src/scene/viewer'
import { FOUNDATION, loadModels } from '../../src/scene/localModels'

// Keep bounds, focus and lighting fixed. The smelter is the only difference.
export default async function shadowScene(native: boolean) {
  const host = document.createElement('div')
  host.style.cssText = 'width:640px;height:720px'
  document.body.append(host)
  const machine = 'Build_SmelterMk1_C'
  const tiles = [-12, -4, 4, 12]
  const slabs = [0, 24].flatMap((y) => tiles.flatMap((x) => tiles.map((z) => ({ x, y, z, w: 8, d: 8 }))))
  const art = native ? await (await fetch('/__beltline/art/manifest.json')).json() : null
  async function render(y?: number) {
    const scene: Layout = {
      physical: true,
      meters: 1,
      width: 42,
      height: 33,
      depth: 32,
      deckCount: 2,
      slabs,
      machines: y === undefined ? [] : [{ machine, x: 0, y, z: 0, id: 'unit', key: 'unit' }],
      grouped: false,
      junctions: [],
      lines: [],
    }
    const models = await loadModels(scene, art)
    if (native && (!models.has(FOUNDATION) || (y !== undefined && !models.has(machine))))
      throw Error('The local shadow test needs a foundation and smelter.')
    const noop = () => {}
    const view = viewer(host, scene, { onZoom: noop, onReady: noop, onPick: noop }, null, models)
    try {
      view.play(0)
      const pixels: Uint8ClampedArray[] = []
      for (const dark of [false, true]) {
        view.appearance(dark, true)
        const png = await view.snapshot()
        if (!png) throw Error('Empty shadow test frame')
        const image = await createImageBitmap(png)
        const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')!
        ctx.drawImage(image, 0, 0)
        pixels.push(ctx.getImageData(0, 0, image.width, image.height).data)
        image.close()
      }
      return pixels
    } finally {
      view.destroy()
    }
  }
  const empty = await render(),
    upper = await render(24),
    lower = await render(0)
  function changes(a: Uint8ClampedArray, b: Uint8ClampedArray) {
    if (a.length !== b.length || !a.length) throw Error('Inconsistent frame sizes')
    const counts = [0, 0, 0]
    for (let i = 0; i < a.length; i += 4)
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2])
        counts[Math.floor((i * 3) / a.length)]++
    return counts
  }
  return empty.map((frame, i) => ({ roof: changes(frame, upper[i]), ground: changes(frame, lower[i]) }))
}
