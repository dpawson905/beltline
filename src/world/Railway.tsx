import { useState } from 'react'
import { MapPin, TrainFront } from 'lucide-react'
import { snap } from './land'
import { fmt, humanize, nameOf } from '../core/catalog'
import { Button, Modal, SearchField } from '../components/UI'
import type { World, TrainStop } from './data'

function stopText(stop: TrainStop) {
  const result = [stop.rule && humanize(stop.rule)]
  if (stop.seconds !== undefined) result.push((stop.both ? 'and ' : 'or ') + fmt(stop.seconds) + ' s')
  if (stop.load?.length) result.push('Load ' + stop.load.map(nameOf).join(', '))
  if (stop.unload?.length) result.push('Unload ' + stop.unload.map(nameOf).join(', '))
  return result.filter(Boolean).join(' ')
}
export function Railway({
  world,
  find,
  onClose,
}: {
  world: World
  find: (id: string) => void
  onClose: () => void
}) {
  const [filter, search] = useState('')
  const q = filter.trim().toLowerCase()
  const includes = (s: string) => s.toLowerCase().includes(q)
  const stations = world.places.filter((p) => p.type === 'Build_TrainStation_C')
  const ids = new Set(stations.map((p) => p.id))
  const trains = world.trains ?? []
  const lines = trains.filter((t) => includes(t.name) || t.stops.some((s) => includes(s.station)))
  return (
    <Modal title="Rail network" wide onClose={onClose}>
      <div className="local-search row">
        <SearchField label="Find train or station" value={filter} onChange={search} />
        <span>
          {trains.length} trains · {stations.length} stations
        </span>
      </div>
      {lines.map((t) => (
        <section key={t.id} className="schedule">
          <h3>
            <TrainFront />
            {t.name}
          </h3>
          <p>
            {t.auto ? 'Self-driving enabled' : 'Manual'} · {t.engines}{' '}
            {t.engines === 1 ? 'engine' : 'engines'} · {t.cars} freight {t.cars === 1 ? 'car' : 'cars'}
            {t.complete ? '' : ' · Partial consist'}
          </p>
          {t.stops.map((s, i) => (
            <button
              className="pick-row"
              key={i}
              disabled={!s.id || !ids.has(s.id)}
              onClick={() => find(s.id!)}
            >
              <b>{i + 1}</b>
              <span>
                {s.station}
                <small>{stopText(s)}</small>
              </span>
              <MapPin />
            </button>
          ))}
          {t.stops.length === 0 && <small>No saved stops found.</small>}
        </section>
      ))}
      {stations.length > 0 && (
        <section className="schedule">
          <h3>Stations</h3>
          {stations
            .filter((p) => includes(p.label || p.id))
            .map((p) => (
              <button className="pick-row" key={p.id} onClick={() => find(p.id)}>
                <MapPin />
                <span>
                  {p.label || p.id}
                  <small>
                    X {fmt(p.at[0])} · Y {fmt(p.at[1])} m
                  </small>
                </span>
              </button>
            ))}
        </section>
      )}
      {!lines.length && !stations.some((p) => includes(p.label || p.id)) && (
        <p>No trains or stations found.</p>
      )}
    </Modal>
  )
}

export function GoTo({ onClose, find }: { onClose: () => void; find: (x: number, y: number) => void }) {
  const [east, x] = useState(''),
    [south, y] = useState('')
  const submit = () => {
    if (valid) find(+east, +south)
  }
  const valid = [east, south].every((n) => n.trim() && Number.isFinite(+n) && Math.abs(+n) <= 100000)
  return (
    <Modal
      title="Go to coordinates"
      onClose={onClose}
      actions={
        <Button disabled={!valid} className="primary" onClick={submit}>
          <MapPin />
          Show on map
        </Button>
      }
    >
      <p>Enter world coordinates in meters. X increases east and Y increases south.</p>
      <form
        className="go-to row"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <label>
          X (m)
          <input
            className="field"
            type="number"
            step="any"
            value={east}
            data-focus
            onChange={(e) => x(e.target.value)}
          />
        </label>
        <label>
          Y (m)
          <input
            className="field"
            type="number"
            step="any"
            value={south}
            onChange={(e) => y(e.target.value)}
          />
        </label>
        <button hidden type="submit" />
      </form>
      {valid && (
        <p>
          Nearest grid center · X {snap(+east)} · Y {snap(+south)} m
        </p>
      )}
    </Modal>
  )
}
