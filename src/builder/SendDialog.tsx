import { useEffect, useState } from 'react'
import { ChevronDown, Check, Download, FileJson, Gamepad2, Lock } from 'lucide-react'
import { nameOf } from '../core/catalog'
import { download, saveText } from '../core/export'
import { Button, Modal, Select } from '../components/UI'
import { isDesktop } from '../core/desktop'
import { InGame } from './InGame'
import { survey } from '../desktop/game'
import { designZip, listSessions, makeFile, sendToGame } from './file'
import type { Lock as Need } from './unlocks'
import { materialsOf, shardsFor, sizeOf, type Board } from './workshop'

export function SendDialog({
  board,
  locks,
  blockers,
  onClose,
}: {
  board: Board
  locks?: Need[]
  blockers: string[]
  onClose: () => void
}) {
  const [sessions, list] = useState<string[]>()
  const [session, choose] = useState('')
  const [busy, work] = useState(''),
    [problem, fail] = useState(''),
    [sent, finish] = useState<{ name: string; session: string }>()
  useEffect(() => {
    listSessions()
      .then((v) => {
        list(v.sessions)
        choose(v.sessions[0] ?? '')
      })
      .catch(() => list([]))
  }, [])
  async function run(label: string, job: () => Promise<void>) {
    work(label)
    fail('')
    try {
      await job()
    } catch (e) {
      fail((e as Error).message)
    }
    work('')
  }
  const ready = !blockers.length && !busy
  return (
    <Modal title="Use this blueprint" onClose={onClose}>
      {!!locks?.length && (
        <div className="bp-lockbox">
          <b>
            <Lock /> You can send it now, but not place it yet
          </b>
          <ul>
            {locks.map((l) => (
              <li key={l.what}>
                {l.what} <span>{l.label}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {blockers.map((text) => (
        <p className="problem" key={text}>
          {text}
        </p>
      ))}
      <section className="bp-send">
        <h3>Send to the game</h3>
        {sent ? (
          <p className="bp-sent" role="status">
            <Check /> <b>{sent.name}</b> is in the blueprints of {sent.session}. Load that save, open the
            build menu and look under Blueprints.
          </p>
        ) : sessions?.length ? (
          <>
            <div className="bp-line">
              <span>Session</span>
              <Select
                label="Session"
                value={session}
                options={sessions.map((s) => [s, s] as const)}
                onChange={choose}
              />
            </div>
            <Button
              className="primary full"
              disabled={!ready}
              onClick={() =>
                void run('send', async () => {
                  const { filename } = await sendToGame(board, session)
                  finish({ name: filename, session })
                })
              }
            >
              <Gamepad2 /> {busy === 'send' ? 'Sending…' : 'Send to game'}
            </Button>
            <p className="fine">
              Adds a new blueprint file. Your saves and other blueprints stay as they are.
            </p>
          </>
        ) : (
          <p>
            {sessions
              ? 'No Satisfactory saves were found on this computer. Download the files instead.'
              : 'Looking for your saves…'}
          </p>
        )}
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
      </section>
      {isDesktop && (
        <InGame
          look={() => survey(board)}
          ready={ready}
          intro={`Face an open area of ${sizeOf(board)} × ${sizeOf(board)} m. Use a new Creative world, because this is experimental.`}
        />
      )}
      <div className="bp-buttons">
        <Button
          disabled={!ready}
          onClick={() =>
            void run('zip', async () => {
              const file = await makeFile(board)
              const zip = designZip(file)
              download(
                new Blob([zip.buffer as ArrayBuffer], { type: 'application/zip' }),
                file.name + '.zip',
              )
            })
          }
        >
          <Download /> {busy === 'zip' ? 'Preparing…' : 'Blueprint files'}
        </Button>
        <Button
          onClick={() =>
            saveText(
              JSON.stringify({
                app: 'beltline',
                design: {
                  ...board,
                  belts: board.belts.map(({ id, from, to, tier }) => ({ id, from, to, tier })),
                },
              }),
              board.name + '.blueprint.json',
              'application/json',
            )
          }
        >
          <FileJson /> Design copy
        </Button>
      </div>
      {board.parts.some((p) => shardsFor(p.clock)) && (
        <p>
          In a blueprint file, machines above 100% start at 100%. Add the power shards after placing it.
        </p>
      )}
      <p className="fine">
        Blueprint files are experimental. Each one is read back and its connections checked, but try it
        in a test session first.
      </p>
      <details className="bp-ports">
        <summary>
          Materials to place it <ChevronDown />
        </summary>
        {Object.entries(materialsOf(board))
          .sort((a, b) => b[1] - a[1])
          .map(([id, n]) => (
            <div className="metric" key={id}>
              <span>{nameOf(id)}</span>
              <b>{Math.ceil(n).toLocaleString('en-US')}</b>
            </div>
          ))}
      </details>
    </Modal>
  )
}
