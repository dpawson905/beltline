import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  ConeGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Object3D,
} from 'three'
import type { Floor, Flow, Ground, Layout, Panel } from './layout'

/** The land, with the map's own picture on it. */
export function land(root: Object3D, g: Ground, redraw: () => void) {
  const { size, span, heights } = g
  const position = new Float32Array(size * size * 3),
    uv = new Float32Array(size * size * 2),
    index: number[] = []
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      const i = row * size + col,
        u = col / (size - 1),
        v = row / (size - 1)
      position.set([g.x + (u - 0.5) * span, heights[i] || 0, g.z + (v - 0.5) * span], i * 3)
      uv.set([u, 1 - v], i * 2)
      if (!row || !col) continue
      const a = i - size - 1,
        b = i - size,
        c = i - 1
      if ([a, b, c, i].every((n) => Number.isFinite(heights[n]))) index.push(a, c, b, b, c, i)
    }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  const picture = g.paint(() => {
    map.needsUpdate = true
    redraw()
  })
  const map = new CanvasTexture(picture.canvas)
  map.colorSpace = SRGBColorSpace
  map.anisotropy = 8
  const mesh = new Mesh(geometry, new MeshLambertMaterial({ map, color: 0xbcbcbc, side: DoubleSide }))
  mesh.receiveShadow = true
  root.add(mesh)
  return { mesh, stop: picture.stop }
}

/** The corner from which the land hides the least of a building. */
export function openSide(g: Ground, { at: [x, y, z], size }: NonNullable<Layout['focus']>) {
  const { heights, span } = g
  const height = (u: number, v: number) => {
    const col = Math.round(((u - g.x) / span + 0.5) * (g.size - 1)),
      row = Math.round(((v - g.z) / span + 0.5) * (g.size - 1))
    return col < 0 || row < 0 || col >= g.size || row >= g.size ? NaN : heights[row * g.size + col]
  }
  const hidden = ([a, b]: readonly [number, number]) => {
    let n = 0
    for (const u of [-0.3, 0, 0.3])
      for (const v of [-0.3, 0, 0.3])
        for (const h of [-0.2, 0, 0.2])
          for (let d = 2; d < 300; d += 3)
            if (height(x + u * size + a * d, z + v * size + b * d) > y + h * size + d) {
              n++
              break
            }
    return n
  }
  const sides = [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const // prettier-ignore
  return sides.reduce((best, s) => (hidden(s) < hidden(best) ? s : best))
}

// Shapes one meter in every direction around their middle: x forward, y up and z sideways.
function prism(corners: [number, number][], forward: boolean) {
  const at = ([a, b]: [number, number], side: number) => (forward ? [a, b, side] : [side, b, a])
  const list: number[] = []
  for (const s of [-0.5, 0.5]) for (const c of corners) list.push(...at(c, s))
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i],
      b = corners[(i + 1) % corners.length]
    list.push(
      ...at(a, -0.5),
      ...at(b, -0.5),
      ...at(b, 0.5),
      ...at(a, -0.5),
      ...at(b, 0.5),
      ...at(a, 0.5),
    )
  }
  return shaped(list)
}
function shaped(list: number[]) {
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(list, 3))
  g.computeVertexNormals()
  return g
}
// Part of a ring around the middle, one meter high. Without an inner edge it is a slice.
function ring(inner: number, outer: number, from: number, to: number) {
  const n = Math.max(3, Math.ceil(((to - from) * 180) / Math.PI / 6)),
    list: number[] = []
  const at = (r: number, i: number, y: number) => {
    const a = from + ((to - from) * i) / n
    return [Math.cos(a) * r, y, Math.sin(a) * r]
  }
  const face = (a: number[], b: number[], c: number[], d: number[]) =>
    list.push(...a, ...b, ...c, ...a, ...c, ...d)
  for (let i = 0; i < n; i++) {
    for (const y of [-0.5, 0.5])
      face(at(inner, i, y), at(outer, i, y), at(outer, i + 1, y), at(inner, i + 1, y))
    for (const r of inner ? [inner, outer] : [outer])
      face(at(r, i, -0.5), at(r, i + 1, -0.5), at(r, i + 1, 0.5), at(r, i, 0.5))
  }
  for (const i of [0, n])
    face(at(inner, i, -0.5), at(outer, i, -0.5), at(outer, i, 0.5), at(inner, i, 0.5))
  return shaped(list)
}
function shapeOf(p: Panel): BufferGeometry {
  if (p.shape === 'ramp')
    return prism([[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5]], true) // prettier-ignore
  if (p.shape === 'under')
    return prism([[-0.5, 0.5], [0.5, 0.5], [0.5, -0.5]], true) // prettier-ignore
  if (p.shape === 'gable')
    return prism([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5]], false) // prettier-ignore
  if (p.shape === 'quarter') return ring(0, 1, 0, Math.PI / 2).translate(-0.5, 0, -0.5)
  if (p.shape === 'arc') {
    const r = p.radius!,
      half = p.sweep! / 2,
      // Rounded walls fill the quarter between their own two axes.
      turn = p.look === 'glass' ? 0 : half
    return ring(r - p.size[0], r, turn - half, turn + half)
  }
  return new BoxGeometry()
}

const LOOKS = {
  wall: { color: 0xaab1bb, clear: 0.15, solid: 1 },
  floor: { color: 0x8f969f, clear: 0.24, solid: 1 },
  beam: { color: 0x6d737c, clear: 0.55, solid: 1 },
  glass: { color: 0x86b4d3, clear: 0.15, solid: 0.34 },
}
/** The building around the machines. It can be looked through, or drawn solid. */
export function building(root: Object3D, panels: Panel[], slabs: Floor[]) {
  const group = new Group(),
    floors = new Group()
  const batches = new Map<string, Panel[]>()
  for (const p of panels) {
    const key = [p.look, p.shape, p.shape === 'arc' ? [p.radius, p.sweep, p.size[0]] : ''].join()
    batches.set(key, [...(batches.get(key) ?? []), p])
  }
  const materials = (Object.keys(LOOKS) as (keyof typeof LOOKS)[]).map((look) => {
    const m = new MeshStandardMaterial({
      color: LOOKS[look].color,
      roughness: look === 'glass' ? 0.2 : 0.8,
      side: DoubleSide,
    })
    return [look, m] as const
  })
  const paint = new Map(materials)
  const m = new Matrix4(),
    size = new Matrix4(),
    swap = new Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1),
    turn = new Quaternion()
  for (const list of batches.values()) {
    const mesh = new InstancedMesh(shapeOf(list[0]), paint.get(list[0].look)!, list.length)
    list.forEach((p, i) => {
      // The game's height is its third axis, here it is the second.
      m.makeRotationFromQuaternion(turn.set(...p.turn))
        .premultiply(swap)
        .multiply(swap)
      if (p.shape === 'arc') size.makeScale(1, p.size[1], 1)
      else size.makeScale(...p.size)
      mesh.setMatrixAt(i, m.multiply(size).setPosition(...p.at))
    })
    mesh.receiveShadow = true
    group.add(mesh)
  }
  if (slabs.length) {
    const mesh = new InstancedMesh(new BoxGeometry(), paint.get('floor')!, slabs.length)
    slabs.forEach((s, i) => {
      const h = s.h ?? 0.4
      m.makeRotationY(s.yaw ?? 0).multiply(size.makeScale(s.w - 0.05, h, s.d - 0.05))
      mesh.setMatrixAt(i, m.setPosition(s.x, s.y - h / 2, s.z))
    })
    floors.add(mesh)
  }
  root.add(group, floors)
  return (solid: boolean) => {
    for (const [look, material] of materials) {
      const opacity = LOOKS[look][solid ? 'solid' : 'clear']
      material.opacity = opacity
      material.transparent = opacity < 1
      material.depthWrite = opacity === 1
      material.needsUpdate = true
    }
    // Solid floors have their own look.
    floors.visible = !solid
  }
}

const APART = 4
// How far apart things can be for each spot to stay. The fewest that still cover
// everything last longest, and close up they all show.
function spread(spots: { at: Vector3; gap: number }[]) {
  for (let gap = 1024; gap >= APART; gap /= 2) {
    const cells = new Map<string, Vector3[]>()
    const cell = (v: Vector3, i = 0, j = 0, k = 0) =>
      [Math.floor(v.x / gap) + i, Math.floor(v.y / gap) + j, Math.floor(v.z / gap) + k].join()
    const keep = (v: Vector3) => {
      const key = cell(v)
      cells.set(key, [...(cells.get(key) ?? []), v])
    }
    for (const s of spots) if (s.gap) keep(s.at)
    const near = [-1, 0, 1]
    for (const s of spots) {
      if (s.gap) continue
      const taken = near.some((i) =>
        near.some((j) =>
          near.some((k) => cells.get(cell(s.at, i, j, k))?.some((v) => v.distanceTo(s.at) < gap)),
        ),
      )
      if (taken) continue
      s.gap = gap
      keep(s.at)
    }
  }
  for (const s of spots) s.gap ||= APART
}
/** Arrows along belts and pipes. They keep their size on screen, and thin out from far away. */
export function arrows(root: Object3D, flows: Flow[]) {
  const spots: { at: Vector3; way: Vector3; gap: number; pipe: boolean }[] = []
  for (const { points, pipe } of flows) {
    const p = points.map((q) => new Vector3(...q))
    const length = p.reduce((n, q, i) => n + (i ? q.distanceTo(p[i - 1]) : 0), 0)
    if (length < 0.5) continue
    const count = Math.max(1, Math.floor(length / APART))
    let walked = 0,
      next = 0
    for (let i = 1; i < p.length; i++) {
      const way = p[i].clone().sub(p[i - 1]),
        step = way.length()
      if (step < 1e-4) continue
      way.divideScalar(step)
      for (; next < count; next++) {
        const at = ((next + 0.5) * length) / count
        if (at > walked + step + 1e-6) break
        const spot = p[i - 1].clone().addScaledVector(way, at - walked)
        spot.y += pipe ? 0.75 : 0.45
        spots.push({ at: spot, way, gap: 0, pipe })
      }
      walked += step
    }
  }
  spread(spots)
  if (!spots.length) return
  const size = { value: 1 },
    gap = { value: 0 }
  const geometry = new ConeGeometry(0.42, 1, 10)
  geometry.setAttribute(
    'gap',
    new InstancedBufferAttribute(
      Float32Array.from(spots, (s) => s.gap),
      1,
    ),
  )
  const material = new MeshBasicMaterial()
  material.onBeforeCompile = (shader) => {
    shader.uniforms.size = size
    shader.uniforms.least = gap
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float gap;uniform float size;uniform float least;',
      )
      .replace('#include <begin_vertex>', 'vec3 transformed=position*(gap<least?0.:size);')
  }
  const mesh = new InstancedMesh(geometry, material, spots.length)
  const m = new Matrix4(),
    q = new Quaternion(),
    up = new Vector3(0, 1, 0),
    one = new Vector3(1, 1, 1)
  spots.forEach((s, i) => {
    mesh.setMatrixAt(i, m.compose(s.at, q.setFromUnitVectors(up, s.way), one))
    mesh.setColorAt(i, material.color.clone().set(s.pipe ? 0x49b7f2 : 0xff9a1f))
  })
  mesh.frustumCulled = false
  root.add(mesh)
  return (pixelsPerMeter: number) => {
    // About 13 pixels long, but never bigger than a belt needs up close.
    size.value = Math.max(1.1, 13 / pixelsPerMeter)
    gap.value = size.value * 3
  }
}
