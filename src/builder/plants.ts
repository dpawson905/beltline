// The places a build takes up, so the trees and bushes there can make way.
import type { Work } from './live.ts'

export type Area = { x: number; y: number; low: number; high: number; half: number }
export type Plants = { trees: number; others: number }
const HALF = 4,
  // Room above a floor or a road for walking and driving.
  ROOM = 8,
  // A floor or road is 1 m thick, and ramps reach lower.
  UNDER = 2

type Point = { x: number; y: number; z: number; tx: number; ty: number }
const around = (x: number, y: number, z: number): Area => ({
  x,
  y,
  low: z - UNDER,
  high: z + ROOM,
  half: HALF,
})
export const areasOf = ({ steps }: Work): Area[] =>
  steps.flatMap((s) => {
    if (s.tool === 'build' && s.at && /Foundation|Ramp/.test(s.type ?? ''))
      return [around(s.at.x, s.at.y, s.at.z)]
    if (s.tool !== 'build_road') return []
    const points = s.input.points as Point[],
      width = s.input.width as number
    return points.slice(1).flatMap((b, i) => {
      // Halfway between two points, once for each lane.
      const a = points[i],
        long = Math.hypot(b.x - a.x, b.y - a.y)
      return Array.from({ length: width }, (_, n) => {
        const aside = (n - (width - 1) / 2) * HALF * 2
        return around(
          (a.x + b.x) / 2 - ((b.y - a.y) / long) * aside,
          (a.y + b.y) / 2 + ((b.x - a.x) / long) * aside,
          (a.z + b.z) / 2,
        )
      })
    })
  })

// The game files even palms under bushes, so they are all just plants here.
export const plantText = ({ trees, others }: Plants) =>
  trees + others === 1 ? '1 plant' : `${trees + others} plants`
