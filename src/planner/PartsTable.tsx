import { TriangleAlert } from 'lucide-react'
import { fmt, nameOf } from '../core/catalog'
import { carried as known } from '../core/inventory'
import type { NeedRow, Supply } from '../core/supplies'
import type { useSupply } from '../inventory/useSupply'
import { Select } from '../components/UI'
import { Picture } from '../components/Picture'

export const partName = (id: string) => known[id]?.name ?? nameOf(id)
export const kinds = (n: number) => `${n} kind${n === 1 ? '' : 's'} of part`
// Missing parts first, then parts to collect.
export const sortParts = (rows: NeedRow[]) =>
  rows.sort(
    (a, b) =>
      Number(!!b.missing) - Number(!!a.missing) ||
      Number(!!b.fetch) - Number(!!a.fetch) ||
      partName(a.id).localeCompare(partName(b.id)),
  )

export function SupplyPicker({ from }: { from: ReturnType<typeof useSupply> }) {
  return (
    <>
      <label>
        Check against
        <Select
          label="Check against"
          value={from.source}
          options={from.options}
          onChange={from.choose}
        />
      </label>
      {from.players.length > 1 && (
        <label>
          Player
          <Select
            label="Player"
            value={from.player.id}
            options={from.players.map((p) => [p.id, p.name] as const)}
            onChange={from.pickPlayer}
          />
        </label>
      )}
    </>
  )
}
export function SupplyNotes({ from }: { from: ReturnType<typeof useSupply> }) {
  const { supply, error, waiting } = from
  const unknown = supply
    ? [
        !supply.players && 'your inventory',
        !supply.storage && 'storage',
        !supply.depot && 'the Dimensional Depot',
      ].filter(Boolean)
    : []
  return (
    <>
      {error && (
        <p className="problem" role="alert">
          <TriangleAlert />
          {error}
        </p>
      )}
      {waiting && <p role="status">{waiting}</p>}
      {!!unknown.length && (
        <p className="problem">
          <TriangleAlert />
          The game did not report {unknown.join(' or ')}, so those parts may show as missing.
        </p>
      )}
    </>
  )
}
export function PartsTable({ rows, supply, label }: { rows: NeedRow[]; supply: Supply; label: string }) {
  return (
    <div className="parts-check" role="table" aria-label={label}>
      <div role="row" className="parts-row parts-head">
        <span role="columnheader">Part</span>
        <span role="columnheader">Need</span>
        <span role="columnheader">Carried</span>
        <span role="columnheader">Depot</span>
        <span role="columnheader">Storage</span>
      </div>
      {rows.map((r) => (
        <div role="row" className="parts-row" key={r.id}>
          <span role="cell" className="row">
            <Picture id={r.id} size="tiny" />
            <span>
              {partName(r.id)}
              <small className={r.missing ? 'danger' : ''}>
                {r.missing ? `Missing ${fmt(r.missing)}` : r.fetch ? `Collect ${fmt(r.fetch)}` : 'Ready'}
              </small>
            </span>
          </span>
          <b role="cell">{fmt(r.need)}</b>
          <span role="cell">{supply.players ? fmt(r.carried) : '?'}</span>
          <span role="cell">{supply.depot ? fmt(r.depot) : '?'}</span>
          <span role="cell">{supply.storage ? fmt(r.stored) : '?'}</span>
        </div>
      ))}
    </div>
  )
}
