import { useEffect, useMemo, useState } from 'react'
import { Check, CircleCheck, Download, Gamepad2, TriangleAlert } from 'lucide-react'
import { fmt, nameOf } from '../core/catalog'
import { download } from '../core/export'
import { compareParts } from '../core/supplies'
import { Button, CheckButton, Modal, Select } from '../components/UI'
import type { useSupply } from '../inventory/useSupply'
import { kinds, PartsTable, sortParts, SupplyNotes, SupplyPicker } from '../planner/PartsTable'
import { factoryZip, listSessions, makeFile, sendToGame } from './file'
import { blockersOf, buildSteps, type Factory } from './join'
import type { Lock } from './unlocks'
import type { Board } from './workshop'

export function BuildFactory({
  name,
  factory: f,
  find,
  supply: from,
  locks,
  onClose,
}: {
  name: string
  factory: Factory
  find: (id: string) => Board | undefined
  supply: ReturnType<typeof useSupply>
  locks: Lock[]
  onClose: () => void
}) {
  const steps = useMemo(() => buildSteps(f), [f])
  const boards = [...new Set(f.placed.map((k) => k.design))].map((id) => find(id)!)
  const [ticked, tick] = useState<string[]>([])
  const [sessions, list] = useState<string[]>(),
    [session, choose] = useState('')
  const [busy, work] = useState(''),
    [problem, fail] = useState(''),
    [sent, finish] = useState<{ names: string[]; session: string }>()
  useEffect(() => {
    listSessions()
      .then((v) => {
        list(v.sessions)
        choose(v.sessions[0] ?? '')
      })
      .catch(() => list([]))
  }, [])
  const trouble = f.notes.filter((n) => n.bad)
  const unready = boards.filter((b) => blockersOf(b).length)
  const ready = !unready.length && !busy
  const rows = from.supply ? sortParts(compareParts(f.cost, from.supply, from.player?.id)) : []
  const missing = rows.filter((r) => r.missing).length
  const many = `${boards.length} blueprint${boards.length === 1 ? '' : 's'}`
  async function send() {
    work('send')
    fail('')
    const names: string[] = []
    try {
      for (const b of boards) names.push((await sendToGame(b, session)).filename)
      finish({ names, session })
    } catch (e) {
      fail((e as Error).message + (names.length ? ` Already sent: ${names.join(', ')}.` : ''))
    }
    work('')
  }
  async function zip() {
    work('zip')
    fail('')
    try {
      const files = []
      for (const b of boards) files.push(await makeFile(b))
      const data = factoryZip(
        files,
        [name, '', ...steps.flatMap((s, i) => [`${i + 1}. ${s.title}`, `   ${s.text}`, ''])].join(
          '\r\n',
        ),
      )
      download(new Blob([data.buffer as ArrayBuffer], { type: 'application/zip' }), name + '.zip')
    } catch (e) {
      fail((e as Error).message)
    }
    work('')
  }
  return (
    <Modal title="Build this factory" wide onClose={onClose}>
      <p className="build-verdict" role="status">
        {trouble.length || locks.length ? <TriangleAlert /> : <CircleCheck />}
        <b>
          {trouble.length
            ? `${trouble.length} thing${trouble.length === 1 ? '' : 's'} to fix first.`
            : locks.length
              ? `Connected, but ${locks.length === 1 ? 'one thing is' : locks.length + ' things are'} still locked in your save.`
              : f.needs.length
                ? `Ready to build. Bring in ${f.needs.map((n) => `${fmt(n.rate)} ${nameOf(n.item)}`).join(', ')} per minute.`
                : 'Ready to build. Every input is connected.'}
        </b>
      </p>
      {trouble.slice(0, 6).map((n) => (
        <p key={n.id + n.text}>{n.text}</p>
      ))}
      {locks.length > 0 && <p>{locks.map((l) => `${l.what} (${l.label})`).join(', ')}</p>}
      <section className="bp-send">
        <h3>1. Get the blueprints into the game</h3>
        {unready.map((b) => (
          <p className="problem" key={b.name}>
            {b.name}: {blockersOf(b)[0]}
          </p>
        ))}
        {sent ? (
          <p className="bp-sent" role="status">
            <Check /> <b>{sent.names.join(', ')}</b> {sent.names.length === 1 ? 'is' : 'are'} in the
            blueprints of {sent.session}. Load that save and look under Blueprints in the build menu.
          </p>
        ) : (
          <div className="site-send">
            {sessions?.length ? (
              <>
                <Select
                  label="Session"
                  value={session}
                  options={sessions.map((s) => [s, s] as const)}
                  onChange={choose}
                />
                <Button className="primary" disabled={!ready} onClick={() => void send()}>
                  <Gamepad2 /> {busy === 'send' ? 'Sending…' : `Send ${many}`}
                </Button>
              </>
            ) : (
              <p>
                {sessions
                  ? 'No Satisfactory saves were found on this computer. Download the files instead.'
                  : 'Looking for your saves…'}
              </p>
            )}
            <Button disabled={!ready} onClick={() => void zip()}>
              <Download /> {busy === 'zip' ? 'Preparing…' : 'Files and steps'}
            </Button>
          </div>
        )}
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
        <p className="fine">
          Adds new blueprint files only. Your saves stay as they are. Blueprint files are experimental,
          so try them in a test session first.
        </p>
      </section>
      <section>
        <h3>2. Place and connect them</h3>
        <p className="fine">
          Right, left, up and down match the drawing. Every blueprint sits on the same foundation grid.
        </p>
        <ol className="site-steps" aria-label="Build steps">
          {steps.map((s, i) => (
            <li key={s.id}>
              <CheckButton
                checked={ticked.includes(s.id)}
                onChange={() =>
                  tick(ticked.includes(s.id) ? ticked.filter((v) => v !== s.id) : [...ticked, s.id])
                }
              >
                <span>
                  <b>
                    {i + 1}. {s.title}
                  </b>
                  <small>{s.text}</small>
                </span>
              </CheckButton>
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h3>3. Parts for everything</h3>
        <div className="form-grid">
          <SupplyPicker from={from} />
        </div>
        <SupplyNotes from={from} />
        {from.supply && (
          <>
            <p>
              {missing
                ? `You are short of ${kinds(missing)}.`
                : 'You have all of it, counting what is in storage.'}
            </p>
            <PartsTable rows={rows} supply={from.supply} label="Parts for this factory" />
          </>
        )}
        <p className="fine">
          Belt and lift amounts between blueprints are estimates. Power poles and wires are extra.
        </p>
      </section>
    </Modal>
  )
}
