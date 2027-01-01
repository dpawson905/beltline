import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DodecahedronGeometry,
  Euler,
  Float32BufferAttribute,
  Matrix4,
  Quaternion,
  TorusGeometry,
  Vector3,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

export type Point = [number, number, number]
export const PI = Math.PI
export const sides = [-1, 1] as const
export const ink = 0x18202a,
  dark = 0x303641,
  steel = 0x69717e,
  silver = 0xbfc4ca,
  white = 0xe6e6de,
  black = 0x090f16,
  orange = 0xff8007,
  amber = 0xfab32b,
  rust = 0xce5107,
  gold = 0xffbf13,
  mint = 0x20ff95

const cube = new BoxGeometry()
const rock = new DodecahedronGeometry(1, 0)
const unitY = new Vector3(0, 1, 0)
const norm = new Vector3(),
  pos = new Vector3(),
  rot = new Quaternion(),
  size = new Vector3(),
  m = new Matrix4()
const cyl = new Map<number, CylinderGeometry>()

// Bake a machine's rigid parts into one indexed, vertex-colored mesh. Instances
// share this geometry regardless of the number of machines on the floor.
export class Parts {
  private positions: number[] = []
  private normals: number[] = []
  private colors: number[] = []
  private indices: number[] = []

  append(
    geometry: BufferGeometry,
    color: number,
    at: Point,
    scale: Point = [1, 1, 1],
    angle: Point | Quaternion = [0, 0, 0],
  ) {
    const c = new Color(color)
    const v = geometry.getAttribute('position'),
      n = geometry.getAttribute('normal')
    const offset = this.positions.length / 3
    if (angle instanceof Quaternion) rot.copy(angle)
    else rot.setFromEuler(new Euler(...angle))
    m.compose(pos.set(...at), rot, size.set(...scale))
    const boost = color === mint ? 2.1 : color === 0xffedaf ? 1.65 : 1
    for (let i = 0; i < v.count; i++) {
      pos.fromBufferAttribute(v, i).applyMatrix4(m)
      norm.fromBufferAttribute(n, i).divide(size).applyQuaternion(rot).normalize()
      this.positions.push(pos.x, pos.y, pos.z)
      this.normals.push(norm.x, norm.y, norm.z)
      this.colors.push(c.r * boost, c.g * boost, c.b * boost)
    }
    const index = geometry.index
    if (index) for (let i = 0; i < index.count; i++) this.indices.push(index.getX(i) + offset)
    else for (let i = 0; i < v.count; i++) this.indices.push(i + offset)
    return this
  }

  box(
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    radius = 0,
    angle: Point = [0, 0, 0],
  ) {
    if (radius > 0) {
      const geo = new RoundedBoxGeometry(w, h, d, 1, radius)
      this.append(geo, color, [x, y, z], [1, 1, 1], angle)
      geo.dispose()
    } else this.append(cube, color, [x, y, z], [w, h, d], angle)
    return this
  }
  barrel(
    color: number,
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    axis: 'x' | 'y' | 'z' = 'y',
    faces = 16,
  ) {
    if (!cyl.has(faces)) cyl.set(faces, new CylinderGeometry(1, 1, 1, faces))
    return this.append(
      cyl.get(faces)!,
      color,
      [x, y, z],
      [r, h, r],
      axis === 'z' ? [PI / 2, 0, 0] : axis === 'x' ? [0, 0, PI / 2] : [0, 0, 0],
    )
  }
  beam(color: number, a: Point, b: Point, w: number, depth?: number) {
    const end = new Vector3(...b),
      start = new Vector3(...a),
      length = end.distanceTo(start)
    if (length < 0.00001) return this
    const midpoint = start.clone().lerp(end, 0.5).toArray() as Point
    const q = new Quaternion().setFromUnitVectors(unitY, end.sub(start).normalize())
    if (depth) return this.append(cube, color, midpoint, [w, length, depth], q)
    if (!cyl.has(10)) cyl.set(10, new CylinderGeometry(1, 1, 1, 10))
    return this.append(cyl.get(10)!, color, midpoint, [w, length, w], q)
  }
  tube(color: number, pts: Point[], r: number) {
    for (let i = 1; i < pts.length; i++) this.beam(color, pts[i - 1], pts[i], r)
    return this
  }
  ring(color: number, p: Point, r: number, t: number, axis: 'x' | 'y' | 'z' = 'y') {
    const geo = new TorusGeometry(r, t, 8, 28)
    this.append(
      geo,
      color,
      p,
      [1, 1, 1],
      axis === 'x' ? [0, PI / 2, 0] : axis === 'y' ? [PI / 2, 0, 0] : [0, 0, 0],
    )
    geo.dispose()
    return this
  }
  rock(color: number, p: Point, s: Point, angle: Point) {
    return this.append(rock, color, p, s, angle)
  }
  finish() {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normals, 3))
    geometry.setAttribute('color', new Float32BufferAttribute(this.colors, 3))
    geometry.setIndex(this.indices)
    geometry.computeBoundingSphere()
    return geometry
  }
}

export function seeded(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
