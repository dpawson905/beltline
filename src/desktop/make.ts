import type { DesignFile } from '../builder/file'
import { editedName, type SaveEdit } from '../core/inventory'
import { decodeBytes } from '../core/rowArchive'
import { call } from './rust'

export type Task =
  | { kind: 'rows' | 'tower' | 'design'; input: unknown }
  | { kind: 'edit'; input: { bytes: Uint8Array; name: string; edit: SaveEdit } }
// Files for the game are made and checked by the same code as on the web,
// away from the screen. Rust then stores them.
export function make<T>(task: Task, signal?: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const job = new Worker(new URL('./make.worker.ts', import.meta.url), { type: 'module' })
    const end = (act: () => void) => {
      signal?.removeEventListener('abort', stop)
      job.terminate()
      act()
    }
    const stop = () => end(() => reject(new Error('Stopped.')))
    signal?.addEventListener('abort', stop)
    job.onmessage = ({ data }) =>
      end(() => ('done' in data ? resolve(data.done) : reject(new Error(data.error))))
    job.onerror = () => end(() => reject(new Error('')))
    job.postMessage(task)
  })
}
export async function editInRust(
  file: { id: string; name: string },
  edit: SaveEdit,
  signal: AbortSignal,
) {
  const bytes = new Uint8Array(await call<ArrayBuffer>('save_bytes', { id: file.id }))
  const name = editedName(file.name)
  const edited = await make<Uint8Array>(
    { kind: 'edit', input: { bytes, name: name.slice(0, -4), edit } },
    signal,
  )
  signal.throwIfAborted()
  await call('write_edited', edited, { 'x-save': file.id, 'x-name': name })
  return name
}
const UNFIT =
  'This design did not pass the file checks. Give belts and machines more room and try again.'
export const designInApp = (design: unknown) =>
  make<DesignFile>({ kind: 'design', input: design }).catch((e: Error) => {
    throw new Error(e.message || UNFIT)
  })
export async function sendInApp(design: unknown, session: string) {
  const file = await designInApp(design)
  const main = decodeBytes(file.main),
    config = decodeBytes(file.config)
  const body = new Uint8Array(main.length + config.length)
  body.set(main)
  body.set(config, main.length)
  return call<string>('send_design', body, {
    'x-session': session,
    'x-name': file.name,
    'x-split': main.length,
  })
}
