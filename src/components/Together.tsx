import { useEffect, useRef, useState } from 'react'
import { Check, Copy, LogOut, Map as MapIcon, Trash2, UserPlus, Users, X } from 'lucide-react'
import { ask, sharedWorld, useTogether, type Together as State, type Way } from '../desktop/together'
import { listSaves, type SaveFile } from '../inventory/saves'
import { ago } from '../monitor/LiveMap'
import type { World } from '../world/data'
import { Button, IconButton, Modal, Select } from './UI'

const EVERY = 30000
const wayText = (way: Way) =>
  way === 'direct' ? 'Connected directly' : way === 'relay' ? 'Connected through a relay' : 'Connected'
const when = (time: number) => {
  const t = ago(Date.now() - time)
  return t === 'just now' ? t : t + ' ago'
}
const newest = async () =>
  (await listSaves(new AbortController().signal)).sort((a, b) => b.time - a.time)

type Act = (what: string, body?: Record<string, unknown>) => Promise<boolean>
function Start({ state, act, busy }: { state: State; act: Act; busy: boolean }) {
  const [name, type] = useState(state.name)
  const [code, enter] = useState('')
  const [saves, list] = useState<SaveFile[]>()
  const [chosen, choose] = useState('')
  useEffect(() => {
    newest().then(list, () => list([]))
  }, [])
  const save = saves?.find((s) => s.id === chosen) ?? saves?.[0]
  const ready = !!name.trim() && !busy
  return (
    <>
      <label className="together-name">
        Your name
        <span className="field">
          <input
            data-focus
            value={name}
            maxLength={24}
            placeholder="What your friend sees"
            onChange={(e) => type(e.target.value)}
          />
        </span>
      </label>
      <section className="help-section">
        <h3>Show your world</h3>
        {save ? (
          <>
            <Select
              label="World to share"
              value={save.id}
              onChange={choose}
              options={saves!.map((s) => [s.id, `${s.name} · ${when(s.time)}`] as const)}
            />
            <Button
              className="full primary"
              disabled={!ready}
              onClick={() => void act('share', { name, save: save.id })}
            >
              <Users /> {busy ? 'One moment…' : 'Share this world'}
            </Button>
          </>
        ) : (
          <p>{saves ? 'Beltline found no saves on this computer.' : 'Looking for your saves…'}</p>
        )}
      </section>
      <section className="help-section">
        <h3>See a friend's world</h3>
        {state.hosts.map((h) => (
          <div className="together-row" key={h.id}>
            <Button disabled={busy} onClick={() => void act('rejoin', { id: h.id })}>
              <MapIcon /> Join {h.name}
            </Button>
            <IconButton label={'Forget ' + h.name} onClick={() => void act('forget', { id: h.id })}>
              <Trash2 />
            </IconButton>
          </div>
        ))}
        <form
          className="together-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready && code.trim()) void act('join', { name, code })
          }}
        >
          <span className="field">
            <input
              aria-label="Code from your friend"
              placeholder="Code from your friend"
              value={code}
              maxLength={200}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => enter(e.target.value)}
            />
          </span>
          <Button type="submit" disabled={!ready || !code.trim()}>
            Join
          </Button>
        </form>
      </section>
      <p className="fine">
        Beltline asks your router to open a port while you are connected, and uses a free helper server
        when that is not enough. Everything is encrypted. You and your friend can see each other's
        internet address.
      </p>
    </>
  )
}
function Host({ state, act, busy }: { state: State; act: Act; busy: boolean }) {
  const { world, ready, code, asking } = state.hosting!
  const [copied, mark] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(code!)
      mark(code!)
    } catch {
      box.current?.select()
    }
  }
  return (
    <>
      <p>
        You are sharing <b>{world}</b>. The map follows each new save of it. Your friend can look, not
        change anything.
      </p>
      {asking.map((a) => (
        <div className="problem together-ask" key={a.id} role="alert">
          <span>
            <b>{a.name}</b> used your code and wants to see your world.
          </span>
          <Button className="primary" onClick={() => void act('answer', { id: a.id, yes: true })}>
            <Check /> Let in
          </Button>
          <Button onClick={() => void act('answer', { id: a.id, yes: false })}>No</Button>
        </div>
      ))}
      {state.friends.length > 0 && (
        <section className="help-section">
          <h3>Friends</h3>
          {state.friends.map((f) => (
            <div className="together-row" key={f.id}>
              <i className={f.online ? 'dot on' : 'dot'} />
              <span>
                {f.name}
                <small>{f.online ? wayText(f.way) : 'Not here now. Can join without a code.'}</small>
              </span>
              <IconButton label={'Remove ' + f.name} onClick={() => void act('remove', { id: f.id })}>
                <Trash2 />
              </IconButton>
            </div>
          ))}
        </section>
      )}
      <section className="help-section">
        {code ? (
          <>
            <h3>Code for your friend</h3>
            <textarea ref={box} className="together-code" readOnly rows={2} value={code} />
            <Button className="full" onClick={() => void copy()}>
              {copied === code ? <Check /> : <Copy />} {copied === code ? 'Copied' : 'Copy code'}
            </Button>
            <p className="fine">
              Works once, for one hour. You still choose whether to let them in. Keep Beltline open.
            </p>
          </>
        ) : (
          <Button className="full" disabled={busy || !ready} onClick={() => void act('code')}>
            <UserPlus /> Invite a friend
          </Button>
        )}
        {!ready && <p role="status">Connecting to the internet…</p>}
      </section>
      <Button className="full" disabled={busy} onClick={() => void act('stop')}>
        <X /> Stop sharing
      </Button>
    </>
  )
}
function Visit({
  state,
  act,
  busy,
  show,
  canShow,
}: {
  state: State
  act: Act
  busy: boolean
  show: () => void
  canShow: boolean
}) {
  const { host, stage, problem, way } = state.visiting!
  const name = host.name || 'your friend'
  const again = stage === 'ended' && state.hosts.some((h) => h.id === host.id)
  return (
    <>
      <p role={stage === 'ended' ? 'alert' : 'status'}>
        {stage === 'calling' && `Calling ${name}…`}
        {stage === 'waiting' && `Waiting for ${name} to let you in…`}
        {stage === 'open' &&
          (canShow ? `You see the world of ${name}. It follows each new save.` : 'Getting the map…')}
        {stage === 'lost' && `The connection to ${name} is gone. Beltline keeps trying.`}
        {stage === 'ended' && problem}
      </p>
      {stage === 'open' && <p className="fine">{wayText(way)}</p>}
      {canShow && (
        <Button className="full primary" onClick={show}>
          <MapIcon /> Show the map
        </Button>
      )}
      {again && (
        <Button className="full" disabled={busy} onClick={() => void act('rejoin', { id: host.id })}>
          <Users /> Join again
        </Button>
      )}
      <Button className="full" disabled={busy} onClick={() => void act('stop')}>
        <LogOut /> {stage === 'ended' ? 'Close' : 'Leave'}
      </Button>
    </>
  )
}
/** The button at the top, its dialog, and the friend's world once it arrives. */
export function Together({ onWorld }: { onWorld: (world: World, open: boolean) => void }) {
  const state = useTogether()
  const [open, show] = useState(false)
  const [busy, work] = useState(false)
  const [error, fail] = useState('')
  const [world, keep] = useState<World>()
  const first = useRef(true)
  const hosting = !!state?.hosting
  const visiting = state?.visiting
  const from = visiting?.host.name || 'Your friend'
  // The friend: each new map, the first one opens by itself.
  useEffect(() => {
    if (visiting) return
    first.current = true
    keep(undefined)
  }, [!visiting])
  useEffect(() => {
    if (!visiting?.stamp) return
    let current = true
    sharedWorld(from).then(
      (w) => {
        if (!current) return
        keep(w)
        fail('')
        onWorld(w, first.current)
        if (first.current) show(false)
        first.current = false
      },
      (e: Error) => current && fail(e.message),
    )
    return () => {
      current = false
    }
  }, [visiting?.stamp, visiting?.host.id])
  // The one who shares: pass on each new save of this world.
  useEffect(() => {
    if (!hosting) return
    let last = ''
    const look = async () => {
      const save = (await newest())[0]
      const key = save && save.name + save.time
      if (!save || key === last) return
      await ask('renew', { save: save.id })
      last = key
    }
    // A save the game is still writing is tried again next time.
    const timer = setInterval(() => void look().catch(() => {}), EVERY)
    return () => clearInterval(timer)
  }, [hosting])
  if (!state) return null
  const act: Act = async (what, body) => {
    work(true)
    fail('')
    try {
      await ask(what, body)
      return true
    } catch (e) {
      fail((e as Error).message)
      return false
    } finally {
      work(false)
    }
  }
  const asking = state.hosting?.asking[0]
  const on = hosting || (visiting && visiting.stage !== 'ended')
  return (
    <>
      <IconButton
        label="Plan together"
        className={on ? 'together-button on' : 'together-button'}
        onClick={() => show(true)}
      >
        <Users />
      </IconButton>
      {asking && !open && (
        <div className="toast together-toast" role="alert">
          <span>{asking.name} wants to see your world</span>
          <Button onClick={() => show(true)}>Answer</Button>
        </div>
      )}
      {open && (
        <Modal title="Plan together" onClose={() => show(false)}>
          <div className="together">
            {state.hosting ? (
              <Host state={state} act={act} busy={busy} />
            ) : visiting ? (
              <Visit
                state={state}
                act={act}
                busy={busy}
                canShow={!!world}
                show={() => {
                  if (world) onWorld(world, true)
                  show(false)
                }}
              />
            ) : (
              <Start state={state} act={act} busy={busy} />
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
