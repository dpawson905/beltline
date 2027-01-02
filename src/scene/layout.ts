import type { Lift, Fitting } from '../core/routing'
import type { Point } from './geometry'

export type MachinePlacement = {
  id: string
  machine: string
  key: string
  output?: string
  x: number
  z: number
  y?: number
  yaw?: number
  scale?: Point
  quantity?: number
  tint?: number
}
export type Line = {
  from?: string
  to?: string
  item: string
  points: Point[]
  rate: number
  tier?: number
  wire?: boolean
  pipe?: boolean
  rail?: boolean
  still?: boolean
}
export type Floor = { x: number; z: number; w: number; d: number; y: number; yaw?: number; h?: number }
// A wall, beam or other part around the machines. `turn` is the game's own quaternion.
export type Panel = {
  shape: 'box' | 'ramp' | 'under' | 'gable' | 'quarter' | 'arc'
  look: 'wall' | 'glass' | 'beam' | 'floor'
  // The middle of the part, and how long it is along its own axes: forward, up and sideways.
  at: Point
  turn: [number, number, number, number]
  size: Point
  // An arc runs around a point this far behind its middle.
  radius?: number
  sweep?: number
}
// The land around a world, seen from above. `paint` draws it, and again as sharper pictures arrive.
export type Ground = {
  x: number
  z: number
  span: number
  size: number
  heights: Float32Array
  paint: (changed: () => void) => { canvas: HTMLCanvasElement; stop: () => void }
}
// Which way things move along a belt or pipe.
export type Flow = { points: Point[]; pipe: boolean }
export type Street = {
  start: Point
  target: Point
  radius: number
  land?: { size: number; heights: Float32Array; colors: Uint8ClampedArray; grid: boolean }
}
export type Layout = {
  width: number
  depth: number
  height: number
  deckCount?: number
  spread?: boolean
  gridOrigin?: [number, number]
  machines: MachinePlacement[]
  lines: Line[]
  grouped: boolean
  belt?: number
  meters?: number
  slabs?: Floor[]
  junctions: Point[]
  world?: boolean
  detailed?: boolean
  physical?: boolean
  street?: Street
  proposals?: Layout[]
  panels?: Panel[]
  ground?: Ground
  // Where to look first, and how wide that is. Without it, everything fits.
  focus?: { at: Point; size: number }
  directions?: Flow[]
  lifts?: (Lift & { clipStart?: boolean; clipEnd?: boolean })[]
  fittings?: Fitting[]
}
