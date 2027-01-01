import { useEffect, useState } from 'react'
import { Gift as GiftIcon } from 'lucide-react'
import { AmountInput, Button, Modal, SearchField, Select } from '../components/UI'
import { Picture } from '../components/Picture'
import { fmt } from '../core/catalog'
import { give, ownMod, people, type Gift, type Person } from '../desktop/game'

const titleOf = (p: Person) => p.name + (p.host ? ' (you)' : '')

function GiveDialog({ close }: { close: () => void }) {
  const [found, find] = useState<{ players: Person[]; items: Gift[] }>()
  const [to, pick] = useState<number>()
  const [item, choose] = useState<Gift>()
  const [count, set] = useState(1)
  const [search, query] = useState('')
  const [busy, work] = useState(false)
  const [error, fail] = useState(''),
    [done, say] = useState('')

  const look = () =>
    people().then(
      (p) => {
        find(p)
        fail('')
      },
      (e: Error) => fail(e.message),
    )
  useEffect(() => void look(), [])

  const players = found?.players ?? []
  // Someone else first: that is what this is for.
  const player = players.find((p) => p.id === to) ?? players.find((p) => !p.host) ?? players[0]
  const matches = (found?.items ?? []).filter((i) =>
    i.name.toLowerCase().includes(search.trim().toLowerCase()),
  )
  async function hand() {
    if (!player || !item) return
    work(true)
    fail('')
    say('')
    try {
      const given = await give(player.id, item.id, count)
      say(`${player.name} now has ${fmt(given)} more ${item.name}.`)
      if (given < count) fail(`Only ${fmt(given)} of ${fmt(count)} fit.`)
    } catch (e) {
      fail((e as Error).message)
      // They may have left, or come back as someone new to the game.
      void people().then(find, () => {})
    }
    work(false)
  }
  return (
    <Modal
      title="Give items"
      onClose={close}
      actions={
        item && player ? (
          <>
            <div className="field">
              <AmountInput
                label="How many"
                min={1}
                max={10000}
                step="1"
                value={count}
                onChange={(n) => set(Math.round(n ?? 1))}
              />
            </div>
            <Button className="primary" disabled={busy} onClick={() => void hand()}>
              <GiftIcon /> Give {item.name}
            </Button>
          </>
        ) : undefined
      }
    >
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {done && <p role="status">{done}</p>}
      {!found ? (
        error ? (
          <Button onClick={() => void look()}>Try again</Button>
        ) : (
          <p className="empty">Asking the game…</p>
        )
      ) : (
        <>
          {player && (
            <Select
              label="Player"
              value={player.id}
              onChange={(v) => {
                pick(+v)
                say('')
              }}
              options={players.map((p) => [p.id, titleOf(p)] as const)}
            />
          )}
          <SearchField label="Find an unlocked item" value={search} onChange={query} focus />
          <div className="picker-list">
            {matches.map((i) => (
              <button
                className="pick-row"
                key={i.id}
                aria-pressed={item?.id === i.id}
                onClick={() => {
                  choose(i)
                  set(1)
                  say('')
                }}
              >
                <Picture id={i.id} />
                <span>{i.name}</span>
              </button>
            ))}
            {!matches.length && <p className="empty">No unlocked item matches.</p>}
          </div>
        </>
      )}
    </Modal>
  )
}

// Only our own mod can do this, and only on the computer that hosts the world.
export function GiveItems() {
  const [able, can] = useState(false)
  const [open, show] = useState(false)
  useEffect(() => {
    void ownMod().then(can, () => {})
  }, [])
  if (!able) return null
  return (
    <section className="plan-section">
      <h2>Players</h2>
      <Button className="full" onClick={() => show(true)}>
        <GiftIcon /> Give items
      </Button>
      {open && <GiveDialog close={() => show(false)} />}
    </section>
  )
}
