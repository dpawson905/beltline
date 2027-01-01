import { isDesktop } from '../core/desktop'
import { readFile, readSave } from '../desktop/rust'
import { local, root, type SaveFile } from '../inventory/saves'
import type { World } from './data'

// A file the user picked, or a save from the list of local saves.
export type Source = File | SaveFile
type Progress = (percent: number) => void
const inWorker = (file: File, signal: AbortSignal, progress?: Progress) =>
  new Promise<World>((resolve, reject) => {
    const job = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' })
    const end = (act: () => void) => {
      signal.removeEventListener('abort', stop)
      job.terminate()
      act()
    }
    const stop = () => end(() => reject(new Error('Stopped.')))
    signal.addEventListener('abort', stop)
    job.onmessage = ({ data }) => {
      if (data.progress !== undefined) progress?.(data.progress)
      else end(() => (data.world ? resolve(data.world) : reject(new Error(data.error))))
    }
    job.onerror = () =>
      end(() => reject(new Error('The reader stopped. Check the save version or try a smaller file.')))
    job.postMessage(file)
  })
export async function readWorld(source: Source, signal: AbortSignal, progress?: Progress) {
  if (isDesktop) {
    const world = await (source instanceof File ? readFile(source) : readSave(source.id))
    signal.throwIfAborted()
    return world
  }
  if (source instanceof File) return inWorker(source, signal, progress)
  const res = await fetch(`${root}/${source.id}`, { signal, headers: local('read') })
  if (!res.ok) throw new Error('This save changed while it was read.')
  return inWorker(new File([await res.blob()], source.name), signal, progress)
}
