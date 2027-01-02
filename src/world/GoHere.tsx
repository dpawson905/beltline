import { useState } from 'react'
import { Navigation, Undo2, X } from 'lucide-react'
import { Button, IconButton } from '../components/UI'
import { goTo, type Spot } from '../desktop/game'
import type { XY } from './land'

export type Target = XY & { z?: number }
// Moves the player's character to a place on the map, and back.
export function GoHere({ target, onClose }: { target?: Target; onClose: () => void }) {
  const [busy, work] = useState(false)
  const [error, fail] = useState(''),
    [done, say] = useState('')
  const [before, remember] = useState<Spot>()
  async function go(to: Target, back = false) {
    work(true)
    fail('')
    say('')
    try {
      const from = await goTo(to, back)
      remember(back ? undefined : from)
      say(back ? 'You are back where you were.' : 'You are there.')
    } catch (e) {
      fail((e as Error).message)
    }
    work(false)
  }
  return (
    <aside className="site-tools draw-panel surface" aria-label="Go to a place in the game">
      <div className="row">
        <h2>Go here</h2>
        <IconButton label="Stop choosing a place" disabled={busy} onClick={onClose}>
          <X />
        </IconButton>
      </div>
      <p role="status">
        {busy
          ? 'Waiting for the land to load…'
          : done ||
            (target
              ? `${Math.round(target.x)}, ${Math.round(target.y)}${target.z === undefined ? '' : ` at ${Math.round(target.z)} m high`}`
              : 'Click where you want to be in the game.')}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        {target && (
          <Button className="primary" disabled={busy} onClick={() => void go(target)}>
            <Navigation /> Go here
          </Button>
        )}
        {before && (
          <Button disabled={busy} onClick={() => void go(before, true)}>
            <Undo2 /> Go back
          </Button>
        )}
      </div>
      {target && <p className="fine">There may be creatures, gas or radiation. Save first.</p>}
    </aside>
  )
}
