import { useEffect, useRef, useState } from 'react'
import { Bot, ChevronRight, FileDiff, FolderClock } from 'lucide-react'
import { Button, Modal, SearchField } from '../components/UI'
import { fmt } from '../core/catalog'
import { isDesktop } from '../core/desktop'
import { call } from '../desktop/rust'
import type { SaveFile } from '../inventory/saves'
import type { Source } from './read'
type Entry = SaveFile
async function readList(signal: AbortSignal) {
  if (isDesktop) return call<Entry[]>('list_saves')
  const res = await fetch('/__beltline/saves', { signal, headers: { 'X-Beltline-Local': 'read' } })
  if (!res.ok || !res.headers.get('Content-Type')?.includes('application/json')) throw new Error()
  const rows = await res.json()
  if (!Array.isArray(rows)) throw new Error()
  return rows as Entry[]
}
async function copyToLibrary(entry: Entry, signal?: AbortSignal) {
  if (isDesktop)
    return call<string>('add_to_library', {
      id: entry.id,
      stamp: new Date(entry.time).toISOString().slice(0, 19).replaceAll(':', '-'),
    })
  const res = await fetch('/__beltline/saves/' + entry.id, {
    method: 'POST',
    signal,
    headers: { 'X-Beltline-Local': 'add-to-library' },
  })
  if (!res.ok) throw new Error()
  return (await res.json()).filename as string | undefined
}

export function LocalSaves({
  onClose,
  onOpen,
  canCompare,
}: {
  onClose: () => void
  onOpen: (file: Source, compare: boolean) => void
  canCompare: boolean
}) {
  const [files, list] = useState<Entry[]>()
  const [error, fail] = useState(''),
    [query, change] = useState('')
  const [loading, set] = useState(false),
    [compare, diff] = useState(false)
  const [sharing, share] = useState(false),
    [library, offer] = useState(!isDesktop)
  const [picked, pick] = useState<Entry>()
  const [added, success] = useState('')
  const [limit, show] = useState(40)
  const cancel = useRef<AbortController>(null)
  useEffect(() => {
    const controller = new AbortController()
    cancel.current = controller
    if (isDesktop) void call<boolean>('has_library').then(offer)
    void readList(controller.signal)
      .then(list)
      .catch(() => {
        if (!controller.signal.aborted)
          fail('No local save folder was found. Use Open save or blueprint to choose a file manually.')
      })
    return () => controller.abort()
  }, [])
  async function addCopy(entry: Entry) {
    if (loading) return
    set(true)
    fail('')
    try {
      const filename = await copyToLibrary(entry, cancel.current?.signal)
      if (!filename) throw new Error()
      success(filename)
    } catch {
      if (!cancel.current?.signal.aborted)
        fail('Could not add this copy. Check the library folder or refresh the list.')
    } finally {
      set(false)
    }
  }
  async function open(entry: Entry) {
    if (sharing) {
      pick(entry)
      return
    }
    if (loading) return
    if (isDesktop) {
      onOpen(entry, compare)
      onClose()
      return
    }
    set(true)
    fail('')
    try {
      const res = await fetch('/__beltline/saves/' + entry.id, {
        signal: cancel.current?.signal,
        headers: { 'X-Beltline-Local': 'read' },
      })
      if (!res.ok || res.headers.get('Content-Type') !== 'application/octet-stream') throw new Error()
      const blob = await res.blob()
      if (blob.size !== entry.bytes) throw new Error()
      onOpen(new File([blob], entry.name, { lastModified: entry.time }), compare)
      onClose()
    } catch {
      if (!cancel.current?.signal.aborted) {
        set(false)
        fail('This save changed or its link expired. Reopen Local saves to refresh the list.')
      }
    }
  }
  const filtered = files?.filter((f) => f.name.toLowerCase().includes(query.trim().toLowerCase()))
  if (picked)
    return (
      <Modal
        title={added ? 'Copy added' : 'Add one save to the agent library?'}
        onClose={onClose}
        actions={
          added ? (
            <Button className="primary" onClick={onClose}>
              Done
            </Button>
          ) : (
            <>
              <Button
                disabled={loading}
                onClick={() => {
                  pick(undefined)
                  fail('')
                }}
              >
                Back
              </Button>
              <Button disabled={loading} className="primary" onClick={() => void addCopy(picked)}>
                <Bot />
                {loading ? 'Copying…' : 'Add local copy'}
              </Button>
            </>
          )
        }
      >
        {added ? (
          <>
            <p>
              The agent can now inspect <code>{added}</code> using Beltline MCP. Your original save is
              untouched.
            </p>
            <p>
              Ask your agent to check observed limits first and give you one fix at a time. Remove the
              copy from the agent library when you are finished.
            </p>
          </>
        ) : (
          <>
            <h3>{picked.name}</h3>
            <p>
              Make a local copy in your Beltline agent library. Agents with access can read this
              snapshot, including map data, player-built structures and custom names. Their responses may
              send details to a model provider.
            </p>
            <p>
              Only this snapshot is copied. To stop access, delete its copy from the library. The default
              folder is <code>.beltline</code> in this project.
            </p>
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </Modal>
    )
  return (
    <Modal title="Local saves" onClose={onClose} wide>
      <p>
        Read-only view of your Satisfactory saves. Opening a world never changes it. Your AI agent has
        its own separate library.
      </p>
      {error && <p className="error">{error}</p>}
      {!files && !error && <p role="status">Finding local saves…</p>}
      {files && (
        <>
          <div className="row local-search">
            <SearchField
              label="Find a save"
              value={query}
              onChange={(s) => {
                change(s)
                show(40)
              }}
            />
            {canCompare && (
              <Button
                disabled={loading}
                aria-pressed={compare}
                className={compare ? 'primary' : ''}
                onClick={() => {
                  diff(!compare)
                  share(false)
                }}
              >
                <FileDiff />
                Compare
              </Button>
            )}
          </div>
          {library && (
            <Button
              className={'full library-share' + (sharing ? ' primary' : '')}
              aria-pressed={sharing}
              disabled={loading}
              onClick={() => {
                share(!sharing)
                diff(false)
              }}
            >
              <Bot />
              Add to agent library
            </Button>
          )}
          {sharing && <p>Choose a snapshot. You’ll review it before making a local copy.</p>}
          {compare && <p>Choose another snapshot from this world to compare with the open one.</p>}
          <small role="status">
            {loading ? 'Reading save…' : fmt(filtered!.length) + ' saves · Most recent first'}
          </small>
          {filtered?.slice(0, limit).map((f) => (
            <button
              type="button"
              key={f.id}
              className="pick-row saved-file"
              onClick={() => void open(f)}
              disabled={loading}
            >
              <FolderClock />
              <span>
                {f.name}
                <small>
                  {new Date(f.time).toLocaleString()} · {fmt(f.bytes / 1048576, 2)} MB
                </small>
              </span>
              <ChevronRight />
            </button>
          ))}
          {filtered!.length > limit && (
            <Button className="full" onClick={() => show(limit + 40)}>
              Show more
            </Button>
          )}
        </>
      )}
    </Modal>
  )
}
