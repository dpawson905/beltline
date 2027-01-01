import { footprint } from './dimensions'
import type { BufferGeometry } from 'three'
import { Parts, sides, black, dark, ink, mint, orange, rust, silver, steel, white } from './geometry'
import { base, beacon, fan, grille, hazard, panel, port, railing, robot, stack } from './hardware'

function miner(p: Parts, tier: number) {
  base(p, 4.1, 3.52)
  p.box(dark, 0, 0.86, 0, 3.85, 0.95, 3.3, 0.12)
  p.box(steel, -0.45, 1.38, 0, 2.96, 0.19, 3.33, 0.055)
  p.box(black, -0.42, 1.45, 0, 2.7, 0.07, 2.96)
  p.barrel(steel, -0.48, 2.05, 0, 0.77, 1.4)
  for (const h of [1.53, 1.89, 2.36]) p.barrel(ink, -0.48, h, 0, 0.82, 0.095)
  p.barrel(silver, -0.48, 4.64, 0, 0.42, 4.8, 'y', 20)
  for (let i = 0; i < 8; i++) {
    p.barrel(dark, -0.48, 2.5 + i * 0.56, 0, 0.46, 0.25)
    p.barrel(ink, -0.48, 2.68 + i * 0.56, 0, 0.445, 0.05)
  }
  for (const k of sides) {
    const x = -0.48 + k * 1.03
    for (const s of sides) {
      const z = 1.18 * s
      p.box(ink, x, 0.86, z, 0.75, 1.35, 0.75, 0.072)
      p.box(steel, x, 1.6, z, 0.59, 0.48, 0.6, 0.045)
      p.box(orange, x, 1.86, z, 0.43, 0.16, 0.43)
      p.beam(dark, [x, 1.78, z], [-0.48 + k * 0.55, 7.05, s * 0.52], 0.32, 0.32)
      p.beam(
        orange,
        [x + k * 0.067, 1.78, z + s * 0.061],
        [-0.48 + k * 0.55 + k * 0.067, 7.05, s * 0.59],
        0.29,
        0.28,
      )
      p.beam(steel, [x - k * 0.21, 1.48, z], [-0.48 + k * 0.55 - k * 0.1, 7.05, s * 0.52], 0.076)
    }
    p.box(orange, -0.5, 1.1, k * 1.649, 1.44, 0.45, 0.08, 0.01)
    grille(p, -0.48, 1.08, k * 1.705, 1.12, 0.29, 4, 'z', k)
    railing(p, -1.73, k * 1.57, 0.69, k * 1.57, 1.51)
    railing(p, -1.73, k * 0.43, -1.73, k * 1.57, 1.51)
    p.box(dark, 1.49, 0.9, k * 1.14, 1.06, 1.2, 0.94, 0.11)
    panel(p, 1.43, 1.31, k * 1.34, 0.89, 0.85, 0.58, k)
    hazard(p, 2.022, 0.53, k * 1.12, 0.77, 0.27)
    p.beam(ink, [1.61, 1.66, k * 1.27], [0.06, 7.02, k * 0.61], 0.036)
    for (let i = 0; i < 4; i++) {
      const y0 = 1.92 + i * 1.28,
        y1 = y0 + 1.28
      const a = 1.035 - i * 0.114,
        b = a - 0.114
      const s = i % 2 ? 1 : -1
      p.beam(
        orange,
        [-0.48 + s * a, y0, k * (1.2 - i * 0.155)],
        [-0.48 - s * b, y1, k * (1.2 - (i + 1) * 0.155)],
        0.158,
        0.158,
      )
      p.beam(
        orange,
        [-0.48 + a, y0, k * (1.2 - i * 0.155)],
        [-0.48 - a, y0, k * (1.2 - i * 0.155)],
        0.14,
        0.135,
      )
    }
    p.barrel(dark, 0.12, 4.65, k * 0.465, 0.087, 4.5)
    for (let i = 0; i < 4; i++) p.barrel(silver, 0.12, 2.81 + i * 1.13, k * 0.465, 0.095, 0.124)
  }
  for (let i = 0; i < 14; i++)
    p.beam(silver, [0.24, 2.29 + i * 0.338, -0.31], [0.24, 2.29 + i * 0.338, 0.31], 0.037)
  p.box(ink, -0.48, 7.13, 0, 1.67, 0.45, 1.56, 0.09)
  p.box(orange, -0.48, 7.51, 0, 1.56, 0.49, 1.52, 0.075)
  p.box(silver, -0.48, 7.765, 0, 1.33, 0.12, 1.27, 0.05)
  p.box(ink, -0.48, 7.844, 0, 0.94, 0.085, 1.15, 0.022)
  grille(p, -0.48, 7.49, 0.774, 0.92, 0.25, 3)
  grille(p, 0.302, 7.48, 0, 1.13, 0.28, 4, 'x')
  beacon(p, -0.99, 7.83, 0.48)
  for (let i = 0; i < tier; i++) p.box(white, 0.314, 7.14, -0.32 + i * 0.3, 0.02, 0.12, 0.19)
  port(p, 1.965, 0)
}

function smelter(p: Parts, foundry = false) {
  base(p, 3.34, 2.92)
  p.box(dark, -0.08, 1.56, 0, 2.93, 2.43, 2.57, 0.175)
  p.box(ink, 0.15, 1.8, 0, 2.66, 1.81, 2.74, 0.14)
  p.box(orange, -0.48, 2.78, 0, 2.19, 1.17, 2.65, 0.17)
  p.box(dark, -0.74, 3.352, 0, 1.29, 0.15, 2.12, 0.055)
  p.box(white, 0.87, 2.79, 0, 1.29, 1.11, 2.66, 0.173)
  p.box(orange, 1.01, 2.14, 0, 1.02, 0.34, 2.77, 0.068)
  grille(p, 1.522, 2.81, 0, 1.77, 0.79, 8, 'x')
  grille(p, 0.89, 3.364, 0.09, 0.71, 1.61, 11, 'top')
  for (const s of sides) {
    p.box(steel, -1.27, 1.23, 1.16 * s, 0.27, 1.72, 0.31, 0.036)
    p.box(dark, 1.35, 1.22, 1.171 * s, 0.47, 1.62, 0.52, 0.048)
    p.box(steel, 1.35, 0.71, 1.171 * s, 0.54, 0.76, 0.57, 0.05)
    p.box(ink, 1.35, 0.69, 1.171 * s, 0.55, 0.58, 0.58, 0.035)
    hazard(p, 1.634, 0.69, 1.18 * s, 0.6, 0.22)
    p.box(ink, -1.02, 2.78, 1.333 * s, 0.52, 0.82, 0.064)
    p.box(rust, -1.03, 2.78, 1.37 * s, 0.31, 0.654, 0.03)
    p.box(orange, -1.03, 2.75, 1.4 * s, 0.21, 0.33, 0.032)
    p.box(steel, -0.46, 1.895, 1.485 * s, 2.37, 0.143, 0.63, 0.032)
    grille(p, 0.84, 2.72, 1.344 * s, 0.73, 0.69, 5, 'z', s)
    railing(p, -1.52, 1.732 * s, 0.65, 1.732 * s, 1.978)
    for (const i of [-1.02, -0.61]) {
      p.tube(
        silver,
        [
          [i, 0.37, s * 1.58],
          [i, 1.42, s * 1.58],
          [i, 1.6, s * 1.43],
          [i, 1.6, s * 1.21],
        ],
        0.138,
      )
      p.barrel(steel, i, 0.52, 1.58 * s, 0.158, 0.17)
    }
    p.tube(
      silver,
      [
        [-0.03, 1.96, s * 1.44],
        [-0.03, 3.22, s * 1.44],
        [-0.03, 3.53, s * 1.13],
        [-0.03, 3.53, 0],
      ],
      0.136,
    )
    p.barrel(steel, -0.03, 2.9, s * 1.44, 0.154, 0.07)
    p.barrel(ink, -0.03, 3.53, s * 0.88, 0.15, 0.08, 'z')
  }
  if (foundry) {
    for (const s of sides) stack(p, -0.665, 3.35, s * 0.613, 2.09, 0.343)
  } else stack(p, -0.6, 3.36, -0.08, 2.25, 0.434)
  beacon(p, 0.58, 3.31, -0.97)
  port(p, 1.55, 0, 1, true)
  port(p, -1.55, 0, -1)
}

function constructorMachine(p: Parts) {
  base(p, 3.48, 2.75)
  p.box(dark, 0, 0.83, 0, 3.17, 0.896, 2.48, 0.105)
  p.box(steel, 0.5, 1.29, 0, 1.77, 0.13, 1.74, 0.038)
  p.box(ink, 0.5, 1.393, 0, 1.27, 0.084, 1.18, 0.02)
  for (const s of sides) {
    p.box(ink, -0.91, 1.354, s * 1.038, 1.26, 2.35, 0.635, 0.086)
    p.box(orange, -1.43, 1.594, s * 1.04, 0.39, 1.868, 0.69, 0.069)
    p.box(orange, -0.91, 2.43, s * 1.04, 1.45, 0.54, 0.68, 0.105)
    p.box(white, -0.9, 2.539, s * 1.039, 1.01, 0.61, 0.726, 0.1)
    p.box(ink, -0.9, 2.535, s * 1.41, 0.49, 0.25, 0.034)
    p.box(steel, -0.9, 2.54, s * 1.44, 0.39, 0.13, 0.02)
    p.box(orange, -0.377, 1.767, s * 1.082, 0.35, 1.73, 0.59, 0.053)
    p.box(dark, -0.92, 0.92, s * 1.15, 1.253, 1.2, 0.71, 0.083)
    p.box(orange, -0.91, 1.535, s * 1.172, 1.258, 0.185, 0.71, 0.035)
    grille(p, -0.92, 0.95, s * 1.513, 1, 0.82, 6, 'z', s)
    p.box(ink, 0.81, 0.95, s * 1.045, 1.3, 1.33, 0.83, 0.103)
    p.box(orange, 1.256, 0.94, s * 1.082, 0.41, 1.416, 0.812, 0.074)
    p.box(white, 0.57, 1.137, s * 1.08, 0.99, 1.18, 0.786, 0.087)
    p.box(steel, 0.57, 1.71, s * 1.08, 0.92, 0.14, 0.72, 0.055)
    p.box(ink, 0.5, 0.83, s * 1.494, 0.702, 0.749, 0.081, 0.03)
    hazard(p, 0.5, 0.698, s * 1.55, 0.779, 0.235, 'z', s)
    p.box(silver, 0.504, 1.091, s * 1.54, 0.38, 0.056, 0.019)
    p.barrel(steel, -0.15, 1.92, s * 1.05, 0.065, 1.01)
    p.barrel(black, -0.15, 1.585, s * 1.05, 0.084, 0.32)
  }
  p.box(orange, -0.92, 2.635, 0, 1.57, 0.66, 2.47, 0.134)
  p.box(white, -0.74, 2.743, 0, 1.24, 0.587, 2.09, 0.094)
  p.box(ink, -1.23, 2.98, 0, 0.69, 0.217, 1.87, 0.048)
  grille(p, -1.23, 3.098, 0, 0.49, 1.62, 10, 'top')
  p.box(steel, -0.58, 3.056, 0, 0.46, 0.13, 1.52, 0.06)
  p.box(orange, -0.575, 3.13, 0, 0.35, 0.07, 1.01)
  p.box(dark, -0.329, 2.234, 0, 1.08, 0.34, 1.45, 0.066)
  p.barrel(steel, 0.046, 1.948, 0, 0.33, 0.454)
  p.barrel(orange, 0.046, 1.73, 0, 0.293, 0.121)
  p.barrel(ink, 0.046, 1.65, 0, 0.215, 0.093)
  robot(p, 0.644, 1.838, 1.041)
  beacon(p, -0.565, 3.044, -0.833)
  port(p, 1.577, 0)
  port(p, -1.577, 0, -1)
}

function assembler(p: Parts, industrial = false) {
  base(p, 4.36, 4.28)
  p.box(steel, 0, 0.68, 0, 3.87, 0.72, 3.83, 0.16)
  p.box(ink, 0, 0.969, 0, 3.79, 0.547, 3.48, 0.09)
  for (const s of sides) {
    for (const k of sides) {
      const x = k * 1.579,
        z = s * 1.619
      p.box(dark, x, 1.23, z, 1.066, 1.969, 1.016, 0.126)
      p.box(orange, x, 1.18, z + 0.265 * s, 1.099, 1.67, 0.627, 0.089)
      p.box(white, x, 1.52, z + 0.365 * s, 0.92, 1.61, 0.778, 0.143)
      grille(p, x, 1.42, z + 0.772 * s, 0.552, 0.82, 7, 'z', s)
      grille(p, x, 2.326, z + 0.395 * s, 0.632, 0.433, 5, 'top')
      p.box(ink, x - k * 0.286, 2.78, z - s * 0.214, 0.644, 3.128, 0.67, 0.086)
      p.box(steel, x - k * 0.286, 2.89, z - s * 0.214, 0.33, 2.895, 0.74, 0.046)
      p.box(orange, x - k * 0.286, 3.45, z - s * 0.195, 0.752, 1.87, 0.59, 0.083)
      p.box(ink, x - k * 0.286, 3.33, z + 0.11 * s, 0.364, 1.072, 0.065)
      p.box(dark, x - k * 0.286, 3.33, z + 0.15 * s, 0.14, 0.997, 0.058)
      p.box(orange, x - k * 0.461, 4.391, z - s * 0.252, 1.122, 0.979, 0.874, 0.161)
      p.box(steel, x - k * 0.461, 4.882, z - s * 0.252, 0.609, 0.062, 0.531)
      p.box(ink, x - k * 0.461, 4.921, z - s * 0.252, 0.449, 0.02, 0.323)
      p.box(silver, x, 1.007, z, 1.23, 1.179, 0.96, 0.156)
      hazard(p, k * 2.216, 0.569, z, 1.009, 0.317, 'x', k)
      p.barrel(silver, x - k * 0.702, 2.894, z - s * 0.276, 0.068, 2.993)
    }
    p.box(dark, 0, 4.259, 1.37 * s, 2.732, 0.634, 0.727, 0.092)
    p.box(white, 0, 4.52, 1.37 * s, 1.895, 0.756, 0.877, 0.087)
    grille(p, 0, 4.914, 1.37 * s, 1.226, 0.543, 5, 'top')
    p.box(orange, 0.15, 4.515, 1.808 * s, 0.21, 0.723, 0.023)
    p.box(ink, 0.033, 1.33, 1.792 * s, 2.077, 0.639, 0.48, 0.066)
    p.box(orange, 0.033, 1.655, 1.805 * s, 2.147, 0.17, 0.49, 0.03)
    p.box(mint, 0, 1.334, 2.048 * s, 0.86, 0.081, 0.022)
    p.box(steel, 0, 3.833, 1.038 * s, 1.25, 0.262, 1.712, 0.056)
    railing(p, -1.72, -1.147 * s, -1.72, -0.122 * s, 4.525)
  }
  p.box(ink, 0, 3.75, 0, 1.06, 0.538, 2.14, 0.079)
  p.barrel(silver, 0, 3.33, 0, 0.466, 0.637)
  p.barrel(orange, 0, 2.996, 0, 0.533, 0.233)
  p.barrel(dark, 0, 2.673, 0, 0.368, 0.44)
  p.box(steel, 0, 2.34, 0, 1.391, 0.311, 1.288, 0.052)
  p.box(ink, 0, 2.161, 0, 1.072, 0.11, 1.163)
  p.box(orange, 0, 2.059, 0, 0.995, 0.13, 0.988)
  p.box(steel, 0, 1.418, 0, 1.993, 0.531, 1.724, 0.077)
  p.box(0xffedaf, 0, 1.724, 0, 1.204, 0.089, 1.1)
  p.box(silver, 0, 1.816, 0, 1.076, 0.15, 0.965)
  p.box(steel, 1.849, 1.266, 0, 0.653, 0.816, 2.278, 0.107)
  p.box(orange, 1.847, 1.69, 0, 0.677, 0.135, 2.125, 0.049)
  p.box(dark, 2.189, 1.526, 0, 0.055, 0.221, 1.475)
  p.box(mint, 2.223, 1.526, 0, 0.025, 0.077, 1.341)
  if (industrial) {
    p.box(white, 0, 4.412, 0, 2.181, 0.92, 2.31, 0.105)
    fan(p, 0, 4.892, 0, 0.765)
    for (const s of sides) robot(p, 1.43, 1.802, 0.806 * s, s)
  }
  beacon(p, -1.143, 4.94, 1.439)
  port(p, 2.074, 0)
  for (const s of sides) port(p, -1.951, 0.866 * s, -1)
}

function refinery(p: Parts, fluid: boolean) {
  base(p, 3.61, 3.46)
  p.box(steel, 0, 0.832, 0, 3.286, 0.866, 3.166, 0.096)
  p.barrel(ink, -0.321, 1.504, 0, 1.295, 0.797, 'y', 24)
  const h = fluid ? 2.1 : 3.8
  p.barrel(silver, -0.321, 1.926 + h / 2, 0, 1.19, h, 'y', 24)
  for (let i = 0; i < 5; i++) {
    p.barrel(dark, -0.321, 1.863 + (i * h) / 4, 0, 1.237, 0.112, 'y', 24)
    if (!(i % 2)) p.barrel(orange, -0.321, 2.051 + (i * h) / 4, 0, 1.272, 0.277, 'y', 24)
  }
  p.barrel(steel, -0.321, 2.324 + h, 0, 1.248, 0.224, 'y', 24)
  fan(p, -0.321, 2.469 + h, 0, 0.826)
  for (const s of sides) {
    p.tube(
      orange,
      [
        [0.31, 0.877, s * 1.418],
        [0.31, 1.69 + h, s * 1.418],
        [0.31, 1.96 + h, s * 0.819],
      ],
      0.151,
    )
    p.box(ink, 0.822, 1.159, s * 1.266, 1.576, 1.785, 0.871, 0.093)
    panel(p, 1.051, 1.39, s * 1.389, 1.019, 1.256, 0.717, s)
    hazard(p, 1.611, 0.666, 1.26 * s, 0.85, 0.24)
  }
  beacon(p, -1.249, 2.41 + h, 0.644)
  port(p, 1.62, 0)
  port(p, -1.62, 0, -1)
}
function storage(p: Parts) {
  base(p, 3.7, 2.91)
  p.box(ink, 0, 1.5, 0, 3.33, 2.55, 2.62, 0.109)
  for (const s of sides) {
    p.box(orange, 0, 1.54, 1.3 * s, 3.21, 2.27, 0.29, 0.05)
    for (let i = -3; i <= 3; i++) p.box(dark, i * 0.414, 1.566, 1.441 * s, 0.204, 1.825, 0.036)
    p.box(white, 1.64 * s, 1.88, 0, 0.217, 1.48, 2.48, 0.097)
    grille(p, 1.762 * s, 2.218, 0, 2.101, 0.434, 4, 'x', s)
    port(p, 1.724 * s, 0, s)
  }
  p.box(steel, 0, 2.806, 0, 3.473, 0.169, 2.579, 0.04)
  hazard(p, 0, 2.91, 0, 2.576, 0.44, 'top')
}
export function machineGeometry(id: string): BufferGeometry {
  const p = new Parts()
  if (id.startsWith('Build_Miner')) miner(p, Number(id.at(-3)) || 1)
  else if (id.includes('Smelter') || id.includes('Foundry')) smelter(p, id.includes('Foundry'))
  else if (id.includes('Constructor')) constructorMachine(p)
  else if (/Assembler|Manufacturer|Blender|Collider|Converter|Encoder/.test(id))
    assembler(p, !id.includes('Assembler'))
  else if (/Pump|Fracking|Refinery|Packager|Generator/.test(id)) refinery(p, !id.includes('Refinery'))
  else if (/Splitter|Merger/.test(id)) {
    base(p, 1.86, 1.86)
    p.box(orange, 0, 1, 0, 1.86, 1.12, 1.86, 0.11)
    fan(p, 0, 1.57, 0, 0.54)
    for (const s of sides) port(p, s * 0.803, 0, s)
  } else storage(p)
  return p.finish()
}
export function lowDetail(id: string) {
  const p = new Parts(),
    [w, d, h] = footprint(id)
  p.box(ink, 0, h * 0.1, 0, w, h * 0.2, d)
  p.box(orange, 0, h * 0.47, 0, w * 0.89, h * 0.6, d * 0.93)
  p.box(steel, 0, h * 0.86, 0, w * 0.74, h * 0.24, d * 0.76)
  p.box(white, 0, h * 0.83, 0, w * 0.264, h * 0.31, d * 0.776)
  p.box(dark, w * 0.45, h * 0.323, 0, w * 0.125, h * 0.49, d * 0.43)
  return p.finish()
}
