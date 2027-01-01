import { nameOf } from '../core/catalog'

export type ResourceNode = {
  id: string
  kind: 'node' | 'well' | 'geyser' | 'satellite'
  item: string | null
  purity: number
  x: number
  y: number
  z: number
}
export type Atlas = {
  left: number
  top: number
  width: number
  peak: number
  size: number
  nodes: ResourceNode[]
  heights: Int16Array
}
export type Basemap = 'plain' | 'game' | 'topo' | 'real'
export type XY = { x: number; y: number }
export const snap = (n: number) => Math.round(n / 8) * 8 + 0
// Hide subdivisions once their projected separation is less than eight pixels.
export function gridPitch(pixelsPerMeter: number) {
  if (!Number.isFinite(pixelsPerMeter) || pixelsPerMeter <= 0) return 8
  let pitch = 8
  while (pitch * pixelsPerMeter < 8) pitch *= 10
  return pitch
}

// A 1, 2 or 5 scale keeps the label legible without stretching the bar in CSS.
export function scaleBar(pixelsPerMeter: number) {
  if (!Number.isFinite(pixelsPerMeter) || pixelsPerMeter <= 0) return 0
  const limit = 130 / pixelsPerMeter
  const unit = 10 ** Math.floor(Math.log10(limit))
  return unit * (limit >= unit * 5 ? 5 : limit >= unit * 2 ? 2 : 1)
}
export const nodeTitle = (n: ResourceNode) =>
  n.kind === 'geyser'
    ? 'Geyser'
    : (n.item ? nameOf(n.item) : 'Resource') +
      { well: ' well', satellite: ' satellite', node: '' }[n.kind]
export const purity = (value: number) => (value === 1 ? 'Normal' : value === 2 ? 'Pure' : 'Impure')
export const atlasFrame = (t: Atlas) => ({
  x: t.left + t.width / 2,
  y: t.top + t.width / 2,
  z: 0,
  width: t.width,
  depth: t.width,
  height: t.peak,
})
export const worldIndex = (t: Atlas, x: number, y: number, size = t.size) => {
  const col = Math.floor(((x - t.left) * size) / t.width),
    row = Math.floor(((y - t.top) * size) / t.width)
  return col >= 0 && col < size && row >= 0 && row < size ? col + row * size : -1
}
// An upper surface sampled every ~3.66 m. Cliffs, overhangs and foundations
// need in-game checks. A sentinel distinguishes void from sea or low land.
export function elevation(t: Atlas | undefined, x: number, y: number) {
  if (!t) return undefined
  const h = t.heights[worldIndex(t, x, y)]
  return h === undefined || h === -32768 ? undefined : h / 10
}
export function explored(t: Atlas, fog: Uint8Array | undefined, x: number, y: number) {
  if (!fog) return false
  const value = fog[worldIndex(t, x, y, Math.sqrt(fog.length))]
  const ground = elevation(t, x, y)
  return !!value && ground !== undefined && value / 255 >= 1 + (ground - t.peak) / 1000
}
export function visibleNodes(
  t: Atlas | undefined,
  kind: string,
  fog: Uint8Array | undefined,
  limit: boolean,
) {
  if (!t || !kind) return []
  return t.nodes.filter(
    (n) =>
      (kind === 'all' || n.item === kind || kind === n.kind) && (!limit || explored(t, fog, n.x, n.y)),
  )
}
export function pointer(
  x: number,
  y: number,
  t: Atlas | undefined,
  fog: Uint8Array | undefined,
  limit: boolean,
) {
  const known = !limit || (!!t && explored(t, fog, x, y))
  return { x, y, known, z: known ? elevation(t, x, y) : undefined }
}
export function coverage(t: Atlas, fog: Uint8Array) {
  const pixels = new Uint8ClampedArray(t.size * t.size * 4)
  const ratio = Math.sqrt(fog.length) / t.size
  let visible = 0,
    valid = 0
  for (let i = 0; i < t.heights.length; i++) {
    const x = i % t.size,
      y = Math.floor(i / t.size)
    const v = fog[Math.floor(y * ratio) * Math.sqrt(fog.length) + Math.floor(x * ratio)]
    const h = t.heights[i]
    if (h !== -32768) {
      valid++
      if (v && v / 255 >= 1 + (h / 10 - t.peak) / 1000) {
        visible++
        continue
      }
    }
    pixels[i * 4] = 33
    pixels[i * 4 + 1] = 43
    pixels[i * 4 + 2] = 56
    pixels[i * 4 + 3] = 255
  }
  return { pixels, coverage: valid ? visible / valid : 0 }
}

// Soft hillshade, contour lines 20 m apart, with every 100 m emphasized.
const ramp = [
  [-180, 88, 141, 133],
  [-45, 133, 173, 144],
  [0, 166, 192, 146],
  [60, 202, 211, 154],
  [140, 224, 206, 154],
  [220, 197, 152, 114],
  [305, 175, 137, 117],
  [390, 208, 188, 163],
  [480, 247, 247, 236],
]
export function relief(t: Atlas) {
  const pixels = new Uint8ClampedArray(t.size * t.size * 4)
  const { size, heights: h } = t
  const meters = t.width / size
  const sea = -18
  const sample = (i: number, d: number) =>
    h[i + d] === undefined || h[i + d] === -32768 ? h[i] : h[i + d]
  for (let i = 0; i < h.length; i++) {
    const a = h[i] / 10,
      k = i * 4
    pixels[k + 3] = 255
    if (h[i] === -32768) {
      pixels[k] = 41
      pixels[k + 1] = 53
      pixels[k + 2] = 66
      continue
    }
    const l = sample(i, -1) / 10,
      r = sample(i, 1) / 10,
      u = sample(i, -size) / 10,
      d = sample(i, size) / 10
    if (
      Math.abs(a - sea) < 3.5 &&
      Math.abs(a - l) + Math.abs(a - u) + Math.abs(a - r) + Math.abs(a - d) < 18
    ) {
      pixels[k] = 100
      pixels[k + 1] = 160
      pixels[k + 2] = 186
      continue
    }
    const m = (r - l) / (2 * meters),
      n = (d - u) / (2 * meters)
    const diffuse = (0.65 + 0.6 * m + 0.46 * n) / Math.hypot(1, m, n)
    const band = (pitch: number) =>
      Math.floor(a / pitch) !== Math.floor(l / pitch) || Math.floor(a / pitch) !== Math.floor(u / pitch)
    const ink = band(100) ? 0.28 : band(20) ? 0.145 : 0
    const gain = 0.83 + diffuse * 0.275 - ink
    let hi = 1
    while (hi < ramp.length - 1 && a > ramp[hi][0]) hi++
    const b = ramp[hi - 1],
      c = ramp[hi]
    const f = Math.min(1, Math.max(0, (a - b[0]) / (c[0] - b[0])))
    for (let channel = 0; channel < 3; channel++)
      pixels[k + channel] = (b[channel + 1] * (1 - f) + c[channel + 1] * f) * gain
  }
  return pixels
}
