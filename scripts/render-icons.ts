import { Box3, Mesh, OrthographicCamera, Scene, Vector3, WebGLRenderer } from 'three'
import { machineGeometry } from '../src/scene/machines'
import { cargoGeometry } from '../src/scene/parts'
import { paint, studio } from '../src/scene/studio'
import { items, machines } from '../src/core/catalog'

export function render() {
  const scene = new Scene(),
    dispose = studio(scene, false)
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 100)
  const out: Record<string, string> = {}
  const material = paint()
  const known = new Map<string, string>()
  for (const id of [...Object.keys(machines), ...Object.keys(items)]) {
    const machine = !!machines[id]
    renderer.setSize(machine ? 200 : 128, machine ? 200 : 128)
    const mesh = new Mesh(machine ? machineGeometry(id) : cargoGeometry(id, true), material)
    const bounds = new Box3().setFromObject(mesh)
    const center = bounds.getCenter(new Vector3())
    mesh.position.copy(center.negate())
    scene.add(mesh)
    camera.position.set(machine ? 9 : 12, machine ? 5 : 10, machine ? 14 : 14)
    if (id.includes('Plate')) camera.position.set(13, 11, 15)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    const box = new Box3(),
      pos = new Vector3()
    const coords = mesh.geometry.getAttribute('position')
    for (let i = 0; i < coords.count; i++) {
      pos.fromBufferAttribute(coords, i).add(mesh.position).applyMatrix4(camera.matrixWorldInverse)
      box.expandByPoint(pos)
    }
    const dim = Math.max(box.max.x - box.min.x, box.max.y - box.min.y) * 0.527
    const cx = (box.max.x + box.min.x) * 0.5,
      cy = (box.max.y + box.min.y) * 0.5
    Object.assign(camera, { left: cx - dim, right: cx + dim, top: cy + dim, bottom: cy - dim })
    camera.updateProjectionMatrix()
    renderer.render(scene, camera)
    const webp = renderer.domElement.toDataURL('image/webp', 0.92)
    const same = known.get(webp)
    out[id] = same ?? webp
    known.set(webp, same ?? id)
    scene.remove(mesh)
    mesh.geometry.dispose()
  }
  dispose()
  material.dispose()
  renderer.dispose()
  return out
}
