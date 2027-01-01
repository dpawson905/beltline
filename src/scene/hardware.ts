import {
  Parts,
  ink,
  dark,
  steel,
  silver,
  orange,
  white,
  black,
  amber,
  mint,
  gold,
  PI,
  sides,
} from './geometry'

export function beacon(p: Parts, x: number, y: number, z: number) {
  p.barrel(ink, x, y + 0.055, z, 0.12, 0.11)
  p.barrel(steel, x, y + 0.14, z, 0.085, 0.08)
  p.barrel(mint, x, y + 0.35, z, 0.075, 0.36)
  p.barrel(ink, x, y + 0.54, z, 0.082, 0.04)
  p.barrel(silver, x, y + 0.566, z, 0.055, 0.015)
}
export function grille(
  p: Parts,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  rows = 6,
  direction: 'x' | 'z' | 'top' = 'z',
  side = 1,
) {
  if (direction === 'x') {
    p.box(black, x, y, z, 0.035, h, w)
    for (let i = 0; i < rows; i++)
      p.box(
        steel,
        x + side * 0.022,
        y - h / 2 + ((i + 0.5) * h) / rows,
        z,
        0.03,
        (h / rows) * 0.32,
        w * 0.9,
      )
  } else if (direction === 'top') {
    p.box(dark, x, y, z, w, 0.024, h)
    for (let i = 0; i < rows; i++)
      p.box(ink, x, y + 0.016, z - h / 2 + ((i + 0.5) * h) / rows, w * 0.93, 0.014, (h / rows) * 0.53)
  } else {
    p.box(black, x, y, z, w, h, 0.035)
    for (let i = 0; i < rows; i++)
      p.box(
        steel,
        x,
        y - h / 2 + ((i + 0.5) * h) / rows,
        z + 0.022 * side,
        w * 0.9,
        (h / rows) * 0.32,
        0.036,
      )
  }
}
export function hazard(
  p: Parts,
  x: number,
  y: number,
  z: number,
  w: number,
  h = 0.29,
  face: 'x' | 'z' | 'top' = 'x',
  side = 1,
) {
  const pitch = h * 0.72,
    n = Math.max(1, Math.floor(w / pitch) - 1)
  if (face === 'x') p.box(ink, x, y, z, 0.032, h, w)
  else if (face === 'z') p.box(ink, x, y, z, w, h, 0.032)
  else p.box(ink, x, y, z, w, 0.028, h)
  for (let i = 0; i < n; i++) {
    const t = pitch * (i - (n - 1) * 0.5)
    if (face === 'x') p.box(gold, x + 0.02 * side, y, z + t, 0.02, h, pitch * 0.48, 0, [-0.47, 0, 0])
    else if (face === 'z')
      p.box(gold, x + t, y, z + 0.02 * side, pitch * 0.48, h, 0.02, 0, [0, 0, -0.47])
    else p.box(gold, x + t, y + 0.018, z, pitch * 0.48, 0.014, h, 0, [0, -0.47, 0])
  }
}
export function railing(p: Parts, x0: number, z0: number, x1: number, z1: number, y: number) {
  const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.84)
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n,
      z = z0 + ((z1 - z0) * i) / n
    p.barrel(amber, x, y + 0.31, z, 0.027, 0.63, 'y', 8)
    p.barrel(dark, x, y + 0.04, z, 0.053, 0.09, 'y', 8)
  }
  for (const h of [0.32, 0.63]) p.beam(amber, [x0, y + h, z0], [x1, y + h, z1], 0.029)
}
export function base(p: Parts, w: number, d: number) {
  p.box(ink, 0, 0.16, 0, w, 0.31, d, 0.08)
  p.box(steel, 0, 0.32, 0, w - 0.07, 0.09, d - 0.05, 0.025)
  p.box(dark, 0, 0.38, 0, w - 0.19, 0.08, d - 0.18)
  for (const a of sides) {
    for (const b of sides) {
      const x = (w / 2 - 0.32) * a,
        z = (d / 2 - 0.34) * b
      p.box(black, x, 0.13, z, 0.7, 0.26, 0.74, 0.045)
      p.box(steel, x, 0.37, z, 0.68, 0.23, 0.72, 0.04)
      p.barrel(ink, x, 0.494, z, 0.1, 0.04, 'y', 8)
    }
    for (let i = -1; i <= 1; i++) p.box(steel, i * w * 0.265, 0.16, (a * d) / 2, 0.25, 0.14, 0.036)
  }
}
export function port(p: Parts, x: number, z: number, side = 1, hot = false) {
  p.box(ink, x, 0.72, z, 0.39, 1.18, 1.47, 0.1)
  p.box(steel, x + 0.17 * side, 0.76, z, 0.14, 1.01, 1.29, 0.065)
  p.box(black, x + 0.23 * side, 0.72, z, 0.05, 0.91, 1.11, 0.025)
  p.box(orange, x + 0.04 * side, 1.31, z, 0.43, 0.18, 1.35, 0.042)
  for (const a of sides) p.box(orange, x + 0.04 * side, 0.79, z + 0.696 * a, 0.41, 0.94, 0.09, 0.03)
  p.box(hot ? 0xffedaf : mint, x + 0.26 * side, 1.138, z, 0.026, 0.057, 0.61)
  if (hot) {
    p.box(0xff9200, x + 0.26 * side, 0.8, z, 0.04, 0.54, 0.91)
    p.box(0xffedaf, x + 0.29 * side, 0.825, z, 0.035, 0.348, 0.7)
  }
}
export function panel(
  p: Parts,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  side: number,
) {
  p.box(white, x, y, z, w, h, d, 0.08)
  p.box(ink, x, y, z + side * d * 0.5, w * 0.7, h * 0.51, 0.045)
  p.box(steel, x, y + 0.035, z + side * (d * 0.5 + 0.03), w * 0.55, h * 0.26, 0.045)
  p.box(mint, x - 0.13, y - 0.11, z + side * (d * 0.5 + 0.03), 0.095, 0.05, 0.03)
  for (const i of sides)
    p.barrel(dark, x + i * w * 0.35, y + h * 0.385, z + side * (d * 0.5 + 0.009), 0.034, 0.03, 'z', 8)
}
export function robot(p: Parts, x: number, y: number, z: number, side = 1) {
  p.barrel(black, x, y + 0.053, z, 0.37, 0.11)
  p.barrel(steel, x, y + 0.15, z, 0.32, 0.12)
  p.barrel(orange, x, y + 0.28, z, 0.265, 0.16)
  const joints = [
    [x, y + 0.42],
    [x + 0.34, y + 1.18],
    [x - 0.37, y + 1.62],
    [x - 0.72, y + 1.32],
  ]
  for (let i = 1; i < joints.length; i++) {
    const [xa, ya] = joints[i - 1],
      [xb, yb] = joints[i]
    p.beam(orange, [xa, ya, z], [xb, yb, z], 0.25, 0.28)
    p.beam(dark, [xa, ya, z - 0.15 * side], [xb, yb, z - 0.15 * side], 0.1)
    p.beam(amber, [xa, ya, z + 0.144 * side], [xb, yb, z + 0.144 * side], 0.047)
  }
  for (const [a, b] of joints) {
    p.barrel(orange, a, b, z, 0.197, 0.36, 'z')
    p.barrel(dark, a, b, z, 0.14, 0.395, 'z')
    p.barrel(silver, a, b, z, 0.087, 0.41, 'z')
    p.barrel(ink, a, b, z, 0.047, 0.42, 'z', 6)
  }
  p.barrel(dark, x - 0.72, y + 1.125, z, 0.112, 0.4)
  p.barrel(silver, x - 0.72, y + 0.91, z, 0.056, 0.17)
  p.tube(
    ink,
    [
      [x - 0.16, y + 0.41, z],
      [x + 0.08, y + 1.2, z],
      [x - 0.42, y + 1.47, z],
    ],
    0.032,
  )
}
export function stack(p: Parts, x: number, y: number, z: number, h: number, r: number) {
  p.barrel(ink, x, y + 0.075, z, r * 1.28, 0.15, 'y', 24)
  p.barrel(steel, x, y + h * 0.5, z, r, h, 'y', 24)
  p.barrel(silver, x, y + h * 0.52, z, r * 0.994, h * 0.94, 'y', 24)
  for (const t of [0.11, 0.38, 0.66, 0.99]) {
    p.barrel(dark, x, y + t * h - 0.04, z, r * 1.025, 0.052, 'y', 24)
    p.barrel(t === 0.66 ? orange : silver, x, y + t * h, z, r * 1.034, t === 0.66 ? 0.21 : 0.07, 'y', 24)
  }
  p.barrel(black, x, y + h + 0.01, z, 0.91 * r, 0.025, 'y', 24)
  p.ring(silver, [x, y + h + 0.024, z], 0.99 * r, 0.028)
}
export function fan(p: Parts, x: number, y: number, z: number, r: number) {
  p.barrel(black, x, y, z, r, 0.05, 'y', 24)
  p.ring(steel, [x, y + 0.026, z], r, 0.03)
  for (let i = 0; i < 6; i++)
    p.box(steel, x, y + 0.035, z, r * 1.86, 0.02, 0.06, 0, [0, (i * PI) / 6, 0])
  p.barrel(dark, x, y + 0.048, z, r * 0.35, 0.046)
}
