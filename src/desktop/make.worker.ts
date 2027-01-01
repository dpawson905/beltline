import './kit'
import { buildDesign, buildRows, buildTower } from '../../scripts/native.ts'
import { editSave } from '../world/inventoryFile'
import type { Task } from './make'

const jobs = {
  rows: buildRows,
  tower: buildTower,
  design: buildDesign,
  edit: async ({ bytes, name, edit }: Extract<Task, { kind: 'edit' }>['input']) =>
    editSave(bytes, name, edit),
}
self.onmessage = async ({ data }: MessageEvent<Task>) => {
  try {
    const job = jobs[data.kind] as (input: unknown) => Promise<unknown>
    self.postMessage({ done: await job(data.input) })
  } catch (e) {
    const known = data.kind === 'edit' || (e as Error)?.name === 'DesignError'
    self.postMessage({ error: known ? (e as Error).message : '' })
  }
}
