import { useState, useEffect } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, X, Link2, Check } from 'lucide-react'
import { connectionLink, encodeProposal, type Proposal } from '../core/share'
import type { Junction } from '../core/connections'
import type { Route, Run } from '../core/routing'
import { nameOf, fmt } from '../core/catalog'
import { IconButton, Select } from './UI'

export function BeltTrace({
  network,
  share,
  visible,
  current,
  route,
  choose,
  floor = 0,
  showFloor,
}: {
  network: Junction[]
  share?: Pick<Proposal, 'project' | 'view'>
  visible: Junction[]
  current: Junction
  route: Route
  choose: (id: string | null) => void
  floor?: number
  showFloor?: (n: number) => void
}) {
  const [copied, setCopied] = useState(false)
  const [fallback, setFallback] = useState('')
  const [failure, fail] = useState(false)
  useEffect(() => {
    setFallback('')
    fail(false)
    setCopied(false)
  }, [current.id, floor, share?.project])
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2400)
    return () => window.clearTimeout(timer)
  }, [copied])
  async function copy() {
    if (!share) return
    let link = ''
    try {
      const url = new URL(location.pathname, location.origin)
      url.hash = 'plan=' + encodeProposal(share.project, undefined, share.view)
      link = connectionLink(url.href, current.key, floor || current.from)
      await navigator.clipboard.writeText(link)
      setFallback('')
      setCopied(true)
    } catch {
      if (link) setFallback(link)
      else fail(true)
    }
  }
  const index = visible.indexOf(current)
  const move = (n: number) => choose(visible[(index + n + visible.length) % visible.length].id)
  const through = (j: Junction) => !!floor && floor !== j.from && floor !== j.to
  const entry = (l: Run, inlet: boolean) => {
    const id = inlet ? l.from : l.to
    // Include the other end of a lift even when its floor is hidden.
    const junction = network.find((j) => j.id === id)
    const next = route.machines.find((m) => m.id === id)
    const label = junction?.key ?? (next ? nameOf(next.type) : inlet ? 'Supply' : 'Output')
    const text = fmt(l.rate) + ' · ' + label
    const remote = !!showFloor && !!floor && l.floor !== floor
    const follow = () => {
      if (remote) showFloor(l.floor)
      if (junction) choose(id)
    }
    return junction || remote ? (
      <button
        key={id}
        type="button"
        title={(junction?.label ?? label) + ' · F' + l.floor}
        onClick={follow}
      >
        {text}
      </button>
    ) : (
      <span key={id}>{text}</span>
    )
  }
  const floorButton = (n: number) => (
    <button
      type="button"
      aria-pressed={n === floor}
      aria-label={
        floor === n ? 'Show all floors along ' + current.key : 'Follow ' + current.key + ' to floor ' + n
      }
      title={floor === n ? 'All floors' : 'Go to F' + n}
      onClick={() => showFloor?.(floor === n ? 0 : n)}
    >
      F{n}
    </button>
  )
  return (
    <aside className="belt-trace surface" aria-label="Belt connections">
      <div className="trace-controls">
        <IconButton label="Previous connection" onClick={() => move(-1)}>
          <ChevronLeft />
        </IconButton>
        <Select
          label="Selected connection"
          value={current.id}
          onChange={choose}
          options={visible.map(
            (j) =>
              [
                j.id,
                j.label +
                  ' · ' +
                  (j.item ? nameOf(j.item) : 'Empty') +
                  (through(j) ? ' · Passes through' : ''),
              ] as const,
          )}
        />
        <IconButton label="Next connection" onClick={() => move(1)}>
          <ChevronRight />
        </IconButton>
        {share && (
          <IconButton
            label={copied ? 'Connection link copied' : 'Copy connection link'}
            title={
              copied
                ? 'Link copied'
                : 'Copy connection and plan settings for AI. Excludes saves, notes and progress.'
            }
            onClick={() => void copy()}
          >
            {copied ? <Check /> : <Link2 />}
          </IconButton>
        )}
        <IconButton label="Close trace" onClick={() => choose(null)}>
          <X />
        </IconButton>
      </div>
      <div className="trace-rates" aria-live="polite">
        <div className="trace-in">
          <small>In / min</small>
          {current.inputs.map((l) => entry(l, true))}
        </div>
        {current.from !== current.to && showFloor ? (
          <span className="trace-jump">
            <small>{through(current) ? 'Passes F' + floor : 'View floor'}</small>
            <span>
              {floorButton(current.from)}
              <ArrowRight />
              {floorButton(current.to)}
            </span>
          </span>
        ) : (
          <span>
            <small>
              F{current.from}
              {current.from === current.to ? '' : ' → F' + current.to}
            </small>
            <ArrowRight />
          </span>
        )}
        <div className="trace-out">
          <small>Out / min</small>
          {current.outputs.map((l) => entry(l, false))}
        </div>
      </div>
      {fallback && (
        <input
          aria-label="Connection link"
          className="field copy-connection"
          readOnly
          value={fallback}
          onFocus={(e) => e.target.select()}
        />
      )}
      {failure && (
        <small className="error">This plan is too large for a link. Export Plan JSON instead.</small>
      )}
      {current.issues.length > 0 && <small className="error">{current.issues.join(' · ')}</small>}
    </aside>
  )
}
