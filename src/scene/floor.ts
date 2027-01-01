import {
  BufferGeometry,
  Float32BufferAttribute,
  CanvasTexture,
  Color,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  ShaderMaterial,
  InstancedMesh,
  Matrix4,
  DoubleSide,
  Vector2,
  Vector3,
} from 'three'
import { Parts, seeded, sides, steel, ink, silver } from './geometry'
import { hazard } from './hardware'
import type { Layout } from './layout'
import { deckContacts } from './shadows'
import { foundationGrid } from './grid'
import { footprint } from './dimensions'
import { FOUNDATION, type LocalModels } from './localModels'

export function platform(
  root: Object3D,
  layout: Layout,
  material: MeshStandardMaterial,
  models?: LocalModels,
) {
  const { width, depth } = layout
  const floor = models?.get(FOUNDATION)
  const k = layout.meters
  if (layout.slabs?.length) {
    const slabs = layout.slabs
    if (floor) {
      const instances = new InstancedMesh(floor.geometry, floor.materials, slabs.length)
      const mat = new Matrix4()
      slabs.forEach((s, i) =>
        instances.setMatrixAt(
          i,
          mat
            .makeRotationY(s.yaw ?? 0)
            .scale(new Vector3(s.w / 8, s.h ?? 1, s.d / 8))
            .setPosition(s.x, s.y - (s.h ?? 1) * 0.5 - 0.03, s.z),
        ),
      )
      instances.receiveShadow = true
      root.add(instances)
    } else {
      const parts = new Parts()
      for (const s of slabs) {
        parts.box(steel, s.x, s.y - 0.52, s.z, s.w - 0.05, 0.95, s.d - 0.05, 0.08)
        parts.box(0x88858a, s.x, s.y - 0.08, s.z, s.w - 0.12, 0.16, s.d - 0.12, 0.05)
      }
      const deck = new Mesh(parts.finish(), material)
      deck.receiveShadow = true
      root.add(deck)
    }
    if (!layout.world) contact(root, layout)
    return
  }
  const { pitch, columns: nx, rows: nz } = foundationGrid(layout)
  if (floor && k) {
    const deck = new InstancedMesh(floor.geometry, floor.materials, nx * nz)
    const mat = new Matrix4()
    for (let ix = 0; ix < nx; ix++)
      for (let iz = 0; iz < nz; iz++) {
        mat
          .makeScale(k, k, k)
          .setPosition(-width / 2 + (ix + 0.5) * pitch, -0.53 * k, -depth / 2 + (iz + 0.5) * pitch)
        deck.setMatrixAt(ix * nz + iz, mat)
      }
    deck.receiveShadow = true
    root.add(deck)
    contact(root, layout)
    return
  }
  const p = new Parts(),
    rng = seeded(110)
  const cols = nx,
    rows = nz
  const w = pitch,
    d = pitch
  const detailed = cols * rows < 190
  p.box(ink, 0, -0.421, 0, width - 0.06, 0.559, depth - 0.06, 0.07)
  for (let col = 0; col < cols; col++)
    for (let row = 0; row < rows; row++) {
      const x = -width / 2 + (col + 0.5) * w,
        z = -depth / 2 + (row + 0.5) * d
      const color = [0x88858a, 0x838084, 0x858488, 0x8b8a8e][Math.floor(rng() * 4)]
      p.box(steel, x, -0.372, z, w - 0.064, 0.59, d - 0.064, detailed ? 0.051 : 0)
      p.box(0x5d5e69, x, -0.115, z, w - 0.034, 0.106, d - 0.034)
      p.box(color, x, -0.056, z, w - 0.036, 0.111, d - 0.036, detailed ? 0.039 : 0)
      if (detailed) {
        for (const a of sides)
          for (const b of sides) {
            const sx = x + a * (w / 2 - 0.167),
              sz = z + b * (d / 2 - 0.167)
            p.barrel(ink, sx, 0.003, sz, 0.044, 0.015, 'y', 8)
            p.barrel(silver, sx, 0.014, sz, 0.026, 0.013, 'y', 6)
          }
        if ((row === rows - 1 || row === 0) && (col === 0 || col === cols - 1 || col % 4 === 0)) {
          const s = row === rows - 1 ? 1 : -1
          p.box(0x52535e, x, 0.004, z + s * (d / 2 - 0.296), w - 0.69, 0.046, 0.522, 0.013)
          hazard(p, x, 0.035, z + s * (d / 2 - 0.296), w - 0.949, 0.339, 'top')
        }
      }
      for (const a of sides) {
        if (col === (a === 1 ? cols - 1 : 0)) {
          p.box(ink, (a * width) / 2, -0.399, z, 0.065, 0.321, 0.734)
          p.box(steel, a * (width / 2 + 0.036), -0.411, z, 0.035, 0.159, 0.579)
        }
        if (row === (a === 1 ? rows - 1 : 0)) {
          p.box(ink, x, -0.387, (a * depth) / 2, 0.686, 0.297, 0.064)
          p.box(steel, x, -0.401, a * (depth / 2 + 0.036), 0.543, 0.177, 0.029)
        }
      }
    }
  const surface = material.clone()
  surface.roughness = 0.77
  surface.metalness = 0.22
  surface.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      float grain=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
      outgoingLight*=vec3(.93+.14*grain);
      #include <opaque_fragment>`,
    )
  }
  const deck = new Mesh(p.finish(), surface)
  deck.receiveShadow = deck.castShadow = true
  root.add(deck)
  contact(root, layout)
}
function contact(root: Object3D, layout: Layout) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#0d0f1f'
  ctx.filter = 'blur(8px)'
  ctx.fillRect(19, 19, 90, 90)
  const map = new CanvasTexture(canvas)
  const material = new MeshBasicMaterial({ map, transparent: true, opacity: 0.5, depthWrite: false })
  if (layout.slabs?.length) {
    const { corners, uv, indices } = deckContacts(layout)
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(corners, 3))
    geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
    geometry.setIndex(indices)
    root.add(new Mesh(geometry, material))
    return
  }
  const plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  const shadows = new InstancedMesh(plane, material, layout.machines.length + 1),
    matrix = new Matrix4()
  layout.machines.forEach((p, i) => {
    const [w, d] = footprint(p.machine)
    shadows.setMatrixAt(
      i,
      matrix
        .makeScale(w * 1.45 * (p.scale?.[0] ?? 1), 1, d * 1.493 * (p.scale?.[2] ?? 1))
        .setPosition(p.x, (p.y ?? 0) + 0.009, p.z),
    )
  })
  const { width: w, depth: d } = layout,
    x = 0,
    z = 0
  shadows.setMatrixAt(
    layout.machines.length,
    matrix
      .makeScale(w * 1.34, 1, d * 1.36)
      .setPosition(x, layout.meters ? -1.13 * layout.meters : -0.719, z),
  )
  root.add(shadows)
}
export function workspaceGrid(root: Object3D, layout: Layout) {
  const plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  const minSide = Math.max(layout.width, layout.depth)
  const lattice = foundationGrid(layout)
  // Render behind the scene but project at the top of the bottom deck.
  // A ground plane lower than the deck appears offset as the camera turns.
  const material = new ShaderMaterial({
    side: DoubleSide,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      base: { value: new Color('#d4d9e4') },
      line: { value: new Color('#adb4c2') },
      pitch: { value: lattice.pitch },
      // Fade out around a plan. A map keeps its grid everywhere.
      deck: { value: new Vector2(layout.width / 2, layout.depth / 2) },
      fade: { value: layout.world ? 0 : 1 / Math.max(24, minSide * 0.75) },
      corner: { value: new Vector2(lattice.x, lattice.z) },
    },
    vertexShader: `
     varying vec2 point;
     void main() {
       vec4 world = modelMatrix * vec4(position, 1.);
       point=world.xz;
       gl_Position = projectionMatrix * viewMatrix * world;
     }`,
    fragmentShader: `
     varying vec2 point;
     uniform vec3 base;
     uniform vec3 line;
     uniform float pitch;
     uniform vec2 deck;
     uniform float fade;
     uniform vec2 corner;
     void main(){
       vec2 grid=(point-corner)/pitch;
       vec2 dx=max(fwidth(grid),vec2(.0001));
       vec2 a=abs(fract(grid-.5)-.5)/dx;
       vec2 lines=(1.-smoothstep(vec2(.02),vec2(.84),a))*(1.-smoothstep(vec2(.10),vec2(.35),dx));
       float away=length(max(abs(point)-deck,0.))*fade;
       float strength=max(lines.x,lines.y)*(1.-smoothstep(0.,1.,away));
       gl_FragColor=vec4(mix(base,line,.77*strength),1.);
       #include <colorspace_fragment>
     }`,
  })
  const grid = new Mesh(plane, material)
  grid.scale.setScalar(minSide * 1000)
  grid.position.y = lattice.y
  grid.renderOrder = -10000
  root.add(grid)
  return grid
}
