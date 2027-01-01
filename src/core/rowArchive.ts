import { strToU8, zipSync } from 'fflate'
import { fmt, nameOf, unit, type Amounts } from './catalog.ts'
import { towerFacts, type BlueprintRow, type RowResult, type TowerFile } from './nativeRows.ts'

export function decodeBytes(s: string) {
  const binary = atob(s)
  const a = new Uint8Array(binary.length)
  for (let i = 0; i < a.length; i++) a[i] = binary.charCodeAt(i)
  return a
}
export function encodeBytes(bytes: Uint8Array) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 32768)
    binary += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(binary)
}
export const readings = (rates: Amounts) =>
  Object.entries(rates)
    .map(([id, n]) => fmt(n, 3) + ' ' + nameOf(id) + ' ' + unit(id))
    .join(', ')

function instructions(r: BlueprintRow) {
  return [
    r.name + (r.repeat > 1 ? ' · place ' + r.repeat + ' copies' : ''),
    nameOf(r.recipe) + ' at ' + fmt(r.clock, 4) + '% · ' + r.size + ' m Designer',
    r.roof ? 'Keep the space above this row open.' : '',
    'Into each row · ' + readings(r.inputs),
    'Out of each row · ' + readings(r.outputs),
  ].filter(Boolean)
}

export function blueprintZip(result: RowResult) {
  const files: Record<string, Uint8Array> = {}
  if (!result.rows.length) throw new Error('No supported rows to export.')
  const notes = [
    'Beltline · experimental manifold rows',
    'These rows have been read back and checked for connections. In-game placement is unverified.',
    'Extract the matching .sbp and .sbpcfg files into a separate test session’s blueprint folder.',
    'Keep both files together. Use unique names and avoid replacing any existing files.',
    'Open each in a large enough Blueprint Designer, verify unlocks, costs and belt directions, then save a fresh copy.',
    'Connect power to one pole. Supply materials at the back. Products leave along the placement arrow.',
    'Build extractors, foundations, connections between rows, and access yourself.',
    'The rows have their own manifolds. Check their fit before using them in any other floor plan.',
    'Building rows were generated with satisfactory-blueprints by its contributors (MIT) and read with satisfactory-file-parser.',
  ]
  for (const r of result.rows) {
    files[r.name + '.sbp'] = decodeBytes(r.main)
    files[r.name + '.sbpcfg'] = decodeBytes(r.config)
    notes.push('', ...instructions(r))
  }
  if (result.skipped.length)
    notes.push(
      '',
      'Build these steps manually',
      ...result.skipped.map(
        ({ batch: b, reason }) => b.count + ' × ' + nameOf(b.recipe) + ' · ' + reason,
      ),
    )
  files['Build order.txt'] = strToU8(notes.join('\r\n') + '\r\n')
  return zipSync(files, { level: 3 })
}

export function towerZip(t: TowerFile) {
  const { starter, name, smelting, exits, roof } = towerFacts(t.distribution)
  const guide = [
    t.name + ' · ' + name,
    'One complete 5 × 5 tower for a Mk.2 or larger Designer. This is a separate layout from the hand-built floors.',
    'Choose one tower. Each copy needs 60 iron ore/min, an external miner, access and a power source.',
    smelting,
    '',
    'Experimental files · In-game placement is unverified.',
    'Use a separate test session. Put both files together in its blueprint folder. Do not overwrite existing files.',
    'Open the blueprint in a Mk.2 or larger Designer. Check the unlocks, material cost, clearances and belt directions. Save a fresh copy.',
    '',
    starter
      ? '1. Leave room at the arrow edge and the opposite edge for the four conveyor ends.'
      : '1. Place the tower with the arrow edge accessible. The two belt ends are both on this edge.',
    '2. Connect the center input to 60 iron ore/min. It feeds a lift straight to the roof.',
    '3. ' + exits,
    '4. Power the ground pole marked by a gold ring on F1.svg. Leave room for the miner on the circuit.',
    '5. Keep the smelter stacks open. Add stairs and safety rails as needed. Verify access around the open shafts.',
    '',
    starter
      ? 'F1 · One plate constructor at 66.667%. Two screw constructors at 100% each. Collect rods separately.'
      : 'F1 · Assembler at 100%. Two screw constructors at 75% each, taking 15 rods/min together.',
    starter
      ? 'F2 · Four rod constructors at 66.667% each. The left pair supplies storage. The right pair feeds screws.'
      : 'F2 · Two plate constructors at 75% each. One rod constructor at 100%.',
    'F3 · ' + roof + ' Nothing above them.',
    'See F1.svg through F3.svg. Gray tiles are open. Gold dots are poles, the ring marks the grid connection.',
    ...(starter
      ? [
          'L1 takes ore to the roof. L2 feeds the plate constructor. L3 and L4 bring ingots to the two rod lines.',
          'L5 takes finished rods to the output. L6 takes the other rods to screws. Use the exact positions in Coordinates.csv.',
          'All 6 lifts, internal Mk.1 belts and the Mk.2 screw output are included. Keep the separate row blueprints elsewhere.',
        ]
      : [
          'L1 carries ore to the roof. L2 and L3 lower the ingots for plates and rods, respectively.',
          'L4 lowers plates and L5 lowers rods. The machine numbers, clocks and port positions are in Coordinates.csv.',
          'The 5 lifts and internal Mk.1 belts are included. Do not place the separate machine rows on top of this tower.',
        ]),
    '',
    'Estimated materials',
    ...Object.entries(t.cost).map(([id, qty]) => qty + ' × ' + nameOf(id)),
    '',
    'Generated using satisfactory-blueprints (MIT). Read back using satisfactory-file-parser.',
  ]
  return zipSync(
    {
      [t.name + '.sbp']: decodeBytes(t.main),
      [t.name + '.sbpcfg']: decodeBytes(t.config),
      ...Object.fromEntries(t.drawings.map((svg, i) => ['F' + (i + 1) + '.svg', strToU8(svg)])),
      'Coordinates.csv': strToU8(t.csv),
      'Connect the tower.txt': strToU8(guide.join('\r\n') + '\r\n'),
    },
    { level: 3 },
  )
}
