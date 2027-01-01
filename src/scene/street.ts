import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Fog,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  type Object3D,
  type Scene,
} from 'three'
import type { Layout, Street } from './layout'

export function hillside(root: Object3D, street: Street) {
  const { land, radius } = street
  if (!land) return
  const { size, heights, colors } = land
  const vertices = new Float32Array(size * size * 3),
    tints = new Float32Array(vertices.length),
    indices: number[] = []
  const color = new Color()
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      const i = col + row * size
      vertices[i * 3] = ((col * 2) / (size - 1) - 1) * radius
      vertices[i * 3 + 1] = Number.isFinite(heights[i]) ? heights[i] : 0
      vertices[i * 3 + 2] = ((row * 2) / (size - 1) - 1) * radius
      color
        .setRGB(colors[i * 4] / 255, colors[i * 4 + 1] / 255, colors[i * 4 + 2] / 255)
        .convertSRGBToLinear()
      color.multiplyScalar(0.51)
      tints.set(color.toArray(), i * 3)
      if (row === 0 || col === 0) continue
      const a = i - size - 1,
        b = i - size,
        c = i - 1
      if (![i, a, b, c].every((j) => Number.isFinite(heights[j]))) continue
      indices.push(a, c, b, b, c, i)
    }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(tints, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const material = new MeshStandardMaterial({ side: DoubleSide, vertexColors: true, roughness: 1 })
  if (land.grid)
    material.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'varying vec2 mapCoord;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nmapCoord=position.xz;',
        )
      shader.fragmentShader =
        'varying vec2 mapCoord;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `
     #include <color_fragment>
     vec2 grid = mapCoord / 8.;
     vec2 d = abs(fract(grid) - 0.5) / max(fwidth(grid),vec2(0.00001));
     float weight=1.-smoothstep(0.,.85,min(d.x,d.y));
     diffuseColor.rgb=mix(diffuseColor.rgb,vec3(1.),.26*weight);
   `,
        )
    }
  const mesh = new Mesh(geometry, material)
  mesh.receiveShadow = true
  root.add(mesh)
}

function landHeight(s: Street, x: number, z: number) {
  const land = s.land
  if (!land) return 0
  const unit = (land.size - 1) / (s.radius * 2)
  const u = (x + s.radius) * unit,
    v = (z + s.radius) * unit
  const col = Math.floor(u),
    row = Math.floor(v),
    i = col + land.size * row
  const a = u - col,
    b = v - row,
    h = land.heights,
    w = land.size
  if (col < 0 || row < 0 || col >= w - 1 || row >= w - 1) return NaN
  return a + b <= 1
    ? h[i] * (1 - a - b) + h[i + 1] * a + h[i + w] * b
    : h[i + w + 1] * (a + b - 1) + h[i + 1] * (1 - b) + h[i + w] * (1 - a)
}

// Ground-level survey camera. No collision simulation. An explored-area
// boundary is represented by missing surface samples, not by a solid wall.
export function walkCamera(canvas: HTMLCanvasElement, scene: Scene, layout: Layout, change: () => void) {
  const s =
    layout.street ??
    ({
      start: [layout.width * 0.37, 1.8, layout.depth * 0.42],
      target: [0, 3, 0],
      radius: Math.max(layout.width, layout.depth) * 1.35,
    } as Street)
  const camera = new PerspectiveCamera(67, 1, 0.045, s.radius * 3.7)
  camera.rotation.order = 'YXZ'
  const keys = new Set<string>(),
    background = scene.background
  let active = false,
    pointer: number | null = null,
    startX = 0,
    startY = 0,
    last = 0
  let level = false
  const controls = [
    'KeyW',
    'KeyS',
    'KeyA',
    'KeyD',
    'KeyQ',
    'KeyE',
    'KeyR',
    'ShiftLeft',
    'ShiftRight',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'Home',
  ]
  const reset = () => {
    camera.position.set(...s.start)
    camera.lookAt(...s.target)
    camera.rotation.z = 0
    level = !!s.land
    keys.clear()
    change()
  }
  const move = (code: string, down: boolean) => {
    if (!active) return
    if (down && code === 'Home') {
      reset()
      return
    }
    if (down && code === 'KeyR') {
      level = true
      change()
      return
    }
    if (down) keys.add(code)
    else keys.delete(code)
  }
  function key(e: KeyboardEvent) {
    if (
      !active ||
      !controls.includes(e.code) ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement ||
      document.querySelector('dialog[open]')
    )
      return
    e.preventDefault()
    move(e.code, e.type === 'keydown')
  }
  function release() {
    keys.clear()
    pointer = null
  }
  function down(e: PointerEvent) {
    if (!active || !e.isPrimary) return
    canvas.focus({ preventScroll: true })
    pointer = e.pointerId
    startX = e.clientX
    startY = e.clientY
    canvas.setPointerCapture(e.pointerId)
  }
  function drag(e: PointerEvent) {
    if (!active || e.pointerId !== pointer) return
    camera.rotation.y -= (e.clientX - startX) * 0.0043
    camera.rotation.x = Math.min(
      1.53,
      Math.max(-1.53, camera.rotation.x - (e.clientY - startY) * 0.0043),
    )
    startX = e.clientX
    startY = e.clientY
    change()
  }
  function up(e: PointerEvent) {
    if (e.pointerId === pointer) pointer = null
  }
  window.addEventListener('keydown', key)
  window.addEventListener('keyup', key)
  window.addEventListener('blur', release)
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointermove', drag)
  canvas.addEventListener('lostpointercapture', up)
  const floors = [...(layout.slabs ?? []), ...(layout.proposals ?? []).flatMap((p) => p.slabs ?? [])]
  const tick = (now: number) => {
    const dt = Math.max(0, Math.min(0.08, (now - last) / 1000))
    last = now
    if (!active) return
    if (!keys.size && !level) return
    const speed = dt * (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 20 : 6)
    const dir = (a: string, b: string) => Number(keys.has(a)) - Number(keys.has(b))
    const forward = dir('KeyW', 'KeyS'),
      strafe = dir('KeyD', 'KeyA')
    const vertical = dir('KeyE', 'KeyQ')
    const yaw = camera.rotation.y
    const vector = camera.position
    const x = vector.x + speed * (Math.cos(yaw) * strafe - Math.sin(yaw) * forward)
    const z = vector.z + speed * (-Math.sin(yaw) * strafe - Math.cos(yaw) * forward)
    const ground = landHeight(s, x, z)
    if (vertical) level = false
    if (Math.max(Math.abs(x), Math.abs(z)) < s.radius - 2 && Number.isFinite(ground)) {
      vector.x = x
      vector.z = z
      if (level) {
        let height = ground
        for (const f of floors) {
          if (Math.abs(x - f.x) < 4 && Math.abs(z - f.z) < 4 && f.y <= vector.y + 1)
            height = Math.max(f.y, height)
        }
        if (Math.abs(vector.y - height - 1.8) > 0.002) {
          vector.y = height + 1.8
          change()
        }
      } else
        vector.y = Math.max(
          ground + 0.3,
          Math.min(layout.height + s.radius, vector.y + speed * vertical),
        )
    }
    camera.rotation.y += dt * 1.55 * dir('ArrowLeft', 'ArrowRight')
    camera.rotation.x = Math.max(
      -1.52,
      Math.min(1.52, camera.rotation.x + dt * 1.3 * dir('ArrowUp', 'ArrowDown')),
    )
    if (keys.size) change()
  }
  return {
    camera,
    tick,
    move,
    reset,
    get active() {
      return active
    },
    enable(on: boolean) {
      active = on
      canvas.dataset.camera = on ? 'street' : 'orbit'
      release()
      if (on) {
        scene.fog = new Fog(0xe0ecf4, s.radius * 0.42, s.radius * 1.1)
        scene.background = new Color(0xc8dfef)
        reset()
        canvas.focus({ preventScroll: true })
      } else {
        scene.background = background
        scene.fog = null
      }
      change()
    },
    resize(w: number, h: number, offsetX: number, offsetY: number) {
      camera.setViewOffset(w, h, offsetX, offsetY, w, h)
      camera.updateProjectionMatrix()
    },
    destroy() {
      window.removeEventListener('keydown', key)
      window.removeEventListener('keyup', key)
      window.removeEventListener('blur', release)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', drag)
      canvas.removeEventListener('lostpointercapture', up)
    },
  }
}
