import { useSyncExternalStore } from 'react'
import { assets } from './desktop'

export type Socket = { type: string; name: string; position: [number, number, number]; yaw: number }
export type ArtCatalog = {
  version: 1
  revision: string
  atlas?: boolean
  icons: string[]
  models?: Record<string, { ports: Socket[]; triangles: number }>
  cargo?: string[]
}
let state: ArtCatalog | null = null
let enabled = true
// Whether anyone has looked for pictures yet.
let looked = false
try {
  enabled = localStorage.getItem('beltline.art') !== 'off'
} catch {
  /* optional */
}
const subscribers = new Set<() => void>()
const update = () => subscribers.forEach((fn) => fn())
const subscribe = (fn: () => void) => {
  subscribers.add(fn)
  return () => {
    subscribers.delete(fn)
  }
}
export const activeArt = () => (enabled ? state : null)
export const useArt = () => useSyncExternalStore(subscribe, activeArt)
export const useLooked = () => useSyncExternalStore(subscribe, () => looked)
export const useLibraryInfo = () => useSyncExternalStore(subscribe, () => state)
export function setArtEnabled(value: boolean) {
  enabled = value
  try {
    localStorage.setItem('beltline.art', value ? 'on' : 'off')
  } catch {
    /* session only */
  }
  update()
}
export const localUrl = (file: string, catalog: ArtCatalog) =>
  assets + '/art/' + file + '?v=' + catalog.revision
export async function refreshArt() {
  try {
    const res = await fetch(assets + '/art/manifest.json', {
      cache: 'no-store',
      credentials: 'same-origin',
    })
    if (!res.ok || !res.headers.get('Content-Type')?.includes('application/json')) return
    const data = await res.json()
    state = data?.version === 1 && Array.isArray(data.icons) ? data : null
  } catch {
    /* The static distribution works without a local asset service. */
  } finally {
    looked = true
    update()
  }
}
