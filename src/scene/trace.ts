import { Box3, ConeGeometry, Group, Mesh, MeshBasicMaterial, Ray, TubeGeometry, Vector3 } from 'three'
import type { Layout } from './layout'
import { rounded } from './conveyors'

// Only select visible fittings. A ray through a roof slab should never
// choose an unseen splitter or lift on another deck.
export function hardware(layout: Layout) {
  const targets: { id: string; box: Box3 }[] = []
  const floors: Box3[] = []
  const box = (x: number, y: number, z: number, dx: number, dy: number, dz: number) =>
    new Box3(new Vector3(x - dx, y - dy, z - dz), new Vector3(x + dx, y + dy, z + dz))
  if (!layout.fittings?.length && !layout.lifts?.length) return () => undefined
  for (const t of layout.slabs ?? []) floors.push(box(t.x, t.y - 0.5, t.z, t.w / 2, 0.5, t.d / 2))
  for (const t of layout.fittings ?? [])
    targets.push({ id: t.id, box: box(t.x, t.y + 0.5, t.z, 2, 1.5, 2) })
  for (const t of layout.lifts ?? [])
    targets.push({
      id: t.id,
      box: box(t.x, (t.start + t.end) / 2 + 0.4, t.z, 1.15, Math.abs(t.end - t.start) / 2 + 1.12, 1.15),
    })
  return (ray: Ray, distance = Infinity) => {
    let selected: string | undefined
    const point = new Vector3()
    for (const target of targets) {
      if (!ray.intersectBox(target.box, point)) continue
      const t = point.distanceTo(ray.origin)
      if (t < distance) {
        selected = target.id
        distance = t
      }
    }
    if (selected)
      for (const tile of floors) {
        if (ray.intersectBox(tile, point) && point.distanceTo(ray.origin) < distance) return
      }
    return selected
  }
}

// The overlay is intentionally visible through the other decks while
// tracing. Follow the exact curve used for the belt and its cargo.
export function traceLinks(layout: Layout, id: string) {
  const root = new Group()
  const material = (color: number, opacity: number) =>
    new MeshBasicMaterial({
      color,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      opacity,
      toneMapped: false,
    })
  const up = new Vector3(0, 1, 0)
  function link(points: [number, number, number][], color: number) {
    const path = rounded(points, 2.25)
    const length = path.getLength()
    if (length < 0.1) return
    const steps = Math.max(12, Math.min(180, Math.ceil(length * 2)))
    const radius = Math.min(0.215, Math.max(0.145, layout.width * 0.0029))
    for (const outside of [true, false]) {
      const line = new Mesh(
        new TubeGeometry(path, steps, radius * (outside ? 1.6 : 1), 6),
        material(outside ? 0x091019 : color, outside ? 0.44 : 0.95),
      )
      line.renderOrder = outside ? 100 : 101
      root.add(line)
    }
    const arrow = new Mesh(
      new ConeGeometry(radius * 2.95, Math.min(1.5, length * 0.35), 10),
      material(color, 1),
    )
    arrow.quaternion.setFromUnitVectors(up, path.getTangent(0.53).normalize())
    arrow.position.copy(path.getPoint(0.53))
    arrow.renderOrder = 102
    root.add(arrow)
  }
  for (const l of layout.lines)
    if (l.to === id || l.from === id) link(l.points, l.to === id ? 0x46f2ff : 0xff8c25)
  const p = layout.fittings?.find((f) => f.id === id)
  const l = layout.lifts?.find((f) => f.id === id)
  if (l)
    link(
      [
        [l.x, l.start, l.z],
        [l.x, l.end, l.z],
      ],
      0xffffff,
    )
  for (const item of p
    ? [p]
    : l
      ? [
          { x: l.x, y: l.start, z: l.z },
          { x: l.x, y: l.end, z: l.z },
        ]
      : []) {
    const r = p ? 2.45 : 1.5
    const loop: [number, number, number][] = Array.from({ length: 37 }, (_, i) => [
      item.x + r * Math.cos((i * Math.PI) / 18),
      item.y + 0.08,
      item.z + r * Math.sin((i * Math.PI) / 18),
    ])
    const ring = new Mesh(new TubeGeometry(rounded(loop, 0.05), 72, 0.135, 6), material(0xffffff, 0.95))
    ring.renderOrder = 103
    root.add(ring)
  }
  return root
}
