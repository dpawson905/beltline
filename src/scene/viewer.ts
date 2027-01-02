import {
  BoxGeometry,
  BufferGeometry,
  Color,
  EdgesGeometry,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  PCFShadowMap,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  Material,
  Texture,
  type MeshStandardMaterial,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { hardware, traceLinks } from './trace'
import { walkCamera, hillside } from './street'
import { directShadows, differentDecks } from './shadows'
import { platform, workspaceGrid } from './floor'
import { foundationGrid } from './grid'
import { arrows, building, land, openSide } from './surroundings'
import { conveyors, worldBase, worldLines } from './conveyors'
import { paint, studio } from './studio'
import { FOUNDATION, disposeModels, type LocalModels } from './localModels'
import { footprint } from './dimensions'
import { lowDetail, machineGeometry } from './machines'
import type { Layout, MachinePlacement } from './layout'

type Preset = 'home' | 'iso' | 'x' | 'y' | 'z'
export type Pose = { direction: [number, number, number]; zoom: number; preset?: Preset }
export type Viewer = {
  trace: (id: string | null) => void
  pose: () => Pose
  orient: (pose: Pose) => void
  appearance: (dark: boolean, showGrid: boolean, solid?: boolean) => void
  reset: () => void
  zoom: (factor: number) => void
  view: (axis: 'x' | 'y' | 'z' | 'iso') => void
  walk: (on: boolean) => void
  move: (key: string, down: boolean) => void
  snapshot: () => Promise<Blob | null>
  destroy: () => void
  select: (key: string | null, focus?: boolean) => void
  play: (rate: number) => void
}
type Events = {
  onTrace?: (id: string | null) => void
  onZoom: (value: number) => void
  onPick: (id: string | null) => void
  onReady: () => void
}

function buildings(root: Object3D, layout: Layout, material: MeshStandardMaterial, models: LocalModels) {
  const batches = new Map<string, MachinePlacement[]>()
  for (const b of layout.machines) {
    const list = batches.get(b.machine) ?? []
    list.push(b)
    batches.set(b.machine, list)
  }
  const meshes: InstancedMesh[] = []
  const matrix = new Matrix4(),
    s = new Vector3()
  for (const [id, parts] of batches) {
    const lite = layout.machines.length > 120 || batches.size > 30
    const model = models.get(id)
    const mesh = new InstancedMesh(
      model?.geometry ?? (lite ? lowDetail(id) : machineGeometry(id)),
      model?.materials ?? material,
      parts.length,
    )
    mesh.castShadow = mesh.receiveShadow = true
    mesh.userData.parts = parts
    for (const [index, p] of parts.entries()) {
      matrix.makeRotationY(p.yaw ?? 0)
      if (model) matrix.scale(s.setScalar(layout.meters ?? 1))
      else if (p.scale) matrix.scale(s.fromArray(p.scale))
      else if (!layout.world) matrix.scale(s.set(1, 1.14, 1))
      matrix.setPosition(p.x, p.y ?? 0, p.z)
      mesh.setMatrixAt(index, matrix)
      if (p.tint !== undefined) mesh.setColorAt(index, new Color(p.tint))
    }
    meshes.push(mesh)
    root.add(mesh)
  }
  return meshes
}
function disposeTree(root: Object3D) {
  const materials = new Set<Material>(),
    geometries = new Set<BufferGeometry>()
  root.traverse((obj) => {
    if (obj instanceof InstancedMesh) obj.dispose()
    if (obj instanceof Mesh || obj instanceof LineSegments) {
      geometries.add(obj.geometry)
      const material = obj.material
      if (Array.isArray(material)) material.forEach((m) => materials.add(m))
      else materials.add(material)
    }
  })
  for (const g of geometries) g.dispose()
  for (const m of materials) {
    if ('map' in m && m.map instanceof Texture) m.map.dispose()
    m.dispose()
  }
  root.clear()
}
export function viewer(
  host: HTMLElement,
  layout: Layout,
  events: Events,
  axes: HTMLCanvasElement | null,
  models: LocalModels = new Map(),
): Viewer {
  const renderer = new WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  })
  const canvas = renderer.domElement
  canvas.setAttribute(
    'aria-label',
    'Factory model. Drag to orbit, right drag to pan, scroll to zoom. Press Home to fit.',
  )
  canvas.tabIndex = 0
  canvas.dataset.localModels = String(models.size)
  const lattice = foundationGrid(layout)
  canvas.dataset.tileSize = String(lattice.pitch)
  canvas.dataset.gridOrigin = [lattice.x, lattice.y, lattice.z].join(',')
  canvas.dataset.foundations = String(layout.slabs?.length ?? lattice.columns * lattice.rows)
  canvas.dataset.decks = String(layout.deckCount ?? 1)
  canvas.dataset.spacing = layout.spread ? 'spread' : 'actual'
  canvas.dataset.lifts = String(layout.lifts?.length ?? 0)
  canvas.dataset.passThrough = String(layout.lifts?.filter((l) => l.clipStart && l.clipEnd).length ?? 0)
  canvas.dataset.paths = String(layout.lines.length)
  canvas.dataset.proposals = String(layout.proposals?.length ?? 0)
  host.appendChild(canvas)
  const { width, depth, height } = layout,
    extent = Math.max(width, depth, height, 8)
  renderer.shadowMap.enabled = directShadows(layout)
  canvas.dataset.shadowMode = renderer.shadowMap.enabled ? 'directional' : 'contact'
  canvas.dataset.splitters = String(layout.fittings?.filter((j) => j.kind === 'splitter').length ?? 0)
  canvas.dataset.mergers = String(layout.fittings?.filter((j) => j.kind === 'merger').length ?? 0)
  renderer.shadowMap.type = PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  const scene = new Scene(),
    root = new Group()
  scene.add(root)
  const background = new Color('#cdc8bf')
  scene.background = background
  const disposeStudio = studio(scene, renderer.shadowMap.enabled, extent)
  const material = paint()
  const grid = layout.street?.land ? undefined : workspaceGrid(root, layout)
  if (layout.street?.land) hillside(root, layout.street)
  const base = new Group()
  root.add(base)
  const shape =
    layout.world && (layout.panels || layout.ground)
      ? building(root, layout.panels ?? [], layout.slabs ?? [])
      : undefined
  const ground = layout.ground && land(root, layout.ground, () => redraw())
  const point = layout.directions && arrows(root, layout.directions)
  canvas.dataset.panels = String(layout.panels?.length ?? 0)
  canvas.dataset.directions = String(layout.directions?.length ?? 0)
  if (
    layout.world &&
    !((layout.street || layout.detailed) && layout.slabs?.length && models.has(FOUNDATION))
  )
    worldBase(base, layout)
  else platform(base, layout, material, models)
  const machines = buildings(root, layout, material, models)
  function staticLines(layout: Layout) {
    worldLines(
      root,
      layout.detailed ? layout.lines.filter((l) => !l.tier) : layout.lines,
      !!layout.street || !!layout.detailed,
    )
    if (layout.detailed)
      for (let tier = 1; tier <= 6; tier++) {
        const lines = layout.lines.filter((l) => l.tier === tier),
          lifts = layout.lifts?.filter((l) => l.tier === tier)
        if (lines.length || lifts?.length)
          conveyors(root, { ...layout, physical: true, belt: tier, lines, lifts }, material, models)
      }
  }
  if (layout.world) staticLines(layout)
  for (const proposal of layout.proposals ?? []) {
    if (proposal.slabs?.length) platform(root, proposal, material, models)
    buildings(root, proposal, material, models)
    if (proposal.world) staticLines(proposal)
    else conveyors(root, proposal, material, models)
  }
  const wires = layout.world ? [] : layout.lines.filter((l) => l.wire)
  if (wires.length) worldLines(root, wires, true)
  const animate = layout.world
    ? null
    : conveyors(
        root,
        wires.length ? { ...layout, lines: layout.lines.filter((l) => !l.wire) } : layout,
        material,
        models,
      )
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, extent * 25)
  // The controls work on the orthographic camera. Draw a plan with a matching
  // perspective one, so far edges look shorter and a rectangle reads as such.
  // Both agree at the orbit target. The measuring presets stay orthographic.
  const lens = new PerspectiveCamera()
  const FIELD = 26
  const fieldFor = (direction: Vector3) => {
    if (layout.world) return 0
    if (preset === 'home') return FIELD
    const t = Math.min(1, direction.angleTo(fitAxis) / 0.3)
    return preset ? FIELD * t * t * (3 - 2 * t) : FIELD
  }
  const aim = () => {
    const offset = camera.position.clone().sub(controls.target).normalize()
    const field = fieldFor(offset)
    if (field < 0.5) return camera
    const span = (camera.top - camera.bottom) / camera.zoom
    const distance = span / 2 / Math.tan((field * Math.PI) / 360)
    lens.fov = field
    lens.aspect = (camera.right - camera.left) / (camera.top - camera.bottom)
    lens.near = distance / 200
    lens.far = distance + extent * 25
    lens.position.copy(controls.target).addScaledVector(offset, distance)
    lens.quaternion.copy(camera.quaternion)
    lens.view = camera.view
    lens.updateProjectionMatrix()
    lens.updateMatrixWorld()
    return lens
  }
  const controls = new OrbitControls(camera, canvas)
  controls.minPolarAngle = 0
  controls.maxPolarAngle = Math.PI * 0.5
  controls.enableDamping = false
  controls.minZoom = 0.15
  controls.maxZoom = layout.world ? Math.max(12, extent / 6) : 12
  controls.rotateSpeed = 0.67
  controls.zoomSpeed = 1.14
  controls.screenSpacePanning = true
  // A world is wide. Zoom in on what the mouse points at.
  controls.zoomToCursor = !!layout.world
  const outlineGeometry = new BoxGeometry()
  const selection = new LineSegments(
    new EdgesGeometry(outlineGeometry),
    new LineBasicMaterial({ color: 0xff7900 }),
  )
  outlineGeometry.dispose()
  selection.visible = false
  root.add(selection)
  let dirty = true,
    last = 0,
    elapsed = 0,
    speed = 0,
    frame = 0,
    currentZoom = 0,
    ready = false
  let selected: string | null = null
  const redraw = () => {
    dirty = true
  }
  const appearance = (dark: boolean, showGrid: boolean, solid = true) => {
    canvas.dataset.theme = dark ? 'dark' : 'light'
    const tone = dark ? '#151516' : '#cdc8bf'
    background.set(tone)
    if (shape) {
      base.visible = solid
      shape(solid)
      canvas.dataset.building = solid ? 'solid' : 'clear'
    }
    if (ground) ground.mesh.visible = showGrid
    if (grid) {
      // The land takes the place of the grid.
      grid.visible = ground ? !showGrid : showGrid
      grid.material.uniforms.base.value.set(tone)
      grid.material.uniforms.line.value.set(dark ? '#2c2b2b' : '#b8b1a5')
      canvas.dataset.gridVisible = String(grid.visible)
    }
    redraw()
  }
  const street = walkCamera(canvas, scene, layout, redraw)
  const walk = (on: boolean) => {
    controls.enabled = !on
    street.enable(on)
  }
  controls.addEventListener('change', redraw)
  const stack = !layout.world && layout.physical && differentDecks(layout)
  // Look through the open sides of a stack. Keep a symmetric isometric
  // preset for measuring the grid, and a plan view for individual decks.
  const wide = Math.max(1, (width + depth) / 150)
  const home = stack
    ? new Vector3(
        Math.max(0.25, 0.61 / wide),
        Math.max(0.12, (layout.spread ? 0.48 : 0.298) / wide),
        1,
      ).normalize()
    : layout.world
      ? new Vector3(1, 1, 1).normalize()
      : new Vector3(0.24, 0.84, 1).normalize()
  let preset: Preset | undefined = 'home'
  let fitAxis = home
  const onResize = () => {
    const w = host.clientWidth,
      h = host.clientHeight
    if (w < 2 || h < 2) return
    const bounds = host.parentElement?.querySelector<HTMLElement>('.model-bounds')
    const dock = bounds ? w - bounds.clientWidth : 0
    const lower = bounds ? h - bounds.clientHeight : 0
    const mobile = dock === 0
    const available = w - dock
    const openHeight = h - lower
    const { x, y, z } = fitAxis
    const horizontal = Math.hypot(x, z),
      sin = horizontal ? Math.abs(x) / horizontal : 0,
      cos = horizontal ? Math.abs(z) / horizontal : 1
    const aw = width * cos + depth * sin
    const ah =
      (width * sin + depth * cos) * Math.abs(y) +
      height * (layout.physical ? horizontal : layout.world ? 0.89 : Math.min(horizontal, 0.64)) +
      (layout.physical ? 2.3 : 0.8)
    const tools =
      layout.physical &&
      !layout.world &&
      !host.closest('.row-model,.immersive') &&
      host.closest('.workspace')?.querySelector('.floor-tools')
    const avoid = tools ? tools.getBoundingClientRect().bottom - host.getBoundingClientRect().top + 6 : 0
    const preview = !!host.closest('.connection-model') && !host.closest('.immersive')
    const top =
      preview && dock
        ? 20
        : tools
          ? mobile
            ? Math.max(166, avoid)
            : fitAxis.y > 0.999
              ? Math.max(155, avoid)
              : 114
          : mobile
            ? 47
            : 64
    const bottom =
      preview && dock ? 68 : layout.physical && !layout.world ? (mobile ? 63 : 91) : mobile ? 47 : 64
    const units = Math.min(
      (available - (mobile ? 17 : 36)) / aw,
      Math.max(openHeight * 0.34, openHeight - top - bottom) / ah,
    )
    const inset =
      host.closest('.row-model') && !host.closest('.immersive') && !(preview && dock)
        ? Math.min(27, h * 0.08)
        : 0
    // Corners nearer than the target grow in perspective. Leave room for them.
    let near = 1
    const field = fieldFor(fitAxis)
    if (field) {
      const reach = (width * Math.abs(x) + depth * Math.abs(z) + height * Math.abs(y)) / 2
      const distance = h / units / 2 / Math.tan((field * Math.PI) / 360)
      near = 1 + (reach / distance) * 0.55
    }
    const scale = Math.max(units / near, 0.003)
    camera.left = (-w * 0.5) / scale
    camera.right = (w * 0.5) / scale
    camera.top = (h * 0.5) / scale
    camera.bottom = (-h * 0.5) / scale
    camera.setViewOffset(w, h, -dock * 0.5, lower * 0.5 + inset - (top - bottom) / 2, w, h)
    street.resize(w, h, -dock * 0.5, lower * 0.5)
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(Math.min(2, Math.max(window.devicePixelRatio, 1.2), 2700 / w))
    renderer.setSize(w, h, false)
    redraw()
  }
  const resize = new ResizeObserver(onResize)
  resize.observe(host)
  if (host.nextElementSibling) resize.observe(host.nextElementSibling)
  const view = (axis: Preset) => {
    if (street.active) {
      street.reset()
      return
    }
    preset = axis
    fitAxis =
      axis === 'home'
        ? home
        : axis === 'iso'
          ? new Vector3(1, 1, 1).normalize()
          : axis === 'y'
            ? new Vector3(0, 1, 0)
            : axis === 'x'
              ? new Vector3(1, 0, 0)
              : new Vector3(0, 0, 1)
    controls.target.set(0, height * (layout.world || layout.physical ? 0.5 : 0.205), 0)
    camera.position.copy(controls.target).addScaledVector(fitAxis, extent * 3)
    camera.zoom = 1
    controls.update()
    onResize()
    redraw()
  }
  const reset = () => view('home')
  const pose = (): Pose => {
    const d = camera.position.clone().sub(controls.target).normalize()
    return {
      direction: d.toArray(),
      zoom: camera.zoom,
      preset: d.distanceTo(fitAxis) < 0.0001 ? preset : undefined,
    }
  }
  const orient = (value: Pose) => {
    if (value.preset) view(value.preset)
    else {
      preset = undefined
      fitAxis = new Vector3().fromArray(value.direction)
      camera.position.copy(controls.target).addScaledVector(fitAxis, extent * 3)
      onResize()
    }
    camera.zoom = value.zoom
    camera.updateProjectionMatrix()
    controls.update()
    redraw()
  }
  const zoom = (factor: number) => {
    camera.zoom = Math.min(controls.maxZoom, Math.max(controls.minZoom, camera.zoom * factor))
    camera.updateProjectionMatrix()
    controls.update()
    redraw()
  }
  const select = (key: string | null, focus = false) => {
    selected = key
    const b = layout.machines.find((m) => m.id === key || m.key === key)
    selection.visible = !!b
    if (b) {
      const [w, d, h] = footprint(b.machine),
        [sx, sy, sz] = b.scale ?? [1, layout.world ? 1 : 1.14, 1]
      selection.position.set(b.x, (b.y ?? 0) + (h * sy) / 2, b.z)
      selection.rotation.y = b.yaw ?? 0
      selection.scale.set((w + 0.16) * sx, (h + 0.12) * sy, (d + 0.14) * sz)
      if (focus) {
        const delta = selection.position.clone().sub(controls.target)
        controls.target.add(delta)
        camera.position.add(delta)
        zoom(Math.max(1, extent / Math.max(w * sx, h * sy) / 3) / camera.zoom)
      }
    }
    redraw()
  }
  const fittingAt = events.onTrace ? hardware(layout) : undefined
  let overlay: Group | undefined
  const trace = (id: string | null) => {
    if (overlay) {
      root.remove(overlay)
      disposeTree(overlay)
      overlay = undefined
    }
    canvas.dataset.trace = id ?? ''
    if (id) {
      overlay = traceLinks(layout, id)
      root.add(overlay)
    }
    redraw()
  }
  const raycaster = new Raycaster(),
    cursor = new Vector2(),
    start = new Vector2()
  const down = (e: PointerEvent) => {
    start.set(e.clientX, e.clientY)
  }
  const pick = (e: PointerEvent) => {
    if (
      street.active ||
      e.button !== 0 ||
      !e.isPrimary ||
      start.distanceTo(cursor.set(e.clientX, e.clientY)) > 4
    )
      return
    const rect = canvas.getBoundingClientRect()
    cursor.set(
      ((e.clientX - rect.left) * 2) / rect.width - 1,
      1 - ((e.clientY - rect.top) * 2) / rect.height,
    )
    raycaster.setFromCamera(cursor, aim())
    const hit = raycaster.intersectObjects(machines, false)[0]
    const p = hit?.object.userData.parts[hit.instanceId ?? 0] as MachinePlacement | undefined
    const junction = fittingAt?.(raycaster.ray, hit?.distance)
    if (junction) {
      events.onTrace?.(junction)
      return
    }
    events.onTrace?.(null)
    const id = p?.key === selected ? null : (p?.key ?? null)
    select(id)
    events.onPick(id)
  }
  const keydown = (event: KeyboardEvent) => {
    if (street.active) return
    switch (event.key) {
      case 'Home':
        reset()
        break
      case 't':
      case 'T':
        if (event.ctrlKey || event.metaKey) return
        view('y')
        break
      case '=':
      case '+':
        zoom(1.2)
        break
      case '-':
        zoom(1 / 1.2)
        break
      case 'ArrowLeft':
        controls.rotateLeft(0.15)
        break
      case 'ArrowRight':
        controls.rotateLeft(-0.15)
        break
      case 'ArrowUp':
        controls.rotateUp(0.12)
        break
      case 'ArrowDown':
        controls.rotateUp(-0.12)
        break
      default:
        return
    }
    controls.update()
    event.preventDefault()
  }
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointerup', pick)
  canvas.addEventListener('keydown', keydown)
  reset()
  if (layout.focus && !street.active) {
    const side = layout.ground ? openSide(layout.ground, layout.focus) : [1, 1]
    controls.target.set(...layout.focus.at)
    camera.position
      .set(side[0], 1, side[1])
      .normalize()
      .multiplyScalar(extent * 3)
      .add(controls.target)
    controls.update()
    zoom(Math.max(1, extent / layout.focus.size))
  }
  walk(!!layout.street)
  const render = () => {
    if (dirty) {
      if (axes) drawAxes(axes, camera)
      const [x, y, z] = pose().direction
      canvas.dataset.view =
        y > 0.99999999
          ? 'top'
          : x > 0.99999999
            ? 'side'
            : z > 0.99999999
              ? 'front'
              : Math.abs(x - y) < 1e-5 && Math.abs(y - z) < 1e-5
                ? 'isometric'
                : !layout.world && pose().preset === 'home'
                  ? stack
                    ? 'stacked'
                    : 'overview'
                  : 'orbit'
    }
    dirty = false
    if (currentZoom !== Math.round(camera.zoom * 100)) {
      currentZoom = Math.round(camera.zoom * 100)
      events.onZoom(currentZoom)
    }
    animate?.(elapsed)
    point?.(
      street.active
        ? 8
        : (host.clientHeight * camera.zoom) / Math.max(0.001, camera.top - camera.bottom),
    )
    const eye = aim()
    canvas.dataset.projection = eye === lens ? 'perspective' : 'orthographic'
    renderer.render(scene, street.active ? street.camera : eye)
    if (!ready) {
      events.onReady()
      ready = true
    }
  }
  const dialog = host.closest('dialog')
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick)
    if (document.hidden) return
    street.tick(now)
    if (!dirty && (!speed || !animate || now - last < 1000 / 32)) return
    // Keep a static backdrop under modal drawings and 3D previews. Allow
    // initial paint and resize, and preserve the user's playback setting.
    if (!dirty && !dialog && document.querySelector('dialog[open]')) {
      last = now
      return
    }
    if (last) elapsed += Math.min(0.15, (now - last) / 1000) * speed
    last = now
    render()
  }
  frame = requestAnimationFrame(tick)
  return {
    trace,
    reset,
    zoom,
    view,
    select,
    walk,
    move: street.move,
    appearance,
    pose,
    orient,
    play(rate) {
      speed = rate
      redraw()
    },
    snapshot() {
      render()
      return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    },
    destroy() {
      resize.disconnect()
      cancelAnimationFrame(frame)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointerup', pick)
      canvas.removeEventListener('keydown', keydown)
      street.destroy()
      ground?.stop()
      controls.dispose()
      disposeStudio()
      disposeTree(root)
      disposeModels(models)
      material.dispose()
      renderer.dispose()
      canvas.remove()
    },
  }
}

function drawAxes(canvas: HTMLCanvasElement, camera: OrthographicCamera) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, 200, 200)
  const rotation = camera.quaternion.clone().invert()
  const data = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)]
    .map((v, i) => ({ v: v.applyQuaternion(rotation), color: ['#f02620', '#17c92c', '#1267ed'][i] }))
    .sort((a, b) => a.v.z - b.v.z)
  for (const { v, color } of data) {
    ctx.save()
    ctx.translate(100, 113)
    ctx.rotate(Math.atan2(-v.y, v.x))
    const l = Math.max(2, Math.hypot(v.x, v.y) * 88)
    ctx.fillStyle = color
    ctx.fillRect(0, -3.9, l, 7.8)
    ctx.beginPath()
    ctx.moveTo(l - 7, -12)
    ctx.lineTo(l + 16, 0)
    ctx.lineTo(l - 7, 12)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }
  const g = ctx.createRadialGradient(97, 108, 2, 100, 113, 13)
  g.addColorStop(0, '#eff0f6')
  g.addColorStop(1, '#727784')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(100, 113, 12, 0, Math.PI * 2)
  ctx.fill()
}
