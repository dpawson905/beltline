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
  lifts?: (Lift & { clipStart?: boolean; clipEnd?: boolean })[]
  fittings?: Fitting[]
}
