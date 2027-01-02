import type { Panel } from '../scene/layout'
import type { ShellPart, World } from './data'

const DEPTH = 0.3,
  BEAM = 1
type Kind = Omit<Panel, 'at' | 'turn'> & { shift: [number, number, number] }

// The game puts walls on their lower edge, and floors, ramps and rounded parts around their
// middle. Walls run sideways. Ramps go down in the direction they are turned.
function kindOf(type: string, [length, height, radius]: number[]): Kind | undefined {
  if (type === 'Build_GlassFlat' || type === 'Build_GlassCurved') {
    const r = radius || (type === 'Build_GlassCurved' ? 16 : 0)
    const l = length || (r ? (r * Math.PI) / 6 : 8),
      h = height || 4
    return r
      ? {
          shape: 'arc',
          look: 'glass',
          size: [0.1, h, 1],
          radius: r,
          sweep: l / r,
          shift: [-r, 0, h / 2],
        }
      : { shape: 'box', look: 'glass', size: [0.1, h, l], shift: [0, 0, h / 2] }
  }
  if (type.includes('Beam')) {
    const l = length || 4
    return { shape: 'box', look: 'beam', size: [l, BEAM, BEAM], shift: [l / 2, 0, 0] }
  }
  if (type.includes('Railing'))
    return { shape: 'box', look: 'beam', size: [0.1, 1, 4], shift: [0, 0, 0.5] }
  const found = type.match(/(\d+)x(\d+)(?:x(half|\d+))?/)
  if (!found) return
  const a = Number(found[1]),
    b = Number(found[2]),
    c = found[3] === 'half' ? 0.5 : found[3] ? Number(found[3]) : undefined
  const look = /Glass|Window/.test(type) ? 'glass' : 'wall'
  if (/RoundedWall/.test(type))
    return {
      shape: 'arc',
      look,
      size: [DEPTH, c ?? 4, 1],
      radius: a,
      sweep: Math.PI / 2,
      shift: [-a / 2, -a / 2, 0],
    }
  if (/WallRamp|Wall.*_Tris_/.test(type))
    return { shape: 'gable', look, size: [DEPTH, b, a], shift: [0, 0, b / 2] }
  if (type.includes('Wall')) return { shape: 'box', look, size: [DEPTH, b, a], shift: [0, 0, b / 2] }
  if (type.includes('Round'))
    return { shape: 'quarter', look: 'floor', size: [a, c ?? 1, b], shift: [0, 0, 0] }
  if (/Ramp|Stair/.test(type))
    return {
      shape: type.includes('Inverted') ? 'under' : 'ramp',
      look: 'floor',
      size: c === undefined ? [a, b, 8] : [a, c, b],
      shift: [0, 0, 0],
    }
  if (type.includes('Found'))
    return { shape: 'box', look: 'floor', size: [b, c ?? 1, a], shift: [0, 0, 0] }
}

function place(part: ShellPart, { shift, ...kind }: Kind, [ox, oy, oz]: readonly number[]): Panel {
  const [x, y, z, a, b, c, d] = part
  const [u, v, w] = shift
  // Turn the way from the part's own origin to its middle.
  const i = 2 * (b * w - c * v),
    j = 2 * (c * u - a * w),
    k = 2 * (a * v - b * u)
  return {
    ...kind,
    at: [
      x + u + d * i + b * k - c * j - ox,
      z + w + d * k + a * j - b * i - oz,
      y + v + d * j + c * i - a * k - oy,
    ],
    turn: [a, b, c, d],
  }
}

/** Walls, glass, beams, ramps and small floors of a save, relative to an origin. */
export function panels(world: World, origin: { x: number; y: number; z: number }): Panel[] {
  const o = [origin.x, origin.y, origin.z]
  const list: Panel[] = []
  for (const { type, parts } of world.shell ?? [])
    for (const part of parts) {
      const kind = kindOf(type, part.slice(7))
      if (kind) list.push(place(part, kind, o))
    }
  return list
}
