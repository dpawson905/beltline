import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  MeshStandardMaterial,
  MirroredRepeatWrapping,
  RepeatWrapping,
  SRGBColorSpace,
  TextureLoader,
  Uint32BufferAttribute,
  Vector2,
  type Texture,
} from 'three'
import { localUrl, type ArtCatalog } from '../core/art'
import { envelope } from '../core/catalog'
import type { Layout } from './layout'

type Surface = {
  kind: 'factory' | 'object' | 'glass' | 'fluid' | 'decal' | 'panel'
  name: string
  color?: string
  normal?: string
  mask?: string
  tint?: string
  ao?: string
}
type Header = {
  version: number
  vertices: number
  indices: number
  groups: { start: number; length: number; surface: Surface }[]
}
export type LocalModel = { geometry: BufferGeometry; materials: MeshStandardMaterial[] }
export type LocalModels = Map<string, LocalModel>
export const FOUNDATION = 'Build_Foundation_8x1_01_C'
export const MERGER = 'Build_ConveyorAttachmentMerger_C',
  SPLITTER = 'Build_ConveyorAttachmentSplitter_C'
export const trackId = (tier: number) => 'Build_ConveyorBeltMk' + tier + '_C'

// The factory base material selects paint and metal swatches by UV region.
// Use the in-game UV layout with a browser PBR approximation of the default finish.
const swatches = [
  0xf9902f, 0xb1b7bf, 0x26262a, 0x555b66, 0x747980, 0xbe3b17, 0xbec4c5, 0x36383d, 0xffd878, 0xece6d6,
  0xfe8013, 0x14f8b6, 0x08090b,
].map((hex) => new Color(hex))
function paintIndex(u: number, v: number) {
  u = u - Math.floor(u)
  v = v - Math.floor(v)
  const x = Math.floor(u * 3),
    y = Math.floor(v * 3)
  if (x < 2 || y < 2) return x + y * 3
  if (u < 5 / 6) return v < 5 / 6 ? 8 : 9
  return v > 5 / 6 ? 12 : u < 11 / 12 ? 10 : 11
}

// Some material instances inherit the engine's rainbow test chart. Their
// actual finish is the instance tint plus normal map, including on older caches.
export function surfacePaint({ color, tint }: Pick<Surface, 'color' | 'tint'>) {
  const albedo = /^TX_DefaultAlbedo(?:_\d+)*$/i.test(color ?? '') ? undefined : color
  const pigment = tint && /^[0-9a-f]{6}$/i.test(tint) ? parseInt(tint, 16) : undefined
  return { albedo, pigment }
}

function loader(art: ArtCatalog) {
  const images = new Map<string, Promise<Texture>>()
  const made = new Map<string, Promise<MeshStandardMaterial>>()
  const tex = new TextureLoader()
  async function texture(name: string | undefined, srgb = false, uv = 0) {
    if (!name || !/^[\w-]+$/.test(name)) return null
    const key = name + ':' + srgb + ':' + uv
    if (!images.has(key)) {
      images.set(
        key,
        tex.loadAsync(localUrl(name + '.png', art)).then((t) => {
          t.flipY = false
          t.wrapS = t.wrapT = RepeatWrapping
          t.channel = uv
          t.anisotropy = 4
          if (srgb) t.colorSpace = SRGBColorSpace
          return t
        }),
      )
    }
    return images.get(key)!.catch(() => null)
  }
  async function create(s: Surface) {
    const factory = s.kind === 'factory' || s.name === 'MI_Factory_Base_01'
    const decal = s.kind === 'decal',
      panel = s.kind === 'panel'
    const { albedo, pigment } = surfacePaint(s)
    const [map, normalMap, aoMap] = await Promise.all([
      texture(albedo, true),
      texture(s.normal),
      texture(s.ao || s.mask, false, s.ao ? 1 : 0),
    ])
    const deck = s.name.includes('Foundation_FicsitSet')
    if (deck) for (const t of [map, normalMap]) if (t) t.wrapS = t.wrapT = MirroredRepeatWrapping
    const polished =
      s.kind === 'object' &&
      !albedo &&
      pigment !== undefined &&
      /Ingot|Steelngot|IronPlate/i.test(s.name)
    const material = new MeshStandardMaterial({
      color: deck ? 0x797879 : (pigment ?? (factory || map ? 0xffffff : panel ? 0x343942 : 0x757e8d)),
      vertexColors: factory,
      metalness: polished ? 0.82 : deck ? 0.2 : decal ? 0.15 : factory ? 0.4 : 0.27,
      roughness: polished ? 0.34 : deck ? 0.75 : factory ? 0.45 : 0.52,
      map,
      normalMap,
      normalScale: new Vector2(0.73, -0.73),
      aoMap,
      aoMapIntensity: panel ? 0 : 0.71,
    })
    material.name = s.name
    if (decal || panel) {
      material.polygonOffset = true
      material.polygonOffsetFactor = -1
      material.polygonOffsetUnits = decal ? -2 : -1
    }
    if (decal) {
      material.alphaTest = 0.49
      material.side = DoubleSide
    }
    if (panel) {
      material.transparent = true
      material.opacity = 0.28
      material.depthWrite = false
      if (aoMap)
        material.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <color_fragment>',
            `
         #include <color_fragment>
         vec3 detailMask = texture2D(aoMap, vAoMapUv).rgb;
         diffuseColor.a *= max(detailMask.r,detailMask.g);
       `,
          )
        }
      material.customProgramCacheKey = () => (aoMap ? 'local-panels' : 'simple-panels')
    }
    if (s.kind === 'object' && s.mask && aoMap) {
      material.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <color_fragment>',
          `
         #include <color_fragment>
         vec3 factoryMask = texture2D(aoMap, vAoMapUv).rgb;
         diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.949,.26,.029),factoryMask.g);
         diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.094,.11,.135),factoryMask.b);
       `,
        )
      }
      material.customProgramCacheKey = () => 'beltline-painted'
    }
    if (s.kind === 'glass' || s.kind === 'fluid') {
      material.color.setHex(s.kind === 'fluid' ? 0x6592a4 : 0xc7dde4)
      material.transparent = true
      material.opacity = s.kind === 'fluid' ? 0.78 : 0.22
      material.depthWrite = false
    }
    return material
  }
  return async (id: string) => {
    const res = await fetch(localUrl(id + '.bin', art), { credentials: 'same-origin' })
    if (!res.ok) throw new Error('Local model unavailable')
    const bytes = await res.arrayBuffer()
    const size = new DataView(bytes).getUint32(0, true)
    if (size > 1024 * 1024) throw new Error('Invalid model header')
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, size))) as Header
    const start = Math.ceil(size / 4) * 4 + 4
    if (header.version !== 1 || start + header.vertices * 40 + header.indices * 4 !== bytes.byteLength)
      throw new Error('Incomplete model')
    const vertex = new Float32Array(bytes, start, header.vertices * 10)
    const indices = new Uint32Array(bytes, start + header.vertices * 40, header.indices)
    const colors = new Float32Array(header.vertices * 3)
    const [cx, cy] = envelope(id)?.center ?? [0, 0]
    for (let i = 0, v = 0; i < vertex.length; i += 10, v += 3) {
      vertex[i] -= cy
      vertex[i + 2] += cx
      const shade = swatches[paintIndex(vertex[i + 6], vertex[i + 7])]
      colors[v] = shade.r
      colors[v + 1] = shade.g
      colors[v + 2] = shade.b
    }
    const geometry = new BufferGeometry(),
      buffer = new InterleavedBuffer(vertex, 10)
    geometry.setAttribute('position', new InterleavedBufferAttribute(buffer, 3, 0))
    geometry.setAttribute('normal', new InterleavedBufferAttribute(buffer, 3, 3))
    geometry.setAttribute('uv', new InterleavedBufferAttribute(buffer, 2, 6))
    geometry.setAttribute('uv1', new InterleavedBufferAttribute(buffer, 2, 8))
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
    geometry.setIndex(new Uint32BufferAttribute(indices, 1))
    const materials = await Promise.all(
      header.groups.map(({ start, length, surface }, i) => {
        geometry.addGroup(start, length, i)
        const key = surface.name + '-' + surface.kind
        if (!made.has(key)) made.set(key, create(surface))
        return made.get(key)!
      }),
    )
    return { geometry, materials }
  }
}
export function disposeModels(models: LocalModels) {
  const materials = new Set<MeshStandardMaterial>(),
    textures = new Set<Texture>()
  for (const model of models.values()) {
    model.geometry.dispose()
    for (const m of model.materials) materials.add(m)
  }
  for (const m of materials) {
    for (const t of [m.map, m.normalMap, m.aoMap]) if (t) textures.add(t)
    m.dispose()
  }
  for (const t of textures) t.dispose()
}
export async function loadModels(layout: Layout, art: ArtCatalog | null): Promise<LocalModels> {
  const models: LocalModels = new Map()
  if (!art?.models) return models
  const ids = new Set<string>()
  const cost = layout.machines.reduce(
    (total, b) => total + (art.models?.[b.machine]?.triangles ?? 1000),
    0,
  )
  if (cost <= 4800000) for (const b of layout.machines) if (art.models[b.machine]) ids.add(b.machine)
  for (const sub of [layout, ...(layout.proposals ?? [])]) {
    if (sub.world) {
      if (sub.detailed) {
        for (const l of sub.lines) if (l.tier && art.models[trackId(l.tier)]) ids.add(trackId(l.tier))
        for (const l of sub.lifts ?? [])
          for (const part of ['Top', 'Bottom', 'Mid', 'Shelf']) {
            const id = 'Build_ConveyorLiftMk' + l.tier + '_' + part
            if (art.models[id]) ids.add(id)
          }
        if (sub.slabs?.length && art.models[FOUNDATION]) ids.add(FOUNDATION)
      }
      continue
    }
    for (const b of sub.machines) if (art.models[b.machine]) ids.add(b.machine)
    const cargo = new Set(art.cargo)
    for (const l of sub.lines) if (!l.pipe && !l.still && cargo.has(l.item)) ids.add(l.item)
    if (sub.lifts?.length)
      for (const part of ['Top', 'Bottom', 'Mid', 'Shelf']) {
        const kind = 'Build_ConveyorLiftMk' + (sub.belt ?? 3) + '_' + part
        if (art.models[kind]) ids.add(kind)
      }
    for (const id of [MERGER, SPLITTER, FOUNDATION, trackId(sub.belt ?? 3)])
      if (art.models[id]) ids.add(id)
  }
  if (layout.street && art.models[FOUNDATION]) ids.add(FOUNDATION)
  const acquire = loader(art)
  const remaining = [...ids]
  async function next() {
    let id: string | undefined
    while ((id = remaining.shift())) {
      try {
        models.set(id, await acquire(id))
      } catch {
        console.warn('Could not load local model for ' + id + '. Using the built-in preview.')
      }
    }
  }
  await Promise.all(Array.from({ length: 5 }, next))
  return models
}

// Everything is drawn in meters, so installed models need no scaling.
export function scaleLayout(source: Layout, art: ArtCatalog | null, models: LocalModels): Layout {
  return source.world && models.size && art?.models ? { ...source, meters: 1 } : source
}
