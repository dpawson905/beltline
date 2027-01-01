import { isDesktop } from '../core/desktop'
import type { Inventory, SaveEdit } from '../core/inventory'
import { readSent, type SentInventory } from '../desktop/inventory'
import { editInRust } from '../desktop/make'
import { call } from '../desktop/rust'

export type SaveFile = { id: string; name: string; bytes: number; time: number }
export const root = '/__beltline/saves'
export const local = (action: string) => ({ 'X-Beltline-Local': action })
export async function request<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  const json = res.headers.get('Content-Type')?.includes('application/json')
  if (res.ok && json) return res.json()
  if (res.status === 422 && json) throw new Error((await res.json()).error)
  throw new Error(
    res.status === 409 || res.status === 404
      ? 'This save changed or is no longer available. Choose it again from the list.'
      : 'Beltline could not reach your saves. Check that its local server is running.',
  )
}
export async function listSaves(signal: AbortSignal) {
  const rows = isDesktop
    ? await call<SaveFile[]>('list_saves')
    : await request<SaveFile[]>(root, { signal, headers: local('read') })
  signal.throwIfAborted()
  return rows.filter((f) => !/^(ServerManager|TelemetrySettings)/i.test(f.name))
}
export async function openSave(file: SaveFile, signal: AbortSignal) {
  if (!isDesktop)
    return request<Inventory>(`${root}/${file.id}/inventory`, { signal, headers: local('read') })
  const sent = await call<SentInventory>('read_inventory', { id: file.id })
  signal.throwIfAborted()
  return readSent(sent)
}
// Returns the name of the new copy. The save itself stays as it is.
export async function editCopy(file: SaveFile, edit: SaveEdit, signal: AbortSignal) {
  if (isDesktop) return editInRust(file, edit, signal)
  const { filename } = await request<{ filename: string }>(`${root}/${file.id}/inventory`, {
    method: 'POST',
    signal,
    headers: { ...local('write-inventory'), 'Content-Type': 'application/json' },
    body: JSON.stringify(edit),
  })
  return filename
}
