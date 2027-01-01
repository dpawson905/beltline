import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CurvePath,
  Float32BufferAttribute,
  InstancedMesh,
  LineCurve3,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  QuadraticBezierCurve3,
  Vector3,
} from 'three'
import { Parts, type Point, sides, orange, amber, ink, dark, steel, silver, black } from './geometry'
import type { Fitting } from '../core/routing'
import type { Layout, Line } from './layout'
import { cargoGeometry } from './parts'
import { hazard } from './hardware'
import { MERGER, SPLITTER, trackId, type LocalModels, type LocalModel } from './localModels'

export function rounded(points: Point[], bend = 0.68) {
  const path = new CurvePath<Vector3>()
  const v = points.map((p) => new Vector3(...p))
  let start = v[0]
  for (let i = 1; i < v.length - 1; i++) {
    const a = v[i - 1],
      b = v[i],
      c = v[i + 1]
    const radius = Math.min(bend, b.distanceTo(a) * 0.475, b.distanceTo(c) * 0.475)
    if (radius < 0.01) continue
    const p = b.clone().lerp(a, radius / b.distanceTo(a)),
      q = b.clone().lerp(c, radius / b.distanceTo(c))
    path.add(new LineCurve3(start, p))
    path.add(new QuadraticBezierCurve3(p, b, q))
    start = q
  }
  path.add(new LineCurve3(start, v.at(-1)!))
  return path
}
function track(parts: Parts, line: Line, path: CurvePath<Vector3>, physical: boolean, lite: boolean) {
  const width = physical ? 1.77 : 1,
    height = physical ? 1.62 : 1
  const length = path.getLength()
  const v = path.getPoints(lite ? 3 : 7)
  const side = new Vector3(),
    up = new Vector3(0, 1, 0)
  for (let i = 1; i < v.length; i++) {
    const a = v[i - 1].clone(),
      b = v[i].clone()
    if (a.distanceToSquared(b) < 0.00001) continue
    const tangent = b.clone().sub(a).normalize()
    a.addScaledVector(tangent, -0.013)
    b.addScaledVector(tangent, 0.013)
    side.crossVectors(tangent, up).normalize()
    const beam = (color: number, offset: number, y: number, w: number, h?: number) => {
      const delta = side.clone().multiplyScalar(offset * width)
      delta.y += y * height
      w *= width
      const pa = a.clone().add(delta),
        pb = b.clone().add(delta)
      if (h) {
        const center = pa.clone().lerp(pb, 0.5)
        parts.box(color, center.x, center.y, center.z, pa.distanceTo(pb), h * height, w, 0, [
          0,
          -Math.atan2(tangent.z, tangent.x),
          0,
        ])
      } else parts.beam(color, pa.toArray(), pb.toArray(), w)
    }
    if (line.pipe) {
      beam(steel, 0, 0, 0.281)
      beam(orange, 0, 0.273, 0.036)
    } else {
      beam(dark, 0, -0.093, 0.923, 0.192)
      if (!lite) beam(black, 0, 0.014, 0.79, 0.052)
      for (const s of sides) {
        beam(lite ? silver : steel, s * 0.462, -0.059, 0.09, 0.22)
        if (!lite) beam(silver, s * 0.448, 0.068, 0.092, 0.075)
      }
    }
  }
  if (lite) return
  const n = Math.max(1, Math.round(length / (physical ? 3.8 : 1.52)))
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n
    const q = path.getPoint(t)
    const v = path.getTangent(t)
    const yaw = -Math.atan2(v.z, v.x)
    const angle: Point = [0, yaw, 0]
    if (line.pipe) {
      parts.beam(
        orange,
        q.clone().addScaledVector(v, -0.058).toArray(),
        q.clone().addScaledVector(v, 0.058).toArray(),
        0.31 * width,
      )
      if (!physical) parts.box(ink, q.x, 0.18, q.z, 0.22, 0.33, 0.26, 0, angle)
      continue
    }
    parts.box(
      ink,
      q.x,
      q.y - 0.215 * height,
      q.z,
      0.195 * width,
      0.195 * height,
      1.057 * width,
      physical ? 0 : 0.021,
      angle,
    )
    for (const s of sides) {
      const x = q.x - v.z * 0.452 * s * width,
        z = q.z + v.x * 0.452 * s * width
      parts.box(
        orange,
        x,
        q.y - 0.135 * height,
        z,
        0.136 * width,
        0.245 * height,
        0.147 * width,
        0,
        angle,
      )
      parts.box(amber, x, q.y - 0.02 * height, z, 0.091 * width, 0.05 * height, 0.151 * width, 0, angle)
      parts.box(steel, x, q.y - 0.383 * height, z, 0.128 * width, 0.36 * height, 0.103 * width, 0, angle)
      parts.box(ink, x, q.y - 0.569 * height, z, 0.189 * width, 0.095 * height, 0.14 * width, 0, angle)
    }
  }
}

// Reuse the same two-meter model on every straight section. Only sections
// that touch a bend need their own vertices. Split the span evenly so the
// first and last rails end at the actual planned sockets.
function gameTrack(root: Object3D, model: LocalModel, k: number, runs: CurvePath<Vector3>[]) {
  const src = model.geometry,
    points = src.getAttribute('position'),
    normals = src.getAttribute('normal')
  const colors = src.getAttribute('color'),
    coords = src.getAttribute('uv'),
    second = src.getAttribute('uv1') ?? coords
  const surface = model.materials.find((m) => m.name !== 'Basic')
  const active = src.groups.filter((g) => model.materials[g.materialIndex ?? 0].name !== 'Basic')
  const indices: number[] = []
  for (const g of active)
    for (let i = g.start; i < g.start + g.count; i++) indices.push(src.index!.getX(i))
  if (!indices.length) return
  const straight: Matrix4[] = []
  const curved: { path: CurvePath<Vector3>; j: number; n: number }[] = []
  const start = new Vector3(),
    end = new Vector3(),
    dir = new Vector3()
  for (const path of runs) {
    const length = path.getLength()
    const n = Math.max(1, Math.round(length / (2 * k)))
    path.getPoint(0, start)
    for (let j = 0; j < n; j++) {
      path.getPoint((j + 1) / n, end)
      dir.subVectors(end, start)
      const span = dir.length()
      if (span > 0 && Math.abs(dir.y) < 1e-4 && Math.abs(span - length / n) < 1e-5) {
        const { x, z } = dir.normalize(),
          s = span / 2
        straight.push(
          new Matrix4().set(
            -z * k,
            0,
            -x * s,
            start.x,
            0,
            k,
            0,
            start.y,
            x * k,
            0,
            -z * s,
            start.z,
            0,
            0,
            0,
            1,
          ),
        )
      } else curved.push({ path, j, n })
      start.copy(end)
    }
  }
  const tint = new Float32Array(points.count * 3)
  const swatch = new Color(0x242833)
  for (let i = 0; i < points.count; i++) {
    if (Math.abs(points.getX(i)) < 0.72 && normals.getY(i) > 0.86) swatch.toArray(tint, 3 * i)
    else {
      tint[3 * i] = colors.getX(i)
      tint[3 * i + 1] = colors.getY(i)
      tint[3 * i + 2] = colors.getZ(i)
    }
  }
  const material = surface?.map
    ? surface
    : new MeshStandardMaterial({ vertexColors: true, metalness: 0.36, roughness: 0.48 })
  function add(mesh: Mesh) {
    mesh.castShadow = mesh.receiveShadow = true
    mesh.name = 'Conveyor belt'
    root.add(mesh)
  }
  if (straight.length) {
    const g = src.clone()
    g.clearGroups()
    g.setIndex(indices)
    g.setAttribute('color', new BufferAttribute(tint, 3))
    const mesh = new InstancedMesh(g, material, straight.length)
    straight.forEach((m, i) => mesh.setMatrixAt(i, m))
    add(mesh)
  }
  if (!curved.length) return
  const count = curved.length * points.count
  const vertex = new Float32Array(count * 3),
    color = new Float32Array(count * 3),
    normal = new Float32Array(count * 3)
  const uv = new Float32Array(count * 2),
    uv1 = new Float32Array(count * 2)
  const faces = new Uint32Array(indices.length * curved.length)
  const center = new Vector3()
  for (const [section, { path, j, n }] of curved.entries()) {
    const base = section * points.count
    const transforms = new Map<number, number[]>()
    color.set(tint, base * 3)
    for (let i = 0; i < points.count; i++) {
      const z = points.getZ(i)
      let v = transforms.get(z)
      if (!v) {
        const t = Math.max(0, Math.min(1, (j - z / 2) / n))
        path.getPoint(t, center)
        path.getTangent(t, dir)
        v = [center.x, center.y, center.z, dir.x, dir.z]
        transforms.set(z, v)
      }
      const a = (base + i) * 2,
        b = (base + i) * 3
      uv[a] = coords.getX(i)
      uv[a + 1] = coords.getY(i)
      uv1[a] = second.getX(i)
      uv1[a + 1] = second.getY(i)
      const offset = points.getX(i) * k
      vertex[b] = v[0] - v[4] * offset
      vertex[b + 1] = v[1] + points.getY(i) * k
      vertex[b + 2] = v[2] + v[3] * offset
      const x = normals.getX(i),
        y = normals.getY(i),
        w = normals.getZ(i)
      normal[b] = -v[4] * x - v[3] * w
      normal[b + 1] = y
      normal[b + 2] = v[3] * x - v[4] * w
    }
    for (let i = 0; i < indices.length; i++) faces[section * indices.length + i] = base + indices[i]
  }
  const g = new BufferGeometry()
  for (const [name, array] of Object.entries({ position: vertex, normal, color, uv, uv1 }))
    g.setAttribute(name, new BufferAttribute(array, name.startsWith('uv') ? 2 : 3))
  g.setIndex(new BufferAttribute(faces, 1))
  add(new Mesh(g, material))
}
// Full-size planning symbols for offline use. Their four openings meet
// the actual belts. White identifies a splitter and orange a merger.
function plannedFitting(p: Parts, f: Fitting) {
  const { x, y, z } = f,
    color = f.kind === 'splitter' ? 0xebe8d9 : orange
  p.box(ink, x, y - 0.01, z, 3.88, 1.92, 3.88)
  p.box(steel, x, y - 0.8, z, 4, 0.3, 4)
  p.box(color, x, y + 1.27, z, 3.94, 1.12, 3.94)
  p.box(dark, x, y + 1.82, z, 3.3, 0.14, 3.3)
  p.barrel(steel, x, y + 1.92, z, 1.09, 0.1, 'y', 12)
  p.barrel(color, x, y + 1.99, z, 0.8, 0.12, 'y', 12)
  for (const a of [0, 90, 180, 270]) {
    const r = (Math.PI * a) / 180
    const c = Math.cos(r),
      s = Math.sin(r)
    function panel(shade: number, tx: number, ty: number, w: number, h: number, out: number) {
      p.box(shade, x + c * out - s * tx, y + ty, z + s * out + c * tx, 0.14, h, w, 0, [0, -r, 0])
    }
    const single = a === (f.heading + (f.kind === 'splitter' ? 180 : 0)) % 360
    panel(black, 0, 0.06, 2.33, 1.7, 1.92)
    for (const side of sides) {
      panel(color, side * 1.41, 0.25, 0.54, 2.3, 1.94)
      panel(steel, side * 1.14, 0.1, 0.15, 1.8, 2)
    }
    panel(steel, 0, 0.95, 2.36, 0.18, 2)
    panel(single ? amber : 0x68d0eb, 0, 1.32, 1.5, 0.19, 1.97)
  }
}
function junctions(root: Object3D, layout: Layout, models: LocalModels, k: number) {
  const parts = new Map<string, { pos: Point; yaw: number }[]>()
  for (const fitting of layout.fittings ?? []) {
    const kind = fitting.kind === 'merger' ? MERGER : SPLITTER
    const entries = parts.get(kind) ?? []
    entries.push({
      pos: [fitting.x, fitting.y, fitting.z],
      yaw: (-fitting.heading * Math.PI) / 180 - Math.PI / 2,
    })
    parts.set(kind, entries)
  }
  for (const pos of layout.fittings ? [] : layout.junctions) {
    const here = new Vector3(...pos)
    const incoming: Vector3[] = [],
      outgoing: Vector3[] = []
    for (const line of layout.lines) {
      if (line.points.length < 2) continue
      const [a, b] = line.points
      const end = line.points.at(-1)!,
        prev = line.points.at(-2)!
      if (here.distanceTo(new Vector3(...a)) < 0.08) outgoing.push(new Vector3(...b).sub(here))
      if (here.distanceTo(new Vector3(...end)) < 0.08)
        incoming.push(here.clone().sub(new Vector3(...prev)))
    }
    const merger = incoming.length > outgoing.length
    const kind = merger ? MERGER : SPLITTER
    const entries = parts.get(kind) ?? []
    const dir = (merger ? outgoing : incoming)[0]
    entries.push({ pos, yaw: dir ? -Math.atan2(dir.z, dir.x) - Math.PI / 2 : 0 })
    parts.set(kind, entries)
  }
  for (const [kind, entries] of parts) {
    const model = models.get(kind)!
    const mesh = new InstancedMesh(model.geometry, model.materials, entries.length)
    const m = new Matrix4(),
      scale = new Vector3(k, k, k)
    entries.forEach(({ pos, yaw }, i) =>
      mesh.setMatrixAt(
        i,
        m
          .makeRotationY(yaw)
          .scale(scale)
          .setPosition(...pos),
      ),
    )
    mesh.castShadow = mesh.receiveShadow = true
    root.add(mesh)
  }
}
function elevators(root: Object3D, layout: Layout, models: LocalModels, parts: Parts) {
  const prefix = 'Build_ConveyorLiftMk' + (layout.belt ?? 3) + '_'
  const batches = new Map<string, Matrix4[]>()
  for (const l of layout.lifts ?? []) {
    const low = Math.min(l.start, l.end),
      high = Math.max(l.start, l.end)
    const x = l.x,
      z = l.z
    const inlet = Math.PI / 2 - (l.input * Math.PI) / 180,
      outlet = -Math.PI / 2 - (l.output * Math.PI) / 180
    const bottom = l.start < l.end ? inlet : outlet,
      top = l.start < l.end ? outlet : inlet
    const put = (id: string, y: number, yaw: number) => {
      const name = prefix + id
      const batch = batches.get(name) ?? []
      batch.push(new Matrix4().makeRotationY(yaw).setPosition(x, y, z))
      batches.set(name, batch)
    }
    if (models.has(prefix + 'Bottom') && models.has(prefix + 'Mid') && models.has(prefix + 'Top')) {
      if (!(l.start < l.end ? l.clipStart : l.clipEnd)) put('Bottom', low, bottom)
      if (!(l.start < l.end ? l.clipEnd : l.clipStart)) put('Top', high, top)
      for (let y = low + 2; y < high - 0.1; y += 2) put('Mid', y, bottom)
      for (let y = low + 1; y < high - 0.1; y += 2) put('Shelf', y, bottom)
    } else {
      parts.box(steel, x, (low + high) / 2, z, 1.54, high - low, 1.57, 0.13)
      for (const y of [...(l.clipStart ? [] : [l.start]), ...(l.clipEnd ? [] : [l.end])]) {
        parts.box(ink, x, y, z, 2, 1.56, 2, 0.11)
        parts.box(orange, x, y + 0.73, z, 2.14, 0.35, 2.14, 0.06)
      }
      for (let y = low + 1; y < high - 0.1; y += 2) parts.box(orange, x, y, z, 1.83, 0.36, 1.88, 0.065)
    }
  }
  for (const [name, matrices] of batches) {
    const model = models.get(name)
    if (!model) continue
    const mesh = new InstancedMesh(model.geometry, model.materials, matrices.length)
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m))
    mesh.castShadow = mesh.receiveShadow = true
    root.add(mesh)
  }
}

type Run = { path: CurvePath<Vector3>; count: number; speed: number }
export function conveyors(
  root: Object3D,
  layout: Layout,
  material: MeshStandardMaterial,
  models: LocalModels = new Map(),
) {
  const k = layout.meters
  const native = models.get(trackId(layout.belt ?? 3)),
    runs: CurvePath<Vector3>[] = []
  const paths = layout.lines.map((line) => ({
    line,
    path: rounded(line.points, layout.physical ? 2.25 : 0.68),
  }))
  const sections = paths.reduce(
    (n, { line, path }) =>
      line.pipe ? n : n + Math.max(1, Math.round(path.getLength() / (2 * (k ?? 1)))),
    0,
  )
  const useTrack =
    k && native && k > 0.19 && sections * native.geometry.getAttribute('position').count <= 2500000
  const rigid = new Parts()
  const moves = new Map<string, Run[]>()
  const sparse = sections > 1400 || layout.lines.length > 200
  for (const { line, path } of paths) {
    const length = path.getLength()
    if (length < 0.005) continue
    if (useTrack && !line.pipe) runs.push(path)
    else track(rigid, line, path, !!layout.physical, sparse)
    if (line.pipe || line.rail || line.still) continue
    const count = Math.max(1, Math.round(length / (sparse ? 3.7 : k ? Math.max(k * 1.97, 0.79) : 1.22)))
    // Visual pacing is rate-weighted, independent of the solver's per-minute math.
    const speed = Math.min(2.2, 0.4 + Math.sqrt(line.rate) * 0.067) / length
    const entry = moves.get(line.item) ?? []
    entry.push({ path, count, speed })
    moves.set(line.item, entry)
  }
  elevators(root, layout, models, rigid)
  if (native && k && runs.length) gameTrack(root, native, k, runs)
  if (k && models.has(MERGER) && models.has(SPLITTER)) junctions(root, layout, models, k)
  else if (layout.physical && layout.fittings) for (const f of layout.fittings) plannedFitting(rigid, f)
  else
    for (const [x, y, z] of layout.junctions) {
      rigid.box(ink, x, y - 0.266, z, 1.095, 0.693, 1.089, 0.083)
      rigid.box(steel, x, y - 0.527, z, 1.128, 0.157, 1.13, 0.034)
      rigid.box(orange, x, y + 0.279, z, 1.16, 0.178, 1.161, 0.047)
      rigid.box(dark, x, y + 0.411, z, 0.824, 0.095, 0.824, 0.034)
      hazard(rigid, x, y + 0.475, z, 0.664, 0.214, 'top')
    }
  const frame = new Mesh(rigid.finish(), material)
  frame.receiveShadow = frame.castShadow = true
  root.add(frame)
  const animate: ((time: number) => void)[] = []
  for (const [item, runs] of moves) {
    const imported = models.get(item)
    const size = imported && k ? k : 1
    const scale = new Vector3(size, size, size)
    const mesh = new InstancedMesh(
      imported?.geometry ?? cargoGeometry(item),
      imported?.materials ?? material,
      runs.reduce((n, r) => n + r.count, 0),
    )
    mesh.frustumCulled = false
    mesh.receiveShadow = true
    const mat = new Matrix4(),
      pos = new Vector3(),
      tangent = new Vector3()
    animate.push((time) => {
      let i = 0
      for (const { path, count, speed } of runs) {
        for (let j = 0; j < count; j++) {
          const t = ((j + 0.5) / count + time * speed) % 1
          path.getPoint(t, pos)
          path.getTangent(t, tangent)
          mat.makeRotationY(-Math.atan2(tangent.z, tangent.x))
          mat.scale(scale)
          mat.setPosition(pos.x, pos.y + (imported ? 0.021 : 0.048), pos.z)
          mesh.setMatrixAt(i++, mat)
        }
      }
      mesh.instanceMatrix.needsUpdate = true
    })
    root.add(mesh)
  }
  return (time: number) => {
    for (const move of animate) move(time)
  }
}

// A single batched mesh for save-file splines. No invented contents or flow.
export function worldLines(root: Object3D, lines: Line[], detailed = false) {
  if (detailed && lines.length > 0 && lines.length < 180) {
    const p = new Parts()
    for (const l of lines)
      for (let i = 1; i < l.points.length; i++) {
        const a = l.points[i - 1],
          b = l.points[i]
        const len = Math.hypot(a[0] - b[0], a[2] - b[2])
        if (len < 0.01 && Math.abs(a[1] - b[1]) < 0.01) continue
        if (l.wire) {
          p.beam(ink, a, b, 0.095)
          continue
        }
        if (l.pipe) {
          p.beam(steel, a, b, 1)
          continue
        }
        if (!len) {
          p.beam(steel, a, b, 1.45)
          continue
        }
        const ux = (b[2] - a[2]) / len,
          uz = -(b[0] - a[0]) / len
        const at = (v: Point, d: number, y: number): Point => [v[0] + ux * d, v[1] + y, v[2] + uz * d]
        const width = l.rail ? 1.19 : 0.8
        for (const side of [-1, 1]) {
          p.beam(steel, at(a, side * width, 0), at(b, side * width, 0), l.rail ? 0.24 : 0.17)
          if (!l.rail) p.beam(orange, at(a, side * width, -0.18), at(b, side * width, -0.18), 0.1)
        }
        for (let j = -0.6; j < 0.78; j += 0.39)
          if (!l.rail) p.beam(ink, at(a, j, -0.15), at(b, j, -0.15), 0.4)
        if (l.rail)
          for (let j = 0; j < len; j += 2.2) {
            const pos = a.map((q, i) => q + ((b[i] - q) * j) / len) as Point
            p.beam(dark, at(pos, -1.62, -0.28), at(pos, 1.62, -0.28), 0.34)
          }
      }
    const frame = new Mesh(
      p.finish(),
      new MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.27 }),
    )
    frame.castShadow = frame.receiveShadow = true
    root.add(frame)
    return
  }
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  for (const line of lines) {
    const color = new Color(
      line.wire ? 0x453b36 : line.rail ? 0x242d3f : line.pipe ? 0xb9783f : 0x515865,
    )
    for (let i = 1; i < line.points.length; i++) {
      const [x, y, z] = line.points[i - 1],
        [u, v, w] = line.points[i]
      const l = Math.hypot(x - u, z - w)
      const d = (line.wire ? 0.1 : line.rail ? 1.12 : 0.42) / (l || 1)
      const a = l ? d * (w - z) : d,
        b = l ? d * (x - u) : d
      const offset = positions.length / 3
      positions.push(x + a, y, z + b, u + a, v, w + b, u - a, v, w - b, x - a, y, z - b)
      for (let j = 0; j < 4; j++) colors.push(color.r, color.g, color.b)
      indices.push(offset, offset + 1, offset + 2, offset + 2, offset + 3, offset)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  root.add(new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true, side: 2 })))
}

export function worldBase(root: Object3D, layout: Layout) {
  const slabs = layout.slabs ?? []
  if (!slabs.length) return
  const mesh = new InstancedMesh(
    new BoxGeometry(),
    new MeshStandardMaterial({ color: 0x8a909c }),
    slabs.length,
  )
  const mat = new Matrix4()
  slabs.forEach((s, i) =>
    mesh.setMatrixAt(
      i,
      mat
        .makeRotationY(s.yaw ?? 0)
        .scale(new Vector3(s.w - 0.06, s.h ?? 0.38, s.d - 0.06))
        .setPosition(s.x, s.y - (s.h ?? 0.38) / 2, s.z),
    ),
  )
  mesh.receiveShadow = true
  root.add(mesh)
}
