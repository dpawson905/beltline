import { useEffect, useState } from 'react'
import { Check, Download, Images, Map as MapIcon, RefreshCw, X } from 'lucide-react'
import { setArtEnabled, useArt, useLibraryInfo } from '../core/art'
import { checkSetup, getMap, readPictures, stopMap, useSetup, type Job } from '../desktop/setup'
import { findUpdate, installUpdate, useUpdates } from '../desktop/updates'
import { Button, IconButton, Toggle } from './UI'

function Progress({ job }: { job: Job }) {
  return (
    <div className="setup-progress">
      <span role="status">{job.text}</span>
      <div
        className="meter"
        role="progressbar"
        aria-label={job.text}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={job.part === undefined ? undefined : Math.round(job.part * 100)}
      >
        <i style={{ width: `${Math.max(2, 100 * (job.part ?? 0))}%` }} />
      </div>
      {job.canStop && <Button onClick={stopMap}>Pause</Button>}
    </div>
  )
}
export function Setup() {
  const { status, job, error } = useSetup()
  const [folder, type] = useState('')
  const [failed, blame] = useState<'pictures' | 'map'>()
  const info = useLibraryInfo(),
    shown = !!useArt()
  useEffect(() => {
    if (!job) void checkSetup()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!status) return null
  const pictures = () => {
    blame('pictures')
    void readPictures(folder)
  }
  const map = (sharp: boolean) => {
    blame('map')
    void getMap(sharp)
  }
  const problem = (kind: typeof failed) =>
    error && failed === kind && !job ? (
      <p className="error" role="alert">
        {error}
      </p>
    ) : null
  const [wide, close] = status.waiting
  return (
    <section className="help-section setup">
      <h3>Pictures and map</h3>
      <div className="setup-row">
        {status.pictures ? <Check /> : <Images />}
        <div>
          <b>Game pictures</b>
          <p>
            {!status.canRead
              ? status.pictures
                ? 'Your game’s own pictures are in use.'
                : 'The game does not run on this system, so Beltline uses its own drawings.'
              : status.pictures
                ? 'Your game’s own pictures are ready. Read them again after a game update.'
                : status.game
                  ? 'Beltline can show the real machines and parts from your installed game. They stay on this computer.'
                  : 'Satisfactory was not found. Paste the folder it is installed in.'}
          </p>
          {status.canRead && !status.game && (
            <input
              className="field"
              aria-label="Satisfactory folder"
              placeholder="…/steamapps/common/Satisfactory"
              value={folder}
              onChange={(e) => type(e.target.value)}
            />
          )}
          {job?.kind === 'pictures' ? (
            <Progress job={job} />
          ) : (
            status.canRead && (
              <Button
                className={status.pictures ? '' : 'primary'}
                disabled={!!job || (!status.game && !folder.trim())}
                onClick={pictures}
              >
                {status.pictures ? 'Read again' : 'Use my game’s pictures'}
              </Button>
            )
          )}
          {info && (
            <Toggle value={shown} onChange={setArtEnabled}>
              Show game pictures
            </Toggle>
          )}
          {problem('pictures')}
        </div>
      </div>
      <div className="setup-row">
        {status.map ? <Check /> : <MapIcon />}
        <div>
          <b>Detailed map</b>
          <p>
            {status.map
              ? status.sharp
                ? 'The detailed map is ready, with the sharpest close-ups.'
                : 'The detailed map is ready. You can add sharper close-ups (5 GB).'
              : 'A realistic map of the whole world, made by FICSIT Atlas. It downloads once (1.3 GB).'}
          </p>
          {job?.kind === 'map' || job?.kind === 'sharp' ? (
            <Progress job={job} />
          ) : (
            !(status.map && status.sharp) && (
              <Button
                className={status.map ? '' : 'primary'}
                disabled={!!job}
                onClick={() => map(status.map)}
              >
                <Download />
                {(status.map ? close : wide)
                  ? 'Continue'
                  : status.map
                    ? 'Add sharper close-ups'
                    : 'Get the map'}
              </Button>
            )
          )}
          {problem('map')}
        </div>
      </div>
    </section>
  )
}
// One line on Home until the pictures and map are there, or you wave it away.
const LATER = 'beltline.setup.later'
export function SetupHint({ open }: { open: () => void }) {
  const { status, job } = useSetup()
  const [later, wait] = useState(() => localStorage.getItem(LATER) === 'yes')
  if (job)
    return (
      <div className="surface setup-hint">
        <Progress job={job} />
      </div>
    )
  const pictures = status?.canRead && !status.pictures
  if (!status || later || (!pictures && status.map)) return null
  return (
    <div className="surface setup-hint">
      <Images />
      <span>
        {pictures
          ? status.map
            ? 'Show the real machines and parts from your game.'
            : 'Show the real pictures from your game and a detailed map.'
          : 'Show your world on a detailed map.'}
      </span>
      <Button className="primary" onClick={open}>
        Set up
      </Button>
      <IconButton
        label="Not now"
        onClick={() => {
          localStorage.setItem(LATER, 'yes')
          wait(true)
        }}
      >
        <X />
      </IconButton>
    </div>
  )
}
export function UpdateToast() {
  const { ready, busy, error } = useUpdates()
  const [hidden, hide] = useState<string>()
  if (!ready || hidden === ready) return null
  return (
    <div className="toast" role="status">
      <span>{error ?? `Beltline ${ready} is ready.`}</span>
      <Button disabled={busy} onClick={() => void installUpdate()}>
        {busy ? 'Installing…' : 'Restart to update'}
      </Button>
      <IconButton label="Later" onClick={() => hide(ready)}>
        <X />
      </IconButton>
    </div>
  )
}
export function Version() {
  const { status } = useSetup()
  const { ready, busy, checked, error } = useUpdates()
  if (!status) return null
  return (
    <section className="help-section setup-version">
      <span role="status">
        Beltline {status.version}
        {error
          ? ' · ' + error
          : ready
            ? ` · ${ready} is ready`
            : checked && !busy
              ? ' · Up to date'
              : ''}
      </span>
      <Button disabled={busy} onClick={() => void (ready ? installUpdate() : findUpdate())}>
        <RefreshCw />
        {busy ? 'One moment…' : ready ? 'Restart to update' : 'Check for updates'}
      </Button>
    </section>
  )
}
