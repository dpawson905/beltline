import {
  Color,
  DataTexture,
  DirectionalLight,
  EquirectangularReflectionMapping,
  FloatType,
  HemisphereLight,
  MeshStandardMaterial,
  RGBAFormat,
  Scene,
  Vector3,
} from 'three'

// Broad reflected softboxes keep the untextured metals legible while orbiting.
export function studio(scene: Scene, shadows: boolean, extent = 28) {
  const w = 128,
    h = 64
  const pixels = new Float32Array(w * h * 4)
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const a = i / w,
        b = (j + 0.5) / h,
        idx = 4 * (j * w + i)
      let l = b < 0.48 ? 0.18 : b > 0.88 ? 0.77 : 0.4
      if (b > 0.46 && b < 0.86 && (a < 0.095 || (a > 0.52 && a < 0.64) || (a > 0.833 && a < 0.854)))
        l = 3.6
      if (b > 0.54 && b < 0.69 && ((a > 0.22 && a < 0.36) || (a > 0.7 && a < 0.811))) l = 1.79
      pixels[idx] = l
      pixels[idx + 1] = l
      pixels[idx + 2] = l * 1.034
      pixels[idx + 3] = 1
    }
  const env = new DataTexture(pixels, w, h, RGBAFormat, FloatType)
  env.mapping = EquirectangularReflectionMapping
  env.needsUpdate = true
  scene.environment = env
  scene.environmentIntensity = 0.41
  const ambient = new HemisphereLight(0xe1edff, 0xf6ede8, 0.67)
  const key = new DirectionalLight(0xfff5dc, 2.55)
  const rim = new DirectionalLight(0xe5f1ff, 0.8)
  const fill = new DirectionalLight(0xffffff, 0.78)
  key.position.copy(new Vector3(-0.65, 4.6, 2.39).multiplyScalar(extent))
  rim.position.set(-1.55, 2.8, -3.65)
  fill.position.set(4, 1, -4)
  if (shadows) {
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    const s = extent * 0.72
    Object.assign(key.shadow.camera, {
      left: -s,
      right: s,
      top: s,
      bottom: -s,
      near: 0.1,
      far: extent * 8,
    })
    key.shadow.camera.updateProjectionMatrix()
    key.shadow.normalBias = 0.015
    key.shadow.bias = -0.00012
    key.shadow.radius = 4.1
  }
  scene.add(ambient, key, rim, fill)
  return () => {
    scene.environment = null
    env.dispose()
    key.shadow.dispose()
  }
}
export function paint() {
  return new MeshStandardMaterial({
    color: new Color(1, 1, 1),
    vertexColors: true,
    metalness: 0.39,
    roughness: 0.39,
  })
}
