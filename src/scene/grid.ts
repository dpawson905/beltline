import type { Layout } from './layout'

export function foundationGrid(layout: Layout) {
  const pitch = 8
  // Never infer the lattice from a bounding box containing machines or lifts.
  // Anchor a drawing to an actual tile and a save to world coordinates.
  const base = layout.slabs?.reduce(
    (a, b) => (!a || b.y < a.y ? b : a),
    undefined as NonNullable<Layout['slabs']>[number] | undefined,
  )
  const [x, z] =
    layout.gridOrigin ??
    (base ? [base.x - pitch / 2, base.z - pitch / 2] : [-layout.width / 2, -layout.depth / 2])
  return {
    pitch,
    x,
    z,
    y: base?.y ?? 0,
    columns: Math.max(1, Math.round(layout.width / pitch)),
    rows: Math.max(1, Math.round(layout.depth / pitch)),
  }
}
