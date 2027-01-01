import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, MapPin, PackageCheck } from 'lucide-react'
import { byName, fmt, nameOf } from '../core/catalog'
import { csv, saveText } from '../core/export'
import { AmountInput, Button, CheckButton, IconButton, Modal } from '../components/UI'
import { Picture } from '../components/Picture'
import { nameOfPlace, type Place } from './data'
import type { XY } from './land'
import { packingList, type Pickup, type Supplies } from './packing'

export function Packing({
  supplies,
  storage,
  title,
  origin,
  pickup,
  focus,
  close,
  limit,
}: {
  supplies: Supplies
  title: string
  origin: XY
  storage: Place[]
  pickup?: Pickup
  focus: (p?: Pickup) => void
  close: () => void
  limit: boolean
}) {
  const [slots, free] = useState(24)
  const [copies, repeat] = useState(1)
  const [trip, go] = useState(1)
  const [picked, record] = useState(new Set<string>())
  const pack = useMemo(
    () => packingList(supplies, origin, storage, slots, trip, copies),
    [supplies, origin, storage, slots, trip, copies],
  )
  const key = (id: string) => trip + ':' + id
  const checked = pack.lines.filter((l) => picked.has(key(l.id))).length
  function toggle(id: string) {
    const next = new Set(picked)
    if (next.has(key(id))) next.delete(key(id))
    else next.add(key(id))
    record(next)
  }
  function change() {
    go(1)
    record(new Set())
  }
  function exportTrip() {
    saveText(
      csv([
        [
          title,
          'Trip',
          pack.trip,
          'of',
          pack.trips,
          pack.scope === 'machines' ? 'Machine materials only' : 'Blueprint cost',
        ],
        ['Material', 'Quantity', 'Stacks', 'Find elsewhere', 'Packed'],
        ...pack.lines.map((l) => [
          nameOf(l.id),
          l.quantity,
          l.count,
          l.missing,
          picked.has(key(l.id)) ? 'Yes' : 'No',
        ]),
        [],
        ['Storage', 'X (m)', 'Y (m)', 'Z (m)', 'Material', 'Quantity', 'Horizontal distance (m)'],
        ...pack.stops.flatMap((s) =>
          Object.entries(s.items).map(([id, n]) => [
            nameOfPlace(s.place),
            ...s.place.at,
            nameOf(id),
            n,
            Number(s.distance.toFixed(2)),
          ]),
        ),
        [],
        ['Check separately', 'Quantity'],
        ...Object.entries(pack.unknown).map(([id, n]) => [nameOf(id), n]),
      ]),
      title + ' - Trip ' + pack.trip + '.csv',
      'text/csv',
    )
  }
  if (pickup) {
    return (
      <div className="finding-store">
        <small>
          Trip {trip} of {pack.trips} · Storage
        </small>
        <h3>{nameOfPlace(pickup.place)}</h3>
        <p>
          X {fmt(pickup.place.at[0], 1)} · Y {fmt(pickup.place.at[1], 1)} · Z{' '}
          {fmt(pickup.place.at[2], 1)} m
        </p>
        {Object.entries(pickup.items).map(([id, n]) => (
          <div className="row pickup-item" key={id}>
            <Picture id={id} size="tiny" />
            {nameOf(id)}
            <b>{fmt(n)}</b>
          </div>
        ))}
        <Button className="primary full" onClick={() => focus()}>
          <ChevronLeft />
          Back to packing
        </Button>
      </div>
    )
  }
  return (
    <Modal
      wide
      title="Pack for this site"
      onClose={close}
      actions={
        <>
          <Button onClick={exportTrip}>
            <Download />
            Trip CSV
          </Button>
          <Button className="primary" onClick={close}>
            Done
          </Button>
        </>
      }
    >
      <h3>{title}</h3>
      <p>
        {supplies.scope === 'blueprint'
          ? 'Blueprint materials. Bring extra for connections, access and any external miner.'
          : 'Machine materials only. Add foundations, logistics, power lines and any shards or Somersloops separately.'}
      </p>
      <div className="pack-setup">
        <label>
          Free slots
          <AmountInput
            label="Free packing slots"
            className="field"
            min={1}
            max={1000}
            value={slots}
            onChange={(v) => {
              free(Math.round(v!))
              change()
            }}
          />
        </label>
        <label>
          Copies
          <AmountInput
            label="Copies to build"
            className="field"
            min={1}
            max={1000}
            value={copies}
            onChange={(v) => {
              repeat(Math.round(v!))
              change()
            }}
          />
        </label>
        <div>
          <b>
            {fmt(pack.stacks)} {pack.stacks === 1 ? 'stack' : 'stacks'}
          </b>
          <small>Across all trips</small>
        </div>
      </div>
      {Object.entries(pack.unknown).map(([id, n]) => (
        <p className="problem" key={id}>
          Check separately · {fmt(n)} {nameOf(id)}. Stack size unavailable.
        </p>
      ))}
      {!!pack.trips && (
        <>
          <div className="row pack-progress">
            <IconButton disabled={trip === 1} label="Previous trip" onClick={() => go(trip - 1)}>
              <ChevronLeft />
            </IconButton>
            <b aria-live="polite">
              Trip {fmt(pack.trip)} of {fmt(pack.trips)} · {fmt(pack.slots)}{' '}
              {pack.slots === 1 ? 'slot' : 'slots'}
            </b>
            <IconButton disabled={trip === pack.trips} label="Next trip" onClick={() => go(trip + 1)}>
              <ChevronRight />
            </IconButton>
          </div>
          <div className="trip-list">
            {pack.lines.map((l) => (
              <CheckButton key={l.id} checked={picked.has(key(l.id))} onChange={() => toggle(l.id)}>
                <Picture id={l.id} size="tiny" />
                <span>
                  {nameOf(l.id)}
                  {l.missing > 0 && <small>Find {fmt(l.missing)} elsewhere</small>}
                </span>
                <b>{fmt(l.quantity)}</b>
              </CheckButton>
            ))}
          </div>
          {checked === pack.lines.length && (
            <p className="packed row">
              <PackageCheck />
              Trip packed
            </p>
          )}
          <div className="pack-stops">
            <h3>Where to collect</h3>
            <small>
              {limit ? 'Explored areas only. ' : ''}Nearest containers by distance from the site. Earlier
              trips reserve their share. Verify saved quantities in game.
            </small>
            {!pack.stops.length ? (
              <p>No matching parts found in visible storage for this trip.</p>
            ) : (
              pack.stops.map((s, i) => (
                <button
                  type="button"
                  className="pack-stop"
                  aria-label={'Locate storage ' + (i + 1)}
                  key={s.place.id}
                  onClick={() => focus(s)}
                >
                  <MapPin />
                  <span>
                    <b>
                      {Object.keys(s.items)
                        .sort(byName)
                        .map((id) => fmt(s.items[id]) + ' ' + nameOf(id))
                        .join(' · ')}
                    </b>
                    <small>
                      X {fmt(s.place.at[0], 1)} · Y {fmt(s.place.at[1], 1)} · Z {fmt(s.place.at[2], 1)} m
                    </small>
                  </span>
                  {fmt(s.distance, 0)} m<ChevronRight />
                </button>
              ))
            )}
          </div>
          <small className="pack-reset">
            Checks last until you close this list or change the slot or copy count.
          </small>
        </>
      )}
    </Modal>
  )
}
