import { strToU8, zipSync } from 'fflate'
import { nameOf, type Amounts } from '../core/catalog.ts'
import { decodeBytes } from '../core/rowArchive.ts'
import { isDesktop } from '../core/desktop'
import { designInApp, sendInApp } from '../desktop/make'
import { call } from '../desktop/rust'
import type { Board } from './workshop.ts'

export type DesignFile = {
  name: string
  main: string
  config: string
  format: number
  links: number
  belts: number
  pipes: number
  cost: Amounts
  description: string
  poles: number
}
async function ask<T>(url: string, action: string, value?: unknown): Promise<T> {
  const response = await fetch(url, {
    method: value === undefined ? 'GET' : 'POST',
    headers: {
      'x-beltline-local': action,
      ...(value === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: value === undefined ? undefined : JSON.stringify(value),
  }).catch(() => undefined)
  const body = (await response?.json().catch(() => undefined)) as (T & { error?: string }) | undefined
  if (response?.ok && body) return body
  throw new Error(body?.error ?? 'Blueprint files need Beltline running on your own computer.')
}
const strip = ({ name, tier, floors, belt, parts, belts }: Board) => ({
  name,
  tier,
  floors,
  belt,
  parts,
  belts: belts.map(({ id, from, to, tier }) => ({ id, from, to, tier })),
})
export const makeFile = (b: Board) =>
  isDesktop
    ? designInApp(strip(b))
    : ask<DesignFile>('/__beltline/design', 'build-design', { design: strip(b) })
export const listSessions = async () =>
  isDesktop
    ? { sessions: await call<string[]>('list_sessions') }
    : ask<{ sessions: string[] }>('/__beltline/design', 'list-sessions')
export const sendToGame = async (b: Board, session: string) =>
  isDesktop
    ? { filename: await sendInApp(strip(b), session) }
    : ask<{ filename: string }>('/__beltline/design', 'send-design', { design: strip(b), session })

// Every blueprint of a factory, with the order to build it in.
export const factoryZip = (files: DesignFile[], steps: string) =>
  zipSync(
    {
      ...Object.fromEntries(
        files.flatMap((f, i) => {
          // Two designs may share a name.
          const twin = files.slice(0, i).filter((o) => o.name.toLowerCase() === f.name.toLowerCase())
          const name = f.name + (twin.length ? ' ' + (twin.length + 1) : '')
          return [
            [name + '.sbp', decodeBytes(f.main)],
            [name + '.sbpcfg', decodeBytes(f.config)],
          ]
        }),
      ),
      'Build steps.txt': strToU8(
        [
          steps,
          'Experimental files. Placement in game is unverified. Try them in a test session first.',
          'Put the .sbp and .sbpcfg files in your session\u2019s blueprint folder, then load your save:',
          '%LOCALAPPDATA%\\FactoryGame\\Saved\\SaveGames\\blueprints\\<session name>',
          '',
        ].join('\r\n'),
      ),
    },
    { level: 3 },
  )
export function designZip(file: DesignFile) {
  const notes = [
    file.name,
    file.description,
    '',
    'Experimental file. It was read back and its connections checked. Placement in game is unverified.',
    'Put both files in your session’s blueprint folder, then load your save:',
    '%LOCALAPPDATA%\\FactoryGame\\Saved\\SaveGames\\blueprints\\<session name>',
    'Try it in a test session first. Do not replace existing files.',
    '',
    'Materials',
    ...Object.entries(file.cost).map(([id, n]) => `${n} × ${nameOf(id)}`),
    '',
    'Generated using satisfactory-blueprints (MIT). Read back using satisfactory-file-parser.',
  ]
  return zipSync(
    {
      [file.name + '.sbp']: decodeBytes(file.main),
      [file.name + '.sbpcfg']: decodeBytes(file.config),
      'Read me.txt': strToU8(notes.join('\r\n') + '\r\n'),
    },
    { level: 3 },
  )
}
