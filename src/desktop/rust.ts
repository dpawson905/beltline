import type { World } from '../world/data'

// The desktop app reads files and calculates in Rust. See src-tauri/src/commands.rs.
type Body = Record<string, unknown> | Uint8Array
export async function call<T>(name: string, body?: Body, headers?: Record<string, string | number>) {
  const { invoke } = await import('@tauri-apps/api/core')
  const coded = Object.entries(headers ?? {}).map(([k, v]) => [k, encodeURIComponent(v)] as const)
  return invoke<T>(name, body, coded.length ? { headers: Object.fromEntries(coded) } : undefined).catch(
    (e: unknown) => {
      throw new Error(typeof e === 'string' ? e : ((e as Error)?.message ?? 'Something went wrong.'))
    },
  )
}

// Rust keeps the worlds it opened last, so later questions only send a number.
const numbers = new WeakMap<World, number>()
export const inRust = (world?: World) => (world ? numbers.get(world) : undefined)
export function unpack(data: ArrayBuffer): World {
  const size = new DataView(data).getUint32(0, true)
  const { id, world } = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size))) as {
    // A friend's world has none.
    id?: number
    world: World
  }
  if (data.byteLength > size + 4) world.fog = new Uint8Array(data.slice(size + 4))
  if (id !== undefined) numbers.set(world, id)
  return world
}
export const readSave = async (id: string) => unpack(await call<ArrayBuffer>('read_save', { id }))
export const readFile = async (file: File) =>
  unpack(
    await call<ArrayBuffer>('read_file', new Uint8Array(await file.arrayBuffer()), {
      'x-name': file.name,
    }),
  )
