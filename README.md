# Beltline

A local planner for your Satisfactory world. Your saves stay on your computer. Work from a node, a target, a save, or an experimental blueprint. The default vertical layout leaves chimneys and vents on the open roof and lets constructors stay inside.

## Install it

Get the newest version for Windows, Linux or Mac from the [download page](https://github.com/dpawson905/beltline/releases/latest). It lists which file is for which system. Beltline looks for new versions by itself and installs them when you choose **Restart to update**.

**Home → Set up** reads the real pictures from your installed game and downloads the detailed map. Both stay in `.cache/beltline` in your home folder. Delete that folder to remove them.

## Run it from source

Run `npm install` once, then `npm run dev`, open [Beltline](http://127.0.0.1:5173/). **Home** reads your newest save and shows how your world is doing. The help button starts a guided tour. It ends in a short lesson where you build your first line by hand.

## Start with one step

1. In this folder run `npm run dev`. Open [Beltline](http://127.0.0.1:5173/).
2. Choose [split 60 ore three ways](http://127.0.0.1:5173/#kit=split), [keep three smelters](http://127.0.0.1:5173/#kit=upgrade), or [share two smelters](http://127.0.0.1:5173/#kit=compact). Choose **Add as new plan**.
3. In **Factory guide** open **View 3D floors**. Choose one floor, or open **Floor drawings** and follow a lift to its other end.

**Short on space?** Preview your [4 × 4 iron split](http://127.0.0.1:5173/#kit=split4&view=stack), [reuse three smelters](http://127.0.0.1:5173/#kit=upgrade4&view=stack), or [use two for 5 reinforced plates/min](http://127.0.0.1:5173/#kit=plates4&view=stack). Choose **Spread floors** to see the belts between levels. The [6/min version](http://127.0.0.1:5173/#kit=plates4&rate=6&view=stack) adds two levels and highlights the missing 12 ore/min. **Plan details** → **Add as new plan** keeps the preview. Closing it leaves your project alone.

**Trace a belt.** Open the [roof splitter](http://127.0.0.1:5173/#kit=split4&part=S1), the [screw merger](http://127.0.0.1:5173/#kit=plates4&part=M3) or the [lift over the plate belt](http://127.0.0.1:5173/#kit=plates4&part=L6). Pick a numbered neighbor to follow the line. **Copy connection link** gives your agent the same part and floor. To keep a preview, choose **Plan details** → **Add as new plan**.

Open a connected blueprint directly with [20/20/20](http://127.0.0.1:5173/#tower=starter), [three smelters](http://127.0.0.1:5173/#tower=dedicated), [load balance](http://127.0.0.1:5173/#tower=balanced), or [manifold](http://127.0.0.1:5173/#tower=manifold). Choose **Drawings** to find the inputs, outputs and gold power ring. Previewing a tower leaves your active plan unchanged.

The help button opens all six hand plans. You can also [open the offline guide](exports/beltline-iron-kit.html) in a browser without starting a server. It remembers the last step if the browser allows local file storage. Ten printable guides are in `exports/`.

## Choose how to build

| I want to…                                  | Start here                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Work out a rate                             | **Planner** → choose a product and rate → settings beside **Production plan**. Set raw supply, recipes, belts, clock and average power. Use **Flow** to read amounts per minute.                                                                                                                                                                                    |
| Design a blueprint by hand                  | **Blueprint builder** → pick a lesson or a Designer size. Drag parts onto the floor, then drag from an orange output dot to a blue input dot. **To fix** shows what is starved or jammed. **Use this blueprint** adds it to a session or downloads the files.                                                                                                       |
| Build in your running game (experimental)   | Desktop app with the [Satisfactory MCP Server](https://ficsit.app/mod/SatisfactoryMCP) mod. **Use this blueprint** → **Build in game**, or open **World** and use the pen to draw a platform or road on the map. Curved roads need the Road Maker mod and our own [Beltline Link](mod/README.md), which can also remove floors again. Try it in a test world first. |
| Join blueprints into one factory            | **Blueprint builder** → **Join blueprints**. Add your blueprints, then drag from an orange output to a blue input or choose **Connect matching**. It shows what runs short, what you still have to bring in and what is locked. **Build this factory** sends the blueprints and lists the placement steps.                                                          |
| Turn a plan into a puzzle                   | **Planner** → **Build it yourself**. You get the plan's machines and place and connect them yourself.                                                                                                                                                                                                                                                               |
| Break a large factory into manageable parts | **Factory guide** → **Current plan** → **Micro**. Compare it with **Mega**. Open one block for a checklist and repeat count.                                                                                                                                                                                                                                        |
| Expand a starter line                       | **Split a node** → **Add next product**. Keep a reserve for storage or set it to zero to divert that supply. Inspect the shortfall before building.                                                                                                                                                                                                                 |
| Stack or move production                    | In guide settings choose **Up** or **Off-site**. Adjust floor count, spacing and **Open roof**, or enter distance and a round trip including stops.                                                                                                                                                                                                                 |
| Fit an awkward space                        | **Factory guide** → **Guide settings** → **Up** → **Limit footprint**. Enter width and depth in foundation tiles. Keep **Route local belts** on. Leave the shaded shaft tiles open. If only transfer landings fit, try the suggested extra floor or connect local ports manually.                                                                                   |
| Follow one step                             | **Start building** highlights each placement on its floor drawing. Select **Next part** for the next machine or junction. Lift numbers match across floors. Dashed lift symbols pass through a floor without connecting.                                                                                                                                            |
| Follow one belt                             | Pick **Top view**, then a floor. Click any splitter, merger or lift, or choose **Trace connections**. Cyan shows inputs and orange shows outputs. Select a numbered neighbor or another floor to follow a lift.                                                                                                                                                     |
| Separate the levels                         | Choose **Stacked** → **All** → **Spread floors**. This changes the preview only. Drawings, materials, walking and placement keep actual spacing.                                                                                                                                                                                                                    |
| See a crossing                              | With the standard 5/min reinforced plate plan, open **Floors & belts**. Switch manifold or load balance, enable the raised crossing and open the 3D view.                                                                                                                                                                                                           |
| Test a failure                              | **Design → Planner** → **Build list** → **Stress test**. Take a machine out of service and compare recovery options.                                                                                                                                                                                                                                                |
| See how your world is doing                 | **Home** opens your newest save and picks up new autosaves by itself. **Do next** shows the three most useful things. **See all** lists problems, spare parts, messy belts and unneeded power lines. Open one and choose **Show on map**. **Hide this** puts it aside.                                                                                              |
| Get more of a part                          | **Home → Need more of something?** Looks for lines near you with parts to spare, or spare ingredients you could turn into it. **Plan a new line** starts a plan when there are none.                                                                                                                                                                                |
| Watch the game on a map                     | **Live → Live map**. Machines change color as they run, slow down or stop. **Alerts** say what started a problem once it lasts about half a minute. **Notify me outside Beltline** also shows them while you play.                                                                                                                                                  |
| Check a save                                | **World** → **Local saves**, or open a `.sav`. Select a building, trace a line or select two corners of a factory. Use **Map options** → **Layers** → **Roof check** to look for covered outlets.                                                                                                                                                                   |
| Find what stopped a line                    | **World → Findings → What started it**. Waiting machines are followed back to the first cause, such as an empty container or a machine on standby. **Show the chain** walks it on the map.                                                                                                                                                                          |
| See what would stop without something       | Open a building in **World** → **What if I remove this?**, or use the plug button on the map. Click more buildings, belts or pipes to take them away too. The save itself never changes.                                                                                                                                                                            |
| See when containers fill or run out         | **World → Inventory → Filling up or running out**, or open a container.                                                                                                                                                                                                                                                                                             |
| Fix one issue                               | **World → Findings → Review one at a time**. Each check centers the map on the relevant floor. **Set aside** hides that condition locally. Restore it from the findings list.                                                                                                                                                                                       |
| Check a building site                       | In **World** choose **Game map** or **Topographic**. The whole map shows by default. Turn on **Explored only** to hide what you have not found yet. In **Site plans** place your plan or an `.sbp`, choose a grid tile, rotate and try **Find nearby fit**. Select a floor to walk it. **Keep site** remembers the proposal locally.                                |
| Ship plates and screws                      | In the [starter tower](http://127.0.0.1:5173/#tower=starter) choose **Place on map**. Pick a tile and **Keep site**. Choose **Link production sites** → **Use available supply** → **Place receiver**. Pick a tile for the assembler. Compare the two shipments, then **Keep site**.                                                                                |
| Check whether you can build a plan          | **Design → Planner** → **Build list** → **Can I build this?** Compares the plan’s parts with what you carry, your storage and the Dimensional Depot, from a save or a connected **Live monitor**. **Add missing in My inventory** starts an edit with the missing parts.                                                                                            |
| Work toward a milestone                     | **Goals** → choose a milestone. It lists what is still owed at the HUB, what you have and what is missing, from a save or a connected **Live monitor**. Set a finish time, then **Plan it** opens a production plan for a part.                                                                                                                                     |
| Give yourself unlocked items                | **My inventory** → choose a save → set amounts → **Save as new file**. Then load that file in the game. Only items unlocked or discovered in that save are listed. **Milestones** unlocks HUB milestones your Space Elevator phase already allows. The original save is never changed.                                                                              |
| Pack for construction                       | Place a site, then choose **Pack for this site**. Enter available inventory slots. Follow one pickup at a time or export a CSV for that trip. Check whether the list covers a saved blueprint or machine parts only.                                                                                                                                                |
| Ask an AI                                   | Start `npm run agent` in another terminal. Open the current plan name → **Copy plan link for AI**. See [the MCP guide](docs/agent.md) for one-step coaching and save diagnostics.                                                                                                                                                                                   |

**Appearance** follows your system by default. Click the monitor, sun or moon in the top bar to select **Light**, **Dark**, or **System**. Drawings, the grid, the 3D view and maps respond immediately. The offline guide has its own selector.

Drag to orbit, right-drag to pan, and scroll or pinch to zoom. Street view uses mouse drag to look, WASD to move, E/Q for height and R to land. The camera menu can save a PNG.

## Iron kit

[The full kit](exports/beltline-iron-kit.zip) includes the offline guide, six editable hand plans, ten PDFs, 30 SVG drawings, 18 reusable production row pairs and four connected tower options. Run `npm run examples` for new copies without PDFs or `npm run examples:print` with Playwright Chromium for the printable set. Both commands leave existing exports in place.

| Option                                                                                                                   | Arrangement                                                           | Delivery                                                                          |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Three-way split                                                                                                          | 3 smelters on F2, parts on F1                                         | Each branch uses 20 ore/min. Plates, rods and screws have different output rates. |
| Keep three smelters                                                                                                      | 3 roof smelters at 75%, 75% and 50%                                   | 5 reinforced plates/min using all 60 ore/min                                      |
| Shared smelting                                                                                                          | 2 smelters on F3, constructors on F2, assembly on F1                  | 5 reinforced plates/min with the measured crossing                                |
| [4 × 4 starter](exports/08-iron-split-4x4.pdf)                                                                           | Four floors, 53 foundations and seven lifts. Split ore on the roof.   | 13⅓ plates and 20 rods/min to the west, 80 screws/min to the east.                |
| [4 × 4 upgrade](exports/09-keep-three-4x4.pdf)                                                                           | Keep three smelters and rebuild on three floors using 42 foundations. | 5 reinforced plates/min. No rods left for storage.                                |
| [4 × 4 shared smelting](exports/10-reinforced-4x4.pdf)                                                                   | Two smelters on F3 and a raised screw crossing on F1.                 | 5 reinforced plates/min. Use the local app to change the rate.                    |
| [Starter tower](exports/beltline-iron-tower-starter.zip)                                                                 | 5 × 5 Mk.2, 65 foundations, 3 open decks, 6 lifts                     | 13⅓ plates, 20 rods and 80 screws/min. Use Mk.2 for screws.                       |
| [Three-smelter tower](exports/beltline-iron-tower-dedicated.zip)                                                         | 5 × 5 Mk.2, 65 foundations, 3 open decks, 5 lifts                     | 5 reinforced plates/min. Allow the 50% smelter input to fill.                     |
| [Balanced tower](exports/beltline-iron-tower-balanced.zip) or [manifold tower](exports/beltline-iron-tower-manifold.zip) | 5 × 5 Mk.2, 65 foundations across 3 open decks, 5 lifts               | 5 reinforced plates/min. Place one tower for one 60/min feed.                     |

**Each tower has its own drawings.** Choose one tower for one normal node. To upgrade an existing site, plan a rebuild or use the hand guide. The towers are separate blueprints and overlap if placed on top of each other. All accept ore at the center of the arrow edge. In the starter drawing, plates and rods leave 5 m and 10 m left of the input. Screws leave the far edge 10 m right of center. In the reinforced plate towers, collect plates 7 m left of the input. The miner, power supply, access and guardrails are yours to place.

**Game blueprints are experimental.** Beltline writes downloads only. Read `Connect the tower.txt` or `Build order.txt`. Keep the `.sbp` and `.sbpcfg` together. Use a separate test session’s blueprint folder and unique filenames. Verify the files in a suitably sized Designer, check recipes, materials, directions and clearances, and save a fresh copy before building in a valued world. Successful parsing and connectivity checks do not prove in-game placement.

## Local setup

This working copy already has the JavaScript dependencies. A clean checkout needs Node 22.13+ with npm. Node 24 was used here.

```sh
npm ci
npm run dev
```

Keep the server on loopback and use the same origin each time. Browsers store projects, checkmarks, areas and site pins per origin. `localhost` and `127.0.0.1` have different storage. Export important plans as JSON before clearing browser data. `npm run build` checks types and builds `dist/`. Use `npm run preview` to test that build. A static copy of `dist/` alone lacks the local save picker, installed art service and blueprint writer.

### Use the desktop app

`npm run desktop:build` builds the app for the system you are on. It needs [Rust](https://rustup.rs) and the [Tauri system packages](https://v2.tauri.app/start/prerequisites/). It shows the same screens and follows the system's light or dark setting. No server is needed. Rust reads your saves, blueprints, the realistic map and the local game pictures, and it runs the heavy calculations: what to improve, "What if I remove it?" and Optimize. The browser version does the same work in TypeScript, so a change to those rules belongs in both places. Editing a save and making blueprint files use the same TypeScript code in both.

**Publish a new version.** Describe it in `CHANGELOG.md`, raise `version` in `package.json`, commit, then push a tag with the same number, such as `v0.2.0`. GitHub runs the checks, builds all installers, installs and opens each of them, then publishes. Every update is signed with a key kept in the repository's secrets. Installed apps refuse anything else, so keep the backup of that key safe.

A normal push only checks the parts it changed. To try an installer without publishing, run `gh workflow run release.yml -f system=windows`, or `linux`, `mac` or `all`.

Map tiles are stored as AVIF, which the web view on many Linux systems cannot open. Rust opens them everywhere. Building with `--features fast` speeds that up and needs the [nasm](https://nasm.us) assembler.

### Use your installed game files

The local art cache is separate from the app. This workstation has a standalone Linux reader in the user cache. After a game update, close the game, then refresh the catalog and art and reload the app.

```sh
npm run catalog -- "/mnt/d/SteamLibrary/steamapps/common/Satisfactory/CommunityResources/Docs/en-US.json"
npm run assets -- "/mnt/d/SteamLibrary/steamapps/common/Satisfactory"
```

The path arguments are optional for the detected Steam folders. On a fresh machine install the .NET 10 SDK and run `npm run assets:reader` once, or run `npm run assets` with the SDK available. Rebuild the reader after changing its C# sources. The helper reads the installed base game and produces a per-user cache. It does not install a mod. **Help and game icons** can switch to the fallback drawings or load matching local PNGs.

| Environment setting                        | Purpose                                                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `SATISFACTORY_DIR` and `SATISFACTORY_DOCS` | Installation root for `assets` and complete community JSON path for `catalog`                                      |
| `BELTLINE_ART`                             | Art cache, normally `~/.cache/beltline/v1` on this machine                                                         |
| `BELTLINE_SAVES`                           | Override the Windows save root, or use `off` to disable local discovery. The picker also supports WSL.             |
| `BELTLINE_LIBRARY`                         | Optional absolute path to the read-only MCP library, default `.beltline/`. Use the same setting for app and agent. |
| `BELTLINE_APP_URL`                         | Origin for plan links returned by MCP. Default `http://127.0.0.1:5173/`                                            |
| `BELTLINE_FRM` and `BELTLINE_FRM_TOKEN`    | Optional monitoring address and token for MCP. Keep credentials out of plans.                                      |

The normal Windows save root is `%LOCALAPPDATA%\FactoryGame\Saved\SaveGames`. You can open a save or blueprint in the browser even if discovery is disabled. Existing saves are never changed. **My inventory** reads one and writes an edited copy beside it under a new name, after checking that Beltline can reproduce the source byte for byte and that only the chosen stacks and milestones differ. It refuses any save that fails. Equipment and mod items are left as they are. Keep your own backup until the copy loads in the game. Choosing **Add local copy** explicitly puts one selected save into the separate agent library. A saved blueprint site retains supported geometry, recipe identifiers and validated material counts. The original binary stays out of browser storage.

The optional **Live monitor** reads the [Ficsit Remote Monitoring](https://ficsit.app/mod/FicsitRemoteMonitoring) mod. Start the mod’s [web server](https://docs.ficsit.app/ficsitremotemonitoring/latest/webserver.html) with `/frm http start`, enter the origin, usually `http://localhost:8080`, and choose **Connect**. **Items** compares what you carry with storage and the Dimensional Depot, and **Milestones** lists what is unlocked and what the rest still cost. Loading another save stops the web server, so start it again unless you turned on its autostart. FRM 1.5.6 has a [known crash](https://github.com/porisius/FicsitRemoteMonitoring/issues/337) that a dropped connection can trigger. Beltline sends one request at a time and lets each finish, which lowers the risk but cannot remove it. Save first, choose **Disconnect** before closing the page, and update FRM when a fixed version is out. Use **Load demo** for fictional readings. Keep the mod private. Access depends on the browser, mod version and mod configuration.

### Use the realistic map

Beltline can draw your world on a detailed map rendered by [FICSIT Atlas](https://ficsit-atlas.com). Run `npm run map -- --download` once. It fetches a 1.3 GB file, then prepares smaller zoom levels in a minute or two. For crisper close-ups, `npm run map -- --sharp` adds a 5 GB file. Everything stays in `~/.cache/beltline/atlas`. Saves then open on **Realistic map**. Choose **Game map** under **Map options** to go back. Delete that folder to remove the map.

## Verification

```sh
npm run check
npm run mcp:smoke
npx playwright install chromium --only-shell
npm run test:e2e
```

The browser test command builds a fresh preview. To finish sooner, build once and run shards side by side, each with its own `BELTLINE_E2E_PORT` and `--output` folder, such as `BELTLINE_E2E_PORT=4181 npx playwright test --fully-parallel --shard=1/3 --output=test-results/1`. Set `BELTLINE_INVENTORY_SAVE` to a copy of a real save to include it in the inventory tests. It also compares an empty two-story platform with a smelter upstairs and then downstairs under both themes. Only the occupied level should change. Run `npx playwright test shadows.spec.ts` after a build for this check alone. Playwright needs Chromium’s system libraries. On this WSL machine the missing libraries are in `~/.cache/beltline/chromium-linux-x64`. The test and PDF commands use this private cache for Chromium only. On a fresh system, install the browser dependencies for your operating system. The tests use a separate preview port, temporary agent library and sample saves. `BELTLINE_FIXTURES` enables [public parser fixtures](https://github.com/etothepii4/satisfactory-file-parser/tree/main/src/test). Set `BELTLINE_TEST_ATLAS=1` with those fixtures and your own local cache to include terrain tests. No game process is required.

Read [how it works](docs/how-it-works.md) for assumptions, limitations, source links and credits. This is a personal fan project. Keep your saves and game artwork private.

## License

The code is [MIT](LICENSE). Beltline is a fan project and is not made or endorsed by Coffee Stain Studios. Satisfactory, its artwork and its map belong to them and are not in this repository. The app reads the artwork from your own installed game.
