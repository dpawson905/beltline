import { useMemo, useState } from 'react'
import { Backpack, CircleCheck, Truck, TriangleAlert } from 'lucide-react'
import { addAmounts, fmt, type Amounts } from '../core/catalog'
import { carried as known } from '../core/inventory'
import type { Plan } from '../core/plan'
import type { Project } from '../core/project'
import type { Route } from '../core/routing'
import { compareParts, layoutParts, machineParts } from '../core/supplies'
import { useSupply, type LiveSupply } from '../inventory/useSupply'
import { Button, Modal, Toggle } from '../components/UI'
import { kinds, PartsTable, partName, sortParts, SupplyNotes, SupplyPicker } from './PartsTable'

// Missing parts handed to My inventory, with the save they were checked against.
export type PartsRequest = {
  plan: string
  items: Amounts
  save?: { name: string; time: number }
  player?: string
}

export function CanBuild({
  project,
  plan,
  route,
  live,
  onAdd,
  onClose,
}: {
  project: Project
  plan: Plan
  route?: Route
  live?: LiveSupply
  onAdd: (r: PartsRequest) => void
  onClose: () => void
}) {
  const from = useSupply(live)
  const { supply, player, file } = from
  const [whole, include] = useState(!!route)
  const need = useMemo(() => {
    const sum = { ...machineParts(plan) }
    if (route && whole) addAmounts(sum, layoutParts(route, project))
    return sum
  }, [plan, route, whole, project])
  const rows = supply ? sortParts(compareParts(need, supply, player?.id)) : []
  const missing = rows.filter((r) => r.missing)
  // Equipment cannot be written by My inventory.
  const addable = missing.filter((r) => known[r.id])
  const equipment = missing.filter((r) => !known[r.id])
  const fetching = rows.filter((r) => r.fetch)
  return (
    <Modal
      title="Can I build this?"
      wide
      onClose={onClose}
      actions={
        <>
          {!!addable.length && (
            <Button
              onClick={() =>
                onAdd({
                  plan: project.name,
                  items: Object.fromEntries(addable.map((r) => [r.id, r.missing])),
                  ...(file ? { save: { name: file.name, time: file.time }, player: player?.id } : {}),
                })
              }
            >
              <Backpack />
              Add missing in My inventory
            </Button>
          )}
          <Button className="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <SupplyPicker from={from} />
      </div>
      {route && (
        <Toggle value={whole} onChange={include}>
          Include floors, belts and lifts from the 3D layout
        </Toggle>
      )}
      <SupplyNotes from={from} />
      {supply && (
        <>
          <p className="build-verdict" role="status">
            {missing.length ? <TriangleAlert /> : fetching.length ? <Truck /> : <CircleCheck />}
            <b>
              {missing.length
                ? `Not yet. You are short of ${kinds(missing.length)}.`
                : fetching.length
                  ? `Yes, after collecting ${kinds(fetching.length)} from storage.`
                  : 'Yes. You have everything with you or in the Dimensional Depot.'}
            </b>
          </p>
          <PartsTable rows={rows} supply={supply} label="Parts for this plan" />
        </>
      )}
      {!!equipment.length && (
        <p>
          Craft {equipment.map((r) => `${partName(r.id)} × ${fmt(r.missing)}`).join(', ')} in the game.
          My inventory cannot add equipment.
        </p>
      )}
      <p className="fine">
        Counts the whole plan, including anything you have already built.{' '}
        {route && whole
          ? 'Belt, lift and pipe amounts are estimates. Power lines, poles, supports, pumps and the belts to your extractors may need extra.'
          : 'Machines only. Bring extra for floors, belts and power lines.'}
      </p>
    </Modal>
  )
}
