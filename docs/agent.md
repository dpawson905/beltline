# Beltline MCP

## Start with one plan

The simplest pairing is the app in one terminal and Codex in another. From the project directory run `npm run dev` in the first and `npm run agent` in the second. The agent command starts Codex with a server for that invocation. It leaves your global Codex settings and project trust unchanged.

1. In [Factory guide](http://127.0.0.1:5173/#kit=compact), add the plan and open the plan name in the top bar.
2. Select **Copy plan link for AI**. To resume, turn on **Include completed guide steps** before copying. Paste the whole link into the agent.
3. Try “Use Beltline’s `one_step` prompt. Tell me just the floor, machine, clock and connection to build next. Wait for me to finish.”

The link contains the active plan, name and settings. It omits notes, worlds, site previews and, by default, checkmarks. The code in the link is readable data. Share it only with an agent you trust. The server decodes it locally without visiting a site. A link captures one moment. Send an updated link when settings change, or ask for a specific step number. Click **Add as new plan** to keep a recommendation as a separate plan.

## Connect another local client

Beltline uses the [MCP stdio transport](https://modelcontextprotocol.io/docs/develop/build-server). Your client starts Node and reads structured responses. No MCP port is exposed. Set the command to `node` and pass the absolute path to `mcp.mjs` as the only argument. Use the same environment that has the project’s Node installation.

```json
{
  "mcpServers": {
    "beltline": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/beltline/mcp.mjs"]
    }
  }
}
```

The working copy has `.mcp.json` and `.codex/config.toml`. They use a path relative to this folder, so start the client here. Whether a client loads project settings depends on its configuration and trust decisions. See [Codex configuration](https://developers.openai.com/codex/config-basic/). Use `npm run agent -- mcp get beltline` to inspect the one-invocation configuration. `npm run mcp:smoke` starts a real client with a temporary library, checks the tools and prompts, then disconnects.

If a Windows client needs the WSL copy, use `wsl.exe` and arguments `--cd`, `/path/to/beltline`, `--exec`, the absolute WSL path from `command -v node`, then `mcp.mjs`. Specify the distribution before `--cd` if the default differs. A non-interactive client may have a different PATH than your shell. Keep npm’s startup banners off the protocol stream by using the direct Node command.

## Give the agent only the context it needs

| Need                   | How to provide it                                                                                                                                                                      |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Try it safely          | “Call `inspect_factory` with file `sample`, then tell me one observed limit.” Sample results are fictional.                                                                            |
| Review a build         | Copy a plan link, or export **Plan JSON** and put the `.beltline.json` file in the library.                                                                                            |
| Review a save          | **Save explorer → Local saves → Add to agent library**. Select a snapshot, read the confirmation, and choose **Add local copy**. Or manually copy the desired `.sav` into the library. |
| Check a game blueprint | Put a copy of the `.sbp` into the library. The reader can inspect it without its config partner. The game needs the pair.                                                              |
| Read telemetry         | Set `BELTLINE_FRM` for the agent process before starting it. An optional `BELTLINE_FRM_TOKEN` stays on the host. A tool argument cannot choose a different server.                     |

Beltline MCP reads regular files at the top level of `.beltline/` or an explicit `BELTLINE_LIBRARY`. It rejects links, subdirectories, other extensions and files above the reader limits. The library is separate from the game’s save folder. Opening a save or dropping it onto the map does not add a copy. The server has no write tool. Other tools available to an agent can have separate access. A model provider may receive details the client passes on, including place names. Remove copies you no longer want to share and restart the client to clear in-memory snapshots.

## Useful requests

- “Check a normal iron miner at 60/min. Make three micro factories with 20 each. Show only the first one.”
- “Add 5 reinforced plates/min. Keep my existing three smelters. Explain the cost of keeping spare rods versus redirecting them.”
- “Check a 5 × 5 tower. Put the two smelters on the roof. Compare a manifold and a balanced split. Give me the review link.”
- “I have 4 × 4 foundation tiles. Fit my 20/20/20 split in four floors or fewer. Show the first transfer and flag any belts I still need to route.”
- “With this plan, take one plate constructor offline. Which change restores the most output without shards?”
- “Use my selected save. Only show explored terrain. Look near my iron node, compare rotations and reject sites that cover a stack.”
- “Trace this machine upstream. Separate observed limits from clues. Give me the first check and its coordinates.”

### Review a finding

Use `diagnose_factory` with `{"file":"sample","includeChecks":true,"limit":1}` to get directions one action at a time. Each check has a `focusId` and `atMeters`. A belt capacity is an upper bound. One of the sample constructors requests 67.5 ingots/min, has a belt rated at 60 and a smelter rated at 30. Check that source before changing the belt. Browser preferences for set-aside findings do not filter agent results or the inventory CSV.

### Send parts to a different site

Try “Send plates and screws to an assembler 600 m away. The round trip is 4 minutes. Show the clock, trips and leftover parts. Then check what I need to reach 5/min.”

Call `plan_delivery` with `{"distanceMeters":600,"roundTripMinutes":4}`. It starts with the 20/20/20 split and reduces the clock to the available supply. Set `useAvailable` to `false` to reserve the full target and report what's missing. For another source, provide a `sourceLink` or `sourceFile`, or enter unassigned per-minute rates as `available` such as `[{"item":"Iron Plate","rate":6},{"item":"Screws","rate":12}]`. A guide link uses the selected micro or mega outputs. A plan link uses the chosen product and any surplus. The returned `receiver.planLink` opens a new plan with its inputs marked external.

The agent has no access to the browser’s saved site pins. For successive deliveries, use `remainingPerMinute` from the preceding result to avoid reusing materials. Distance and elevation come from the caller. The app computes them on the map when you place sites. Review any source warnings before relying on the rates.

### Preview the stack before building

Ask the agent “Show me how a 4 × 4 plate factory grows from 5 to 6 per minute. Keep my iron supply at 60. Give me the two preview links.” Call `route_factory` with `{"planLink":"#kit=plates4","rate":5}` and again with `"rate":6`. Return each response’s `previewLink`. For the three-way starter, use `guide_factory` with `{"planLink":"#kit=split4"}` and return `drawing.previewLink`. Keep the supply warning in your answer. The preview shows the layout at the target rate even when the site needs more ore.

### Trace a splitter, merger or lift

Pick a connection in the planner or guide and use **Copy connection link** on its detail card. Paste that link into your agent conversation. Try “Check this exact connection. Tell me what should enter, what should leave and what to build next.” The link includes the project name, plan settings, part and floor. It leaves out your save, node identifier, notes and build progress. Copying the link sends nothing to an agent.

Pass the full link as `planLink` to `guide_factory` for guide layouts or `route_factory` for single-target plans. Either tool can read the part directly from the link. Send `drawing.trace.previewLink` for a guide or `trace.previewLink` for a target back to the user so they can see the highlighted part. An explicit `connection` can select another part. Opening a preview leaves the active project alone.

Try `guide_factory` with `{"planLink":"#kit=split4","connection":"S1"}`. Read `drawing.trace` to see the 60/min feed from L1 and the three 20/min outputs. Ask `read_build_step` with `{"planLink":"#kit=split4","step":3}` to get the floor, coordinates and neighbor numbers for the same splitter. The other 4 × 4 links are `#kit=upgrade4` and `#kit=plates4`.

For one target, call `route_factory` with `{"planLink":"#kit=plates4","rate":6,"floor":4,"connection":"L2"}`. The line needs 72 ore/min, so the original node is short by 12. Check `connectionCheck`, `trace` and `issues` separately. Port alignment and material balance do not prove an in-game placement will snap. Many other solid targets use connected manifold rows. A transfer-only preview still needs local belts.

### Pack one trip

Call `pack_for_site` with `{"tower":"starter","freeSlots":3,"trip":2,"file":"sample","near":{"x":0,"y":0}}`. Read `materials` and the first entry in `pickups`. A sample world can lack the necessary materials. With your own library snapshot, use the site’s world coordinates in meters. The default checks explored storage. Earlier trips reserve stock. Leave out `file` and `near` for an inventory-only list.

A blueprint supplies its recorded costs. A hand plan supplies machine costs. Add external connections, access, supports and anything listed in `checkSeparately`. Pass `fromGuide: true` with a guide link to use the selected micro or mega layout.

### Exact tool arguments

Start with `guide_factory`. A zero reserve lets the expansion use the rod branch.

```json
{
  "source": "split",
  "resource": "Iron Ore",
  "miner": 1,
  "purity": "normal",
  "branches": [
    { "item": "Iron Plate", "rate": 20 },
    { "item": "Iron Rod", "rate": 20 },
    { "item": "Screws", "rate": 20 }
  ],
  "goals": [{ "item": "Reinforced Iron Plate", "rate": 5 }],
  "reserves": [{ "item": "Iron Rod", "rate": 0 }],
  "growth": "up",
  "sharedSmelters": true,
  "smoke": "vents",
  "distribution": "balanced",
  "bridge": true,
  "designer": 2,
  "deck": 3
}
```

Use the returned `planLink` with `read_build_step` or `blueprint_rows`. Set `fromGuide` to true for the guide’s recipe batches. To check the compact tower directly, call `blueprint_rows` with `{"product":"Reinforced Iron Plate","rate":5,"designer":2}`. For a site, give `survey_site` the selected `file`, world `x` and `y`, and either `tower` set to `balanced` or `manifold`, a library `blueprintFile`, or a plan. Map queries default to `exploredOnly=true`.

For a footprint-limited alternative, call `guide_factory` with `{"source":"split","padTiles":{"width":4,"depth":4},"maxFloors":4}`. Check `micro.padFits` or `mega.padFits` and `drawing.mode`. The default includes local belt routing when supported. Set `localBelts` to false for a transfer-only fit. On a failed fit, look for `suggestedChange`. Use `padTiles: null` to restore the standard drawings. Pass the resulting link to `read_build_step` for the same part numbers the guide highlights.

For the connected blueprint options, `survey_site` also accepts `tower` set to `starter` for three products or `dedicated` for three smelters feeding reinforced plates. `blueprint_rows` returns `compactTower.previewLink` and checks whether the 5 × 5, three-floor build exceeds the current guide dimensions. Each tower uses its own drawing. Rows and fitted layouts have separate geometry.

## Tool index

| Task                            | Tools                                                                                     |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| Rates, recipes and recovery     | `search_catalog`, `plan_factory`, `optimize_factory`, `stress_factory`                    |
| Visual plans and build coaching | `guide_factory`, `read_build_step`, `route_factory`, `design_blueprint`, `blueprint_rows` |
| Transport and placement         | `estimate_transport`, `plan_delivery`, `map_resources`, `survey_site`, `pack_for_site`    |
| Read selected snapshots         | `list_files`, `inspect_factory`, `inspect_area`, `inspect_trains`, `compare_saves`        |
| Diagnose and monitor            | `diagnose_factory`, `trace_connections`, `read_live`                                      |

The server also provides `factory_audit`, `layout_coach` and `one_step` prompts and the resource `beltline://planning/guide`. Planner rates are per minute, power is in MW, map positions use meters and blueprint placement is experimental. Ask the agent to flag unknowns instead of treating one snapshot as proof of a sustained shortage.
