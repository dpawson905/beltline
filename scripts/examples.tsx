import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { strToU8, strFromU8, unzipSync, zipSync } from 'fflate'
import { FloorDiagram } from '../src/components/FloorDiagram'
import { examples, handPlans, examplePlan, type Example } from '../src/core/examples'
import { buildRows, buildTower } from './native'
import { fmt, nameOf } from '../src/core/catalog'
import { guide } from '../src/core/guide'
import { guideDrawing } from '../src/core/guideRoute'
import { towerRoute } from '../src/core/tower'
import { guideBatches, requestRows, towerFacts, type TowerFile } from '../src/core/nativeRows'
import { readings, blueprintZip, towerZip, decodeBytes } from '../src/core/rowArchive'
import { serializeProject, importProject } from '../src/core/project'
import { floorSheet, sheetCSV, sheetClocks, sheetPosition, type Sheet } from '../src/core/sheet'
import { parseFile } from '../src/world/parse'
import { portLabels } from '../src/core/instructions'

const instructions: Record<Example, [number, string, string][]> = {
  split4: [
    [
      1,
      'Lay the base',
      'Start with all 16 foundations. The miner stays outside. Feed L1 from the west with 60 iron ore/min. Leave the three output belts clear.',
    ],
    [
      4,
      'Raise the open decks',
      'Go up 12 m at a time. Leave A1, A2, A3 and D4 open on F2. Leave A2, D1 and D4 open on F3. Leave A2, D1, D2 and D4 open on F4.',
    ],
    [
      4,
      'Split on the roof',
      'Connect L1 to S1. Use all three outputs. Set 01, 02 and 03 to 66.667% for 20 ingots/min each. Keep exhausts clear.',
    ],
    [
      3,
      'Make rods for storage',
      'Bring L3 to S2. Run 05 and 06 at 66.667%. M1 sends all 20 rods/min to storage via L5.',
    ],
    [
      2,
      'Make rods for screws',
      'Split L4 at S3. Run 07 and 09 at 66.667%. Lower each 10/min rod belt separately using L6 and L7.',
    ],
    [
      1,
      'Connect screws and plates',
      'L6 and L7 feed 08 and 10 at 100%. Join the screws at M2 and leave east on a Mk.2 belt. L2 feeds the plate machine 04 at 66.667%.',
    ],
    [
      1,
      'Check the three outputs',
      'Connect power and storage. Check for 13⅓ plates and 20 rods/min to the west and 80 screws/min to the east. Keep all three lines moving.',
    ],
  ],
  upgrade4: [
    [
      1,
      'Set aside spare parts',
      'Making 5 reinforced plates/min consumes the full node. Save any loose plates, rods and screws before rebuilding. Keep the miner outside.',
    ],
    [
      1,
      'Use three decks',
      'Keep F1 complete. Lift 60 ore/min at L1. At +12 m leave A1, A2 and D3 open. At +24 m leave A2, A3 and D1 open. Clear the roof above the smelters.',
    ],
    [
      3,
      'Allocate ore to the three smelters',
      'Split 60 at S1. Halve one 30 at S2. Send 15 to 01 and combine 15 with the other 30 at M1. S3 divides the resulting 45 evenly.',
    ],
    [
      3,
      'Set the smelter clocks',
      'Run 01 at 50% and lower its 15 ingots/min on L2. Run 02 and 03 at 75%. M2 sends 45 ingots/min down L3.',
    ],
    [
      2,
      'Build the rod and plate lines',
      'L2 feeds 04 at 100%. Lower the 15 rods/min on L4. S4 feeds 05 and 06 at 75% each. M3 sends 30 plates/min down L5.',
    ],
    [
      1,
      'Raise the screws over plates',
      'Split L4 at S5. Set 08 and 09 to 75%. Merge at M4, rise 4 m on L6 and cross above the L5 belt. Drop at L7.',
    ],
    [
      1,
      'Run the assembler',
      'Connect L5 and L7 to separate inputs on 07. Supply power and storage, then check for 5 reinforced plates/min to the west.',
    ],
  ],
  plates4: [
    [
      1,
      'Lay the foundations',
      'Start with a full 4 × 4. At +12 m leave A1, A2 and D3 open. At +24 m leave A2, A3 and D1 open. Keep all chimneys under open sky.',
    ],
    [
      1,
      'Bring in the ore',
      'Keep the miner at its node. Bring 60 ore/min in from the west and lift it to F3 on L1. Leave space for the output on the same edge.',
    ],
    [
      3,
      'Use two smelters',
      'Split L1 at S1. Run 01 and 02 at 100% for 30 ingots/min each. Split the output of 01 in half at S2.',
    ],
    [
      3,
      'Balance the ingots',
      'Send 15 ingots/min from S2 to L2. Merge the other 15 with all 30 from 02 at M1. Use L3 for that 45/min plate supply.',
    ],
    [
      2,
      'Make plates and rods',
      'L2 feeds 03 at 100%. Lower 15 rods/min on L4. S3 feeds 04 and 05 at 75% each. M2 sends 30 plates/min down L5.',
    ],
    [
      1,
      'Lift the screw belt over plates',
      'Split L4 at S4. Run 07 and 08 at 75% each. Merge 60 screws/min at M3. Rise 4 m with L6, cross over plates and drop at L7.',
    ],
    [
      1,
      'Check the final line',
      'Keep L5 low. Feed L5 and L7 into separate inputs on 06. Connect power and storage and check for 5 reinforced plates/min to the west.',
    ],
  ],
  split: [
    [
      1,
      'Lay the open decks',
      'Start with 6 × 7 foundations. Build the same shape 12 m higher. Leave the left and right edges clear for the lifts.',
    ],
    [
      1,
      'Divide 60 ore into three',
      'A normal node with a Miner Mk.1 at 100% feeds S1. Connect each of its three outputs to a separate lift.',
    ],
    [
      2,
      'Smelt on the open roof',
      'Set machines 02, 04 and 07 to 20 ingots/min each. Send them back down L2, L4 and L6. Keep the sky clear.',
    ],
    [
      1,
      'Build the plate line',
      'L2 feeds 03. Set it to 13⅓ iron plates/min. Add a container for the finished parts.',
    ],
    [
      1,
      'Build the rod line',
      'Split L4 between 05 and 06. Each makes 10 rods/min. Merge both outputs into storage.',
    ],
    [
      1,
      'Give screws their own rods',
      'L6 feeds 08 and 10. Each supplies 10 rods/min to its own screw constructor. Merge the two screw belts onto Mk.2 or faster for 80/min.',
    ],
    [
      1,
      'Test one branch at a time',
      'Check power, then run each line. Clear full output containers before judging supply. When ready, open the three-smelter upgrade.',
    ],
  ],
  upgrade: [
    [
      1,
      'Keep the miner and three smelters',
      'This change uses the standalone rod output. Store spare parts first. Keeping all 20 rods/min as well would take another 20 ore/min.',
    ],
    [
      1,
      'Build a three-deck stack',
      'Lay 6 × 5 on the ground, another 6 × 5 at +12 m and an open 6 × 4 roof at +24 m. Align their northwest corners. Reposition the three smelters on the roof.',
    ],
    [
      1,
      'Send 45 ore to plates and 15 to screws',
      'Split 60 in half at S4. Split one half again at S5. M4 combines 30 and 15 for L1. Lift the last 15 on L8.',
    ],
    [
      3,
      'Set the three clocks',
      '02 and 03 run at 75%. Merge their ingots onto L2. Set 10 to 50% and use L3 for the 15 ingots/min going into rods.',
    ],
    [
      2,
      'Make the parts indoors',
      '04 and 05 make 30 plates/min together. 06 makes 15 rods/min and supplies 07 and 08 for 60 screws/min. Lower plates on L4 and screws on L5.',
    ],
    [
      1,
      'Cross the two belts',
      'Keep the plate lane low. Use L6 to raise screws 4 m, cross over the plates, and lower them with L7. Connect the two separate assembler inputs.',
    ],
    [
      1,
      'Check delivery',
      'Run assembler 09 at 100%. It uses 30 plates and 60 screws every minute to make 5 reinforced plates. Check power and all three lines before leaving.',
    ],
  ],
  compact: [
    [
      1,
      'Lay three open decks',
      'Build 6 × 5 on the ground, 6 × 5 at +12 m and 6 × 4 at +24 m. Align their northwest corners. Leave room for lifts on both sides.',
    ],
    [
      1,
      'Lift the whole feed',
      '01 is a Miner Mk.1 at 100% on a normal node. Take all 60 ore/min to the roof with L1.',
    ],
    [
      3,
      'Smelt in open air',
      'S1 feeds 02 and 03. Set both smelters to 100%. M1 brings their ingots back together.',
    ],
    [
      3,
      'Balance the ingots',
      'Split the 60 into 30 and 30. Split one 30 into 15 and 15. Merge 30 and 15 onto L2. Send the last 15 down L3.',
    ],
    [
      2,
      'Run the constructors',
      '04 and 05 make 30 plates/min together. 06 feeds 15 rods/min to 07 and 08, giving 60 screws/min. Use L4 for plates and L5 for screws.',
    ],
    [
      1,
      'Lift the screw belt over plates',
      'Raise screws 4 m with L6. Cross the plate belt and come down on L7. Feed each belt to its own input on 09.',
    ],
    [
      1,
      'Confirm 5 reinforced plates/min',
      'Connect power and output storage. Set the assembler to 100%. If you prefer a manifold, change distribution in the 3D floor preview.',
    ],
  ],
}

function Drawing({ s }: { s: Sheet }) {
  return (
    <section data-floor={s.floor}>
      <div className="heading">
        <h2>{s.title}</h2>
        <span>
          {s.deck.width / 8} × {s.deck.depth / 8} tiles · +{fmt(s.deck.y)} m
        </span>
      </div>
      <div className="columns">
        <div className="diagram">
          <FloorDiagram sheet={s} select={() => {}} />
          <div className="follow" aria-live="polite">
            <p data-advice>Choose a part on the drawing to follow its belts.</p>
            {s.parts.map((p) => (
              <div key={p.id} data-route={p.id} hidden>
                <div className="follow-title">
                  <strong>
                    {p.key} · {p.label}
                  </strong>
                  <button data-clear>Clear</button>
                </div>
                {p.through && <p>Passes through this floor. No connection here.</p>}
                {portLabels(s, p).map((l, i) => {
                  const label = (
                    <>
                      <i className={l.incoming ? 'in' : 'out'} />
                      {l.label}
                    </>
                  )
                  return l.target ? (
                    <button key={i} data-follow={l.target}>
                      {label}
                    </button>
                  ) : (
                    <span key={i}>{label}</span>
                  )
                })}
                {!p.bridge &&
                  [p.fromFloor, p.toFloor].map((f) =>
                    f && f !== s.floor ? (
                      <button data-follow={p.id} data-deck={f} key={f}>
                        Follow {p.key} to F{f}
                      </button>
                    ) : null,
                  )}
              </div>
            ))}
          </div>
          <div className={s.deck.poles ? 'legend tower' : 'legend'}>
            <span>Machine</span>
            <span>Lift</span>
            {s.deck.poles ? (
              <span>Power pole</span>
            ) : s.lines.some((l) => l.bridge) ? (
              <span>Raised belt</span>
            ) : (
              <span className="plain">Shaft gaps stay open</span>
            )}
            <span>S · Splitter</span>
            <span>M · Merger</span>
          </div>
          <p>
            Each square is one 8 m foundation. Measure from the center of A1 on F1. Arrows show flow. Use
            the same L number to find the other end of a lift.
          </p>
          {s.deck.holes ? (
            <p>
              Gray squares stay open.{' '}
              {s.deck.poles
                ? 'The gold ring marks the power connection. '
                : 'Allow for supports and power. '}
              A dashed lift passes through this floor.
            </p>
          ) : (
            <p>
              Leave chimneys and vents open. Constructors can go inside. Allow for lift clearance,
              supports and the miner outside the footprint.
            </p>
          )}
        </div>
        <ol>
          {s.parts.map((p) => (
            <li key={p.id} data-key={p.id}>
              <b>{p.key}</b>
              <div>
                {p.label}
                <small>{p.instruction}</small>
                <small>{sheetPosition(s, p)}</small>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

function Stage({ id }: { id: Example }) {
  const e = handPlans.find((v) => v.id === id)!
  const small = id.endsWith('4')
  const p = examplePlan(id)
  const g = guide(p),
    r = guideDrawing(p, g).route
  const clocks = sheetClocks(r, g)
  return (
    <article data-stage={id}>
      <header>
        <div>
          <h1>{e.name}</h1>
          <p>{e.detail}</p>
        </div>
        <a href={'http://127.0.0.1:5173/#kit=' + id} target="_blank" rel="noreferrer">
          Open in Beltline ↗
        </a>
      </header>
      <div className="stats">
        <span>
          {g.active.count} machines{small ? ' incl. miner' : ''}
        </span>
        <span>{r.tiles} foundations</span>
        <span>{r.lifts.length} lifts</span>
        <span>{fmt(g.active.power, 1)} MW</span>
        <span>60 ore/min</span>
      </div>
      <div className="coach">
        {instructions[id].map(([floor, title, text], i) => (
          <div data-index={i} data-deck={floor} key={title}>
            <small>
              Step {i + 1} of {instructions[id].length} · F{floor}
            </small>
            <h2>{title}</h2>
            <p>{text}</p>
          </div>
        ))}
        <div className="buttons">
          <button data-action="prev">Back</button>
          <button data-action="next">Next step →</button>
        </div>
      </div>
      <div className="floor-tabs">
        {r.decks.map((d) => (
          <button key={d.floor} data-change={d.floor}>
            {d.floor === r.decks.length ? 'Roof · ' : ''}F{d.floor}
          </button>
        ))}
      </div>
      {r.decks.map((d) => (
        <Drawing key={d.floor} s={floorSheet(r, d.floor, clocks)} />
      ))}
      <footer>
        <strong>Finished output</strong>
        <p>{readings(g.active.outputs)}</p>
        <strong>Hand placement</strong>
        <p>
          Use the drawings and Coordinates.csv. Check heights, clearance, splitters and final belt turns
          in game. Install power and supports separately. No walls are required.
        </p>
        {!small && (
          <>
            <strong>Optional blueprint rows</strong>
            <p>
              The included .sbp and .sbpcfg pairs are reusable manifold rows with different spacing. Use
              a separate test session. Check the row sizes and connections in Build order.txt before
              joining them. In-game placement is unverified.
            </p>
          </>
        )}
        <strong>One-piece option</strong>
        <p>
          In the ZIP, open Compact towers and choose{' '}
          {id.startsWith('split')
            ? 'BL Iron Starter'
            : id.startsWith('upgrade')
              ? 'BL Iron Tower Dedicated'
              : 'BL Iron Tower Balanced or Manifold'}
          . This Mk.2 blueprint uses a separate 5 × 5 layout. Follow its own floor drawings and Connect
          the tower.txt.
        </p>
        <p>
          To change recipes or layouts, start the local app and use the link above or import the matching
          plan JSON. No game files change when you use this guide.
        </p>
      </footer>
    </article>
  )
}

function TowerStage({ tower: t }: { tower: TowerFile }) {
  const mode = t.distribution
  const { starter, dedicated, name, smelting, exits, roof, machines } = towerFacts(mode)
  const item = starter
    ? 'Three-way starter'
    : dedicated
      ? 'Three-smelter upgrade'
      : mode === 'balanced'
        ? 'Balanced iron tower'
        : 'Manifold iron tower'
  const { route: r, clocks } = towerRoute(parseFile(t.name + '.sbp', decodeBytes(t.main).buffer), mode)
  const tasks: [number, string, string][] = [
    [
      1,
      'Use a separate test world',
      'In the kit’s Compact towers folder, open ' +
        t.name +
        '. Keep its .sbp and .sbpcfg pair together. Check the file in a Mk.2 or larger Designer before placing it. In-game placement is unverified.',
    ],
    [
      1,
      'Set aside one 5 × 5 site',
      'This is one complete building. Keep the arrow edge accessible' +
        (starter ? ' and the opposite edge clear' : '') +
        '. Add access and railings. Leave an open sky above the three floors.',
    ],
    [
      1,
      'Connect the grid',
      'Find the gold ring by the pole on F1. Connect the external supply there. The miner stays at the node.',
    ],
    [1, 'Route the finished products', exits],
    [
      2,
      'Check the middle floor',
      starter
        ? 'All four constructors run at 66.667%. L5 takes 20 rods/min to storage. L6 sends the other 20 to screws.'
        : 'L2 supplies 45 ingots/min for plates at 75% per machine. L3 takes 15 to the rod constructor at 100%. L4 and L5 carry plates and rods to F1.',
    ],
    [3, 'Check the open roof', roof + ' ' + smelting],
    [
      1,
      'Feed the line',
      'Connect the belt at the center of the arrow edge to 60 iron ore/min. Check every lift and run until the output settles at ' +
        name +
        '.',
    ],
  ]
  return (
    <article data-stage={mode}>
      <header>
        <div>
          <h1>{item}</h1>
          <p>One Mk.2 blueprint · {name}</p>
        </div>
        <a href={'http://127.0.0.1:5173/#tower=' + mode} target="_blank" rel="noreferrer">
          Open in 3D ↗
        </a>
      </header>
      <div className="stats">
        <span>{machines} machines inside</span>
        <span>{r.tiles} foundations</span>
        <span>{r.lifts.length} lifts</span>
        <span>3 open floors</span>
        <span>60 ore/min</span>
      </div>
      <div className="coach">
        {tasks.map(([floor, title, text], i) => (
          <div data-index={i} data-deck={floor} key={title}>
            <small>
              Step {i + 1} of {tasks.length} · F{floor}
            </small>
            <h2>{title}</h2>
            <p>{text}</p>
          </div>
        ))}
        <div className="buttons">
          <button data-action="prev">Back</button>
          <button data-action="next">Next step →</button>
        </div>
      </div>
      <div className="floor-tabs">
        {r.decks.map((d) => (
          <button key={d.floor} data-change={d.floor}>
            {d.floor === 3 ? 'Roof · ' : ''}F{d.floor}
          </button>
        ))}
      </div>
      {r.decks.map((d) => (
        <Drawing key={d.floor} s={floorSheet(r, d.floor, clocks)} />
      ))}
      <footer>
        <strong>Materials for one tower</strong>
        <p>
          {Object.entries(t.cost)
            .map(([id, n]) => fmt(n) + ' × ' + nameOf(id))
            .join(' · ')}
        </p>
        <p>
          Use only the pair from this tower’s directory. These drawings show the saved blueprint. The
          separate rows and hand layouts have different positions.
        </p>
      </footer>
    </article>
  )
}
function Manual({ designs }: { designs: TowerFile[] }) {
  return (
    <main>
      <div className="top">
        <strong>
          <i /> Beltline
        </strong>
        <span>Iron works</span>
        <select aria-label="Appearance" title="Appearance" defaultValue="system">
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
        <button data-action="print">
          Print <span>this guide</span>
        </button>
      </div>
      <nav>
        {examples.map((e, i) => (
          <button key={e.id} data-id={e.id}>
            <b>{String.fromCharCode(65 + i)}</b>
            <span>
              {e.name}
              <small>{e.short}</small>
            </span>
          </button>
        ))}
      </nav>
      <div className="method">
        <div>
          <button data-way="hand">Build by hand</button>
          <button data-way="pad">4 × 4 by hand</button>
          <button data-way="tower">Use a blueprint</button>
        </div>
        <div data-variants>
          <button data-version="balanced">Load balance</button>
          <button data-version="manifold">Manifold</button>
        </div>
      </div>
      {handPlans.map((e) => (
        <Stage key={e.id} id={e.id} />
      ))}
      {designs.map((t) => (
        <TowerStage key={t.distribution} tower={t} />
      ))}
    </main>
  )
}

export async function makeKit() {
  const css = await readFile(new URL('./companion.css', import.meta.url), 'utf8')
  const js = await readFile(new URL('./companion.js', import.meta.url), 'utf8')
  const designs: TowerFile[] = []
  const files: Record<string, Uint8Array> = {}
  const totals: string[] = []
  const towers = new Map<string, Uint8Array>()
  for (const [i, e] of handPlans.entries()) {
    const prefix = (['BL A', 'BL B', 'BL C'] as const)[i]
    const base = String.fromCharCode(65 + i) + ' - ' + e.name + '/'
    const project = examplePlan(e.id)
    const g = guide(project),
      { route, mode } = guideDrawing(project, g)
    if (mode === 'transfers' || g.active.issues.length || g.shortage)
      throw new Error('Incomplete example ' + e.name)
    const rows = prefix
      ? await buildRows(requestRows(guideBatches(g), g.config.tier, project), prefix)
      : undefined
    if (rows?.skipped.length) throw new Error('Some rows did not export.')
    const clocks = sheetClocks(route, g)
    if (rows)
      for (const [name, bytes] of Object.entries(unzipSync(blueprintZip(rows))))
        files[base + 'Blueprint rows/' + name] = bytes
    files[base + 'Coordinates.csv'] = strToU8(sheetCSV(route, clocks))
    files[base + 'Plan.beltline.json'] = strToU8(serializeProject(project))
    const json = {
      version: 1,
      units:
        'Meters from layout origin. X east, Z south, Y up. Clockwise degrees from east. Rates per minute.',
      clocks,
      route,
    }
    files[base + 'Floor plan.json'] = strToU8(JSON.stringify(json, null, 2))
    for (const d of route.decks) {
      const sheet = floorSheet(route, d.floor, clocks)
      const drawing = renderToStaticMarkup(<FloorDiagram sheet={sheet} />).replace(
        'width="100%"',
        `width="1600" height="${Math.round((1600 * sheet.depth) / sheet.width)}"`,
      )
      files[base + 'F' + d.floor + '.svg'] = strToU8(drawing)
    }
    totals.push(
      e.name +
        ' · ' +
        (rows ? rows.rows.length + ' pairs' : 'hand placement') +
        ' · ' +
        route.tiles +
        ' foundations · ' +
        route.lifts.length +
        ' lifts',
    )
  }
  for (const mode of ['starter', 'dedicated', 'balanced', 'manifold'] as const) {
    const t = await buildTower(mode)
    designs.push(t)
    const zip = towerZip(t)
    towers.set(mode, zip)
    for (const [name, bytes] of Object.entries(unzipSync(zip)))
      files['Compact towers/' + t.name + '/' + name] = bytes
    totals.push(t.name + ' · 1 pair · ' + t.foundations + ' foundations · ' + t.lifts + ' lifts')
  }
  for (const link of [
    'satisfactory-blueprints/LICENSE',
    '@etothepii/satisfactory-file-parser/LICENCE.md',
  ]) {
    files['Credits/' + link.split('/').slice(-2)[0] + '.txt'] = await readFile(
      new URL('../node_modules/' + link, import.meta.url),
    )
  }
  const html =
    '<!doctype html><html lang="en"><head><title>Beltline · Iron works</title><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>' +
    css +
    '</style></head><body>' +
    renderToStaticMarkup(<Manual designs={designs} />) +
    '<script>' +
    js +
    '</script></body></html>'
  files['Start here.html'] = strToU8(html)
  const archive = zipSync(files, { level: 6 })
  const check = unzipSync(archive)
  const seen = new Set<string>()
  for (const [name, bytes] of Object.entries(check)) {
    if (name.endsWith('.sbp')) {
      const stem = name.split('/').pop()!
      if (seen.has(stem) || !check[name + 'cfg']?.length) throw new Error('Invalid pair ' + name)
      seen.add(stem)
      if (!parseFile(stem, Uint8Array.from(bytes).buffer).places.some((p) => p.recipe))
        throw new Error('Missing row recipe')
    }
    if (name.endsWith('.beltline.json')) guide(importProject(strFromU8(bytes)))
  }
  return { archive, html, totals, towers }
}
async function save() {
  const base = fileURLToPath(new URL('../exports/', import.meta.url))
  const { archive, html, totals, towers } = await makeKit()
  const prints = process.argv.includes('--print')
    ? await (await import('./print-guides')).printGuides(html)
    : undefined
  await mkdir(base, { recursive: true })
  const write = async (ext: string, bytes: Uint8Array | string, prefix = 'beltline-iron-kit') => {
    for (let n = 0; n < 500; n++) {
      const file = join(base, prefix + (n ? '-' + (n + 1) : '') + '.' + ext)
      try {
        await writeFile(file, bytes, { flag: 'wx' })
        console.log(file)
        return
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      }
    }
    throw new Error('Choose another destination.')
  }
  console.log(totals.join('\n'))
  if (prints) {
    const files = unzipSync(archive)
    for (const [name, bytes] of prints) {
      await write('pdf', bytes, name.slice(0, -4))
      files['Print guides/' + name] = Uint8Array.from(bytes)
    }
    await write('zip', zipSync(files, { level: 6 }))
  } else await write('zip', archive)
  await write('html', html)
  for (const [mode, zip] of towers) await write('zip', zip, 'beltline-iron-tower-' + mode)
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await save()
