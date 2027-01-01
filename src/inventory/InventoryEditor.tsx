import { useEffect, useMemo, useRef, useState } from 'react'
import { FolderClock, Package, Plus, RotateCcw, Save, Trophy, TriangleAlert, X } from 'lucide-react'
import {
  Button,
  CheckButton,
  IconButton,
  SearchField,
  Select,
  Sidebar,
  Tabs,
  Toggle,
} from '../components/UI'
import { Picture } from '../components/Picture'
import { fmt, humanize, nameOf } from '../core/catalog'
import {
  applyChanges,
  carried,
  fitChanges,
  freeSlots,
  totals,
  type Changes,
  type Inventory,
} from '../core/inventory'
import type { PartsRequest } from '../planner/CanBuild'
import { editCopy, listSaves, openSave, type SaveFile } from './saves'
import { itemsFrom, lockReason, milestones } from '../core/milestones'

const views = [
  ['items', 'Items', Package],
  ['milestones', 'Milestones', Trophy],
] as const
const tiers = [...new Set(Object.values(milestones).map((m) => m.tier))]

// Apply each valid keystroke so Save is ready without leaving the field.
function Amount({
  label,
  value,
  onChange,
}: {
  label: string
  value: number
  onChange: (n: number) => void
}) {
  const [draft, type] = useState<string>()
  return (
    <input
      className="number"
      type="number"
      inputMode="numeric"
      min={0}
      step={1}
      aria-label={label}
      value={draft ?? value}
      onChange={(e) => {
        type(e.target.value)
        const n = Number(e.target.value)
        if (e.target.value && Number.isSafeInteger(n) && n >= 0) onChange(n)
      }}
      onBlur={() => type(undefined)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
}

export default function InventoryEditor({
  wanted,
  clear,
}: {
  wanted?: PartsRequest
  clear: () => void
}) {
  const [files, list] = useState<SaveFile[]>()
  const [file, choose] = useState<SaveFile>()
  const [data, load] = useState<Inventory>()
  const [playerId, pickPlayer] = useState('')
  const [changes, edit] = useState<Changes>({})
  const [chosen, unlock] = useState<string[]>([])
  const [view, see] = useState<(typeof views)[number][0]>('items')
  const [search, query] = useState(''),
    [fileSearch, findFile] = useState('')
  const [carrying, only] = useState(false)
  const [busy, work] = useState<'' | 'list' | 'open' | 'save'>('')
  const [error, fail] = useState(''),
    [saved, success] = useState('')
  const [expanded, expand] = useState(false)
  const [limit, show] = useState(40)
  const [note, tell] = useState('')
  const job = useRef<AbortController>(null)

  async function run(kind: 'list' | 'open' | 'save', action: (signal: AbortSignal) => Promise<void>) {
    job.current?.abort()
    const controller = (job.current = new AbortController())
    work(kind)
    fail('')
    try {
      await action(controller.signal)
    } catch (e) {
      if (!controller.signal.aborted) fail((e as Error).message)
    } finally {
      if (job.current === controller) work('')
    }
  }
  function refresh() {
    choose(undefined)
    load(undefined)
    edit({})
    unlock([])
    void run('list', async (signal) => {
      const rows = await listSaves(signal)
      if (!signal.aborted) list(rows)
    })
  }
  useEffect(() => {
    refresh()
    return () => job.current?.abort()
  }, [])
  function open(entry: SaveFile, preferred?: string) {
    success('')
    tell('')
    void run('open', async (signal) => {
      const next = await openSave(entry, signal)
      if (signal.aborted) return
      choose(entry)
      load(next)
      pickPlayer((next.players.find((p) => p.id === preferred) ?? next.players[0]).id)
      edit({})
      unlock([])
      query('')
    })
  }
  const player = data?.players.find((p) => p.id === playerId)
  const now = useMemo(() => totals(player?.slots ?? []), [player])
  const preview = useMemo(() => {
    try {
      return { slots: applyChanges(player?.slots ?? [], changes), problem: '' }
    } catch (e) {
      return { slots: player?.slots ?? [], problem: (e as Error).message }
    }
  }, [player, changes])
  const changed = Object.keys(changes)
  const others = useMemo(() => {
    const sum = new Map<string, number>()
    for (const s of player?.slots ?? [])
      if (s.fixed && s.id) sum.set(s.id, (sum.get(s.id) ?? 0) + s.count)
    return [...sum]
  }, [player])
  // Items from a milestone chosen in this edit can be added at the same time.
  const available = useMemo(
    () =>
      [...new Set([...(data?.unlocked ?? []), ...itemsFrom(chosen)])].sort((a, b) =>
        carried[a].name.localeCompare(carried[b].name),
      ),
    [data, chosen],
  )
  function toggle(id: string) {
    success('')
    fail('')
    const next = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]
    unlock(next)
    const keep = new Set([...(data?.unlocked ?? []), ...itemsFrom(next)])
    edit((last) => Object.fromEntries(Object.entries(last).filter(([item]) => keep.has(item))))
  }
  // Open the save the parts were checked against once, with a fresh list.
  // Keep the open save when changing it would drop unsaved edits.
  const matching = !!wanted?.save && file?.name === wanted.save.name && file.time === wanted.save.time
  const opened = useRef<PartsRequest>(null)
  useEffect(() => {
    if (wanted?.save && !matching && !changed.length && !chosen.length) refresh()
  }, [wanted])
  useEffect(() => {
    const save = wanted?.save
    if (!save || file || !files || opened.current === wanted) return
    opened.current = wanted
    const match = files.find((f) => f.name === save.name && f.time === save.time)
    if (match) open(match, wanted.player)
  }, [files])
  function addWanted() {
    if (!wanted || !player) return
    const open = new Set(available)
    const entries = Object.entries(wanted.items)
    const locked = entries.filter(([id]) => !open.has(id))
    const { changes: next, left } = fitChanges(
      player.slots,
      changes,
      Object.fromEntries(entries.filter(([id]) => open.has(id))),
    )
    const names = (list: [string, number][]) =>
      list.map(([id, n]) => `${fmt(n)} ${carried[id]?.name ?? nameOf(id)}`).join(', ')
    edit(next)
    see('items')
    success('')
    fail('')
    tell(
      [
        'Parts added to your changes. Review them, then save.',
        Object.keys(left).length && `No room for ${names(Object.entries(left))}.`,
        locked.length && `Not unlocked in this save: ${names(locked)}.`,
      ]
        .filter(Boolean)
        .join(' '),
    )
    clear()
  }
  const visible = useMemo(() => {
    const text = search.trim().toLowerCase()
    return available
      .filter(
        (id) => carried[id].name.toLowerCase().includes(text) && (!carrying || now[id] || id in changes),
      )
      .sort((a, b) => Number(!!now[b]) - Number(!!now[a]))
  }, [available, search, carrying, now, changes])
  function change(id: string, target: number) {
    success('')
    fail('')
    edit((last) => {
      const next = { ...last, [id]: Math.max(0, Math.round(target)) }
      if (next[id] === (now[id] ?? 0)) delete next[id]
      return next
    })
  }
  function save() {
    if (!file || !player) return
    void run('save', async (signal) => {
      const edit = { player: player.id, changes, milestones: chosen }
      const filename = await editCopy(file, edit, signal)
      if (signal.aborted) return
      refresh()
      success(filename)
    })
  }
  const matches = files?.filter((f) => f.name.toLowerCase().includes(fileSearch.trim().toLowerCase()))
  const total = player?.slots.length ?? 0
  return (
    <>
      <Sidebar title="My inventory" expanded={expanded} setExpanded={expand}>
        {file && player ? (
          <>
            <section className="plan-section">
              <h2>{file.name}</h2>
              <p>
                {data!.session} · {new Date(file.time).toLocaleString()}
              </p>
              {data!.players.length > 1 && (
                <label>
                  Player
                  <Select
                    label="Player"
                    value={playerId}
                    onChange={(id) => {
                      pickPlayer(id)
                      edit({})
                    }}
                    options={data!.players.map((p) => [p.id, p.name] as const)}
                  />
                </label>
              )}
              <div className="metric">
                Slots used
                <b>
                  {fmt(total - freeSlots(preview.slots))} / {fmt(total)}
                </b>
              </div>
              <Button className="full" disabled={!!busy} onClick={refresh}>
                <FolderClock />
                Choose another save
              </Button>
            </section>
            <section className="plan-section">
              <h2>Changes</h2>
              {changed.map((id) => (
                <div className="metric" key={id}>
                  {carried[id].name}
                  <b>
                    {fmt(now[id] ?? 0)} → {fmt(changes[id])}
                  </b>
                </div>
              ))}
              {chosen.map((id) => (
                <div className="metric" key={id}>
                  {milestones[id].name}
                  <b>Unlock</b>
                </div>
              ))}
              {!changed.length && !chosen.length && <p>Set an item amount or choose a milestone.</p>}
              {preview.problem && (
                <p className="problem" role="alert">
                  <TriangleAlert />
                  {preview.problem}
                </p>
              )}
              <Button
                className="full primary"
                disabled={!!busy || (!changed.length && !chosen.length) || !!preview.problem}
                onClick={save}
              >
                <Save />
                {busy === 'save' ? 'Saving and checking…' : 'Save as new file'}
              </Button>
              {(!!changed.length || !!chosen.length) && (
                <Button
                  className="full"
                  disabled={!!busy}
                  onClick={() => {
                    edit({})
                    unlock([])
                  }}
                >
                  <RotateCcw />
                  Undo all changes
                </Button>
              )}
              <p className="fine">
                Your original save is never changed. The new file appears beside it in the game’s Load
                menu.
              </p>
            </section>
          </>
        ) : (
          <section className="plan-section">
            <p>
              Choose a save, then set how many of each unlocked item you carry or unlock milestones. Save
              in the game first so you start from where you left off.
            </p>
          </section>
        )}
      </Sidebar>
      <div className="document surface inventory-editor">
        {error && (
          <p className="problem" role="alert">
            <TriangleAlert />
            {error}
          </p>
        )}
        {wanted && (
          <div className="parts-wanted">
            <p>
              <b>{wanted.plan}</b> needs{' '}
              {Object.entries(wanted.items)
                .map(([id, n]) => `${fmt(n)} ${carried[id]?.name ?? nameOf(id)}`)
                .join(', ')}
              .{!player && ' Choose a save to add them to.'}
              {player && wanted.save && !matching && ` These were checked against ${wanted.save.name}.`}
            </p>
            <div className="row">
              {player && (
                <Button className="primary" disabled={!!busy} onClick={addWanted}>
                  <Plus />
                  Add to {player.name}
                </Button>
              )}
              <Button onClick={clear}>Dismiss</Button>
            </div>
          </div>
        )}
        {note && player && (
          <p className="saved-note" role="status">
            {note}
          </p>
        )}
        {saved && (
          <p className="saved-note" role="status">
            Saved <b>{saved}</b>. In the game, open <b>Load Game</b> and choose it.
          </p>
        )}
        {!data || !player ? (
          <>
            <div className="doc-heading">
              <h2>Choose a save</h2>
              <div className="row">
                <SearchField
                  label="Find a save"
                  value={fileSearch}
                  onChange={(s) => {
                    findFile(s)
                    show(40)
                  }}
                />
                <Button disabled={!!busy} onClick={refresh}>
                  Refresh
                </Button>
              </div>
            </div>
            {busy && busy !== 'save' && (
              <p role="status">{busy === 'open' ? 'Reading save…' : 'Finding local saves…'}</p>
            )}
            {matches?.slice(0, limit).map((f) => (
              <button
                type="button"
                key={f.id}
                className="pick-row saved-file"
                disabled={!!busy}
                onClick={() => open(f)}
              >
                <FolderClock />
                <span>
                  {f.name}
                  <small>
                    {new Date(f.time).toLocaleString()} · {fmt(f.bytes / 1048576, 2)} MB
                  </small>
                </span>
              </button>
            ))}
            {matches && !matches.length && <p className="empty">No saves match.</p>}
            {matches && matches.length > limit && (
              <Button className="full" onClick={() => show(limit + 40)}>
                Show more
              </Button>
            )}
          </>
        ) : view === 'milestones' ? (
          <>
            <Tabs label="Edit" tabs={views} value={view} onChange={see} className="config-tabs" />
            <p>
              {data.progress.maxTier
                ? `Your Space Elevator progress allows milestones up to Tier ${data.progress.maxTier}. They unlock without using any parts.`
                : 'Finish the HUB upgrades in the game to open milestones.'}
            </p>
            {tiers.map((tier) => (
              <section key={tier} className="milestone-tier">
                <h2>Tier {tier}</h2>
                {Object.entries(milestones)
                  .filter(([, m]) => m.tier === tier)
                  .map(([id, m]) => {
                    const reason = lockReason(id, data.progress)
                    return reason ? (
                      <div className="metric" key={id}>
                        <span>{m.name}</span>
                        <small>{reason}</small>
                      </div>
                    ) : (
                      <CheckButton key={id} checked={chosen.includes(id)} onChange={() => toggle(id)}>
                        {m.name}
                      </CheckButton>
                    )
                  })}
              </section>
            ))}
          </>
        ) : (
          <>
            <Tabs label="Edit" tabs={views} value={view} onChange={see} className="config-tabs" />
            <div className="doc-heading">
              <h2>Unlocked items</h2>
              <div className="row">
                <Toggle value={carrying} onChange={only}>
                  Only what I carry
                </Toggle>
                <SearchField label="Find an item" value={search} onChange={query} />
              </div>
            </div>
            <div className="item-row table-head">
              <span>Item</span>
              <span>In save</span>
              <span>New amount</span>
            </div>
            {visible.map((id) => {
              const { name, stack } = carried[id]
              const count = now[id] ?? 0
              const target = changes[id] ?? count
              return (
                <div className={'item-row' + (id in changes ? ' changed' : '')} key={id}>
                  <span className="row">
                    <Picture id={id} />
                    <span>
                      {name}
                      <small>Stack of {fmt(stack)}</small>
                    </span>
                  </span>
                  <span>{fmt(count)}</span>
                  <span className="row">
                    <div className="field">
                      <Amount label={name + ' amount'} value={target} onChange={(n) => change(id, n)} />
                    </div>
                    <Button
                      aria-label={`Add a stack of ${name}`}
                      disabled={!!busy}
                      onClick={() => change(id, target + stack)}
                    >
                      <Plus />
                      {fmt(stack)}
                    </Button>
                    {id in changes && (
                      <IconButton label={'Undo ' + name} onClick={() => change(id, count)}>
                        <X />
                      </IconButton>
                    )}
                  </span>
                </div>
              )
            })}
            {!visible.length && (
              <p className="empty">No unlocked item matches. Locked items are not listed.</p>
            )}
            {!!others.length && (
              <p className="fine">
                Carried but not editable here (equipment and mod items):{' '}
                {others
                  .map(([id, n]) => `${humanize(id.replace('EquipmentDescriptor', ''))} × ${n}`)
                  .join(', ')}
                . These stay exactly as they are.
              </p>
            )}
          </>
        )}
      </div>
    </>
  )
}
