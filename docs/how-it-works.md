# How Beltline works

Beltline combines a material balance, build instructions, local geometry, and a read-only view of a world. The [Satisfactory Architect feature overview](https://satisfactoryarchitect.com/features) was a reference for the kinds of tasks a planner can solve. Beltline has its own implementation and user interface. It does not use that site's source code or image library.

## From 60 ore to 5 reinforced plates

A regular Miner Mk.1 on a normal iron node at 100% supplies 60 ore/min, provided the outgoing belt can keep up. With standard recipes and no amplification, an equal three-way split means equal **ore** rates. The final products have different yields.

| Branch | Ore/min | Production                                      | Standalone output/min |
| ------ | ------: | ----------------------------------------------- | --------------------: |
| Plates |      20 | Smelter → plate constructor                     |            13⅓ plates |
| Rods   |      20 | Smelter → rod constructors                      |               20 rods |
| Screws |      20 | Smelter → rod constructors → screw constructors |             80 screws |

The screw branch needs more than a single Mk.1 belt after merging. Keep outputs separate or use at least Mk.2 at that merge.

A standard reinforced plate assembler consumes 30 plates and 60 screws each minute for 5 reinforced plates. Their upstream iron bill is 45 ingots for plates and 15 for rods going into screws. Keeping an extra 20 rods/min for storage raises the total to 80. Set that reserve to zero to fit the original node.

The [compact tower](../exports/beltline-iron-tower-balanced.zip) sends 60 ore up L1, splits the feed equally, and uses two roof smelters at 100%. In the balanced layout, half of the right smelter’s output joins the left smelter’s 30/min. L2 takes 45 to the two plate constructors. L3 takes 15 to the rod constructor. In the manifold layout, merge both output streams before splitting and let the rod branch back up. L4 carries 30 plates to the assembler. L5 carries 15 rods to two screw constructors. The assembler then gets 60 screws and 30 plates.

## Blueprint builder

The builder works in meters on a 4 × 4, 5 × 5 or 6 × 6 foundation floor, with floors 12 m apart. A path search lays each belt with 2 m bends. Where belts cross, one climbs 4 m over the other on conveyor lifts. Moving a part reroutes its belts. The search can fail in a tight space, and the belt then shows as a dashed red line.

Rates come from a steady-state calculation. Splitters share evenly between the outputs that can still accept parts, mergers take from every input, and each belt is capped by its tier. A machine runs only as fast as its scarcest ingredient or its blocked output allows. The calculation does not model start-up time or an uneven splitter order.

**Join blueprints** places several designs on one foundation grid and simulates them as a single network, so a shortage in one shows up in the next. A factory points at its designs: editing a blueprint updates every factory that uses it, and a connection is dropped if its input or output is removed. Belts between blueprints keep clear of every blueprint, and lift over belts they cross. One output can feed three inputs through a splitter, and one input can take three belts through a merger. These belts, the power lines between blueprints and the placement itself are a build list for you to follow in game. They are not part of any blueprint file.

You can design at any size. A loaded save supplies the unlocked recipes, and the builder lists the milestone for each locked part, recipe and Blueprint Designer. Beltline does not change that limit: the game decides when you can place the blueprint.

**Use this blueprint** writes `.sbp` and `.sbpcfg` files, reads them back and checks every belt, lift and wire connection before offering them. **Send to game** adds the two files to the chosen session's blueprint folder under a new name and never replaces a file. Placement in the game has not been tested, so try a design in a test session first. Inputs and outputs become open belt ends. Mk.6 belts and fluids are not supported.

Designs are kept in the browser. **Design copy** saves one as a file that **Open a design file** can read.

## Inventory and milestone edits

**Can I build this?** adds up machine costs, power shards and Somersloops. If the plan has a routed 3D layout it can also price foundations, splitters, mergers, belts, lifts and pipes, charging belts, lifts and pipes for each started 2 m. The build tool can use carried parts and the Dimensional Depot, so those count first. Parts in storage containers, the HUB and personal boxes are listed to collect. When reading a save, stations, vehicles and machines are not counted. Live amounts use whatever Ficsit Remote Monitoring reports as storage.

**Goals** takes the cost of each unfinished milestone and subtracts the parts already handed in. A save records those parts, and Ficsit Remote Monitoring reports the remaining cost. What is still missing after carried, depot and stored parts is divided by the chosen finish time, rounded up, and solved as one factory with standard recipes. The time at current output compares the missing parts with the total output of live machines, so it ignores parts other machines use up. Space Elevator deliveries are not included.

**My inventory** is the only feature that writes a save. The local server lists items from the save's own unlocked recipes, discovered items and current inventory. When you choose **Save as new file** it rewrites the unedited save and compares every byte with the source. If they match, it changes the chosen stacks and milestones, writes the result, reads it back and compares every object. A new file is then created beside the source under a name that is not already in use. The source, its autosaves and the agent library are not touched, and MCP has no access to this feature.

These checks show that the file is consistent. They do not run the game, so load the copy before relying on it. A milestone adds its schematics, recipes, item entries, slot counts and feature flags, taken from the installed game data by `npm run catalog`. The game rebuilds scanner entries from the purchased schematics when it loads. Milestones beyond the save's Space Elevator phase stay locked, and HUB upgrades, MAM research, AWESOME Shop purchases and mod milestones are not offered. Stack sizes come from the installed base game. Equipment and mod items keep their exact contents and cannot be changed here.

## Keep the split and send parts elsewhere

In **Save explorer**, keep the [starter tower](http://127.0.0.1:5173/#tower=starter) on a tile and choose **Link production sites**. By default the first receiving recipe is Reinforced Iron Plate. One assembler at full speed needs 30 plates and 60 screws every minute. The starter can cover 13⅓ of the plates. Two options make the tradeoff visible.

| Choice                   | Assembler                                      | Shipment per minute                                            | Unassigned per minute  |
| ------------------------ | ---------------------------------------------- | -------------------------------------------------------------- | ---------------------- |
| **Use available supply** | 44.4444% for about 2.222 reinforced plates/min | 13⅓ plates and 26⅔ screws                                      | 20 rods and 53⅓ screws |
| **Full machine**         | 100% for a target of 5/min                     | 13⅓ plates and 60 screws, plus another supplier for 16⅔ plates | 20 rods and 20 screws  |

Keep the receiver. Select another source and use **Deliver to** to supply the existing site. Select **Site 1 → Site 2** to frame the route or use its settings to change the belt tier, truck cutoff or trip time. Open **Unassigned at source** to plan the next branch. **Export sites** includes the route data.

A site with no incoming link assumes a separate supply. Linked sites reserve inputs up to their targets, then scale outgoing production by the least supplied input. Earlier routes from a source have first claim. A feedback loop between sites is rejected. Recipe recycling within one site uses the net amount after returns, so prime those loops first.

Map arrows are planning aids. The distance is horizontal, with the rise or fall listed separately. The endpoints use a single known belt end for the material when possible and otherwise use the center of that site. Curves separate overlapping arrows. The tool does not survey a road, place transport between sites, or inspect terrain in the fog. The default truck cutoff is 500 m and each solid product uses its own route. Change that preference or force belts or trucks in the dialog. Fluids use Mk.1 pipes.

## Build up on a small site

Open the [three-floor version](http://127.0.0.1:5173/#kit=plates4&view=stack) or the [five-floor version](http://127.0.0.1:5173/#kit=plates4&rate=6&view=stack). Choose **Spread floors** for space to inspect the belts. In the guide dialog choose **Preview this stack** to see the same footprint and floor count. **Compare separate 5 × 5 blueprint** opens an alternative for one normal node. The preview uses the current floor drawing and does not create an additional saved project.

**Limit footprint** in Guide settings packs production into the entered width and depth. Each square is 8 × 8 m. **Route local belts** starts enabled. On the 20/20/20 starter, a 5 × 5 pad fits the connected line on three floors with 66 foundations. The [4 × 4 starter](http://127.0.0.1:5173/#kit=split4) fits on four floors with 53 foundations. The miner stays at the node. L1 brings all 60 ore/min to the roof. S1 splits it into three 20/min feeds. Check the matching drawing number in each build step.

On a 4 × 4 pad the [reinforced plate plan](http://127.0.0.1:5173/#kit=plates4) uses three levels through 5/min with standard recipes and clock limits. Above 5 and up to 10/min, allow five levels. The open roof supplies ingots to F4. Make rods there, plates on F3, screws on F2 and reinforced plates on F1. L2 → L4 means to use those lifts in sequence. L5 + L6 are two parallel feeds. At 6/min supply 72 ore/min and at 10/min supply 120. A normal Mk.1 miner at 100% provides only 60. Check the supply limit before building.

To reserve only transfer space, turn off **Route local belts**. The 20/20/20 starter then fits two floors on 5 × 5 or three on 4 × 4. Allow additional room for local belts.

The layout search rotates machine clearance rectangles, tries several placement orders and reserves space for shafts and landings along the edges. When copies of one machine span floors, it divides production by the original machine clock and recomputes material transfers. The search prefers fewer floors, then fewer vertical lines and shorter runs. A failed search can miss other arrangements. The app only suggests extra floors or a larger footprint after finding a placement with those settings.

On a fitted layout the footprint includes transfer space. Foundation counts exclude shaft openings. Dedicated iron layouts and supported solid rows connect local ports as well. Fluid layouts and some tight footprints show machine positions and transfer landings only. Check the scope displayed with each drawing. Supply power, supports and access separately. The [single-blueprint starter](http://127.0.0.1:5173/#tower=starter) uses its own 5 × 5 layout with three floors and six lifts.

## Follow a connection

Select **All** or a single floor, then select a fitting or open **Trace connections**. Cyan lines feed the selection. Orange lines carry its output. A dashed lift on a drawing passes through that level. Switch floors to inspect either end. The same S, M and L numbers appear in the drawing, the checklist and the agent’s connection trace. The route check compares socket positions, headings, levels, item types, port use and input and output rates. Verify clearance and snapping in the game.

Try [M3 on the screw line](http://127.0.0.1:5173/#kit=plates4&part=M3). Follow its orange output to L6 and L7 to see the raised crossing. Choose **Floor drawing** to find the part by number, or **Show in 3D** to go back. **Copy connection link** captures the highlighted part on the current floor. To inspect a lift’s other end, change floors before copying. For example, [L5 on F1](http://127.0.0.1:5173/#kit=plates4&part=L5&floor=1) selects the landing by the assembler.

Preview links use `part=S1` for a splitter, `part=M3` for a merger or `part=L5` for a lift. The optional `floor` starts at 1. A missing part or floor opens a warning. **Plan details** → **Add as new plan** keeps a separate copy. Close the preview to return to your original project.

Orbiting uses a mild perspective, so a rectangular deck looks rectangular from any angle. The Isometric, Top, Front and Side views are orthographic, so opposite edges remain parallel for measuring. Grid lines use the same 8 m tile edges as the deck and fade out around it.

A plan without a stack is drawn on one floor at true scale by `src/scene/flatLayout.ts`. Every branch has a splitter, every join has a merger, and belts cross on lifts. Pipe socket positions are approximate.

Stack shading is limited to occupied tiles at the elevation of each object. **Spread floors** temporarily increases separation in the preview. The walking view and construction drawings use the actual heights.

## What the calculations mean

- **Recipes.** `scripts/catalog.mjs` reads the local [community data](https://satisfactory.wiki.gg/wiki/Community_resources). It converts each recipe to rates, normalizes liquid units and combines rotated clearance boxes. This edition includes 168 items, 18 production and extraction machine types, 291 automated recipes and additional structure footprints. Manual crafting and modded recipes can be absent.
- **Production.** `src/core/plan.ts` uses a linear program for continuous steady-state rates. Explicit recipe choices and external inputs determine the production graph. Outputs cover demands and internal consumption, including recycling and secondary products. The planner rounds up to whole machines and evenly divides workloads up to the chosen clock limit. Average and peak power are distinct. Check local unlocks, shards, Somersloops and variable power before building. [Clock speed reference](https://satisfactory.wiki.gg/wiki/Tutorial%3AAdvanced_clock_speed).
- **Optimization.** `src/core/optimize.ts` searches a bounded set of recipes and clock choices. A best result is the best candidate tested. The reported machine area excludes clearances between rows, transport and service routes. The stress check keeps the machine counts fixed and evaluates lost capacity and possible retuning. It cannot predict exact startup buffers or downtime from a snapshot.
- **Micro factories.** `src/core/guide.ts` calculates net inputs and outputs of each block and matches shared materials between blocks. It can share intermediate production, retain a reserve, repeat a small build or send parts to another site. Vertical builds separate exhaust machines, assign the highest deck to them, and recalculate the transfers. Roof placement is a personal design preference. A short constructor puff stays indoors under the default rule.
- **Logistics.** Truck distance is a preference. Fleet estimates assume full payloads and a complete round trip, including stops. They are lower bounds. Check loading throughput, route availability, signal timing and fuel. [Truck capacity](https://satisfactory.wiki.gg/wiki/Truck) and [freight capacity](https://satisfactory.wiki.gg/wiki/Freight_Car) are separate constraints.
- **Geometry.** The opening planner view is a schematic. Measured iron drawings explicitly place machines, belts, splitters, mergers, lifts and optional raised crossings. Solid-material rows use splitters and mergers along the machine rows. A preview marked as transfers only needs local port connections. The rectangular packing preview covers machine positions. Each exported manifold row and each connected tower uses its own spacing. Real-world construction still requires supports, access and clearance checks. [Belt](https://satisfactory.wiki.gg/wiki/Conveyor_Belt) and [lift](https://satisfactory.wiki.gg/wiki/Conveyor_Lift) restrictions apply.
- **Capacity limits.** Generic floor previews currently support 250 production machines, 80 vertical lanes and 4,200 foundations. Larger plans can be split into build blocks. Native row previews handle up to 80 recipe steps with supported buildings and 1–100% clocks. Amplification and shards require manual work. Segments too high for one lift need staging or suitable floor holes.

## Local artwork and maps

Matching icons on fan sites can come from the same game. Open-source code and permission to redistribute the publisher's art are separate questions. For examples see [Satisfactory Tools credits](https://www.satisfactorytools.com/about) and the [FRM icon documentation](https://docs.ficsit.app/ficsitremotemonitoring/latest/icons.html).

The .NET reader in `tools/beltline-assets` uses [CUE4Parse](https://github.com/FabianFG/CUE4Parse) and AssetRipper.TextureDecoder to read the installed base-game packages and community mappings. It extracts building geometry, sockets, item meshes, icons and materials into the user cache. It never modifies the installation. The in-memory mapping adapter handles this installation’s version. A future game format can require an updated reader. See [game asset documentation](https://docs.ficsit.app/satisfactory-modding/latest/Development/ExtractGameFiles.html) and [material conventions](https://docs.ficsit.app/satisfactory-modding/latest/Development/Modeling/MainMaterials.html).

Three.js reuses the local meshes and approximates Unreal’s shading, animation and visibility. Unsupported pieces, missing components and very large scenes may use simpler geometry. There is no guarantee of a pixel-identical in-game rendering. The private cache stays outside the static build and blueprint downloads.

The local [world map](https://satisfactory.wiki.gg/wiki/Map) uses map art and a sampled 2048 × 2048 height field. The terrain view draws 20 m contours and the [world grid](https://satisfactory.wiki.gg/wiki/World_grid) uses 8 m foundations. Saved exploration data limits terrain and node visibility. If no mask exists, turn off **Explored only** explicitly to see terrain. A surface height cannot describe caves, overhangs, foliage or every obstacle.

Site screening checks sample heights across tiles and compares possible building, foundation and route overlaps. It looks for blocked exhaust in both directions. The nearby search normally tries 25 positions in four orientations. A locked node stays fixed while the deck rotates. The survey report is an estimate. The street camera has free movement, so always verify clearance in game. The blueprint overlay uses the Designer envelope and supported objects. A small design may use only a few tiles in that envelope.

Map and save coordinates are meters with X east, Y south, Z up. Three.js layout coordinates use X east, Z south, Y up. Drawing CSVs use east, south and height relative to the first northwest foundation center on F1. The blueprint serializer converts to Unreal centimeters.

The optional realistic map is rendered by [FICSIT Atlas](https://ficsit-atlas.com) from game version 1.2 and depicts content owned by Coffee Stain Studios. The file states its own world coordinates, and Beltline uses those to place tiles. It is served only to this computer and is never part of a build. **Explored only** hides unexplored land here too. Foundations and ramps are drawn from above as one surface, so stacked floors look like a single floor. Quarter pipes and walls are not drawn.

## Suggestions on Home

Home reads the newest save. All suggestions come from that one file, and nothing is changed.

- **Spare parts** are what goes to storage or a sink, plus what backed up machines would make if something took it. Parts that leave by train or truck do not count, because a save does not say who uses them.
- **Detours** compare the length of a belt with the distance along the grid between its ends. **Side by side belts** are only called one belt when everything feeding them fits on it at full speed. **Crossings** count belts that pass within 8 m above each other.
- **Power lines not needed** are found by joining all ends with the shortest lines first. What is left over closes a loop. A power switch keeps its two sides apart.

## Live map and alerts

Ficsit Remote Monitoring reports machines, miners, generators, containers and trains, but not belts. Beltline looks for your newest save of the same world and matches buildings by their name in the game. At least half of the machines must match. Otherwise the map shows buildings only. Buildings added since that save appear without belts until you read a newer one.

An alert needs a machine to stay stopped for 30 seconds, and ends once the problem has been gone that long. Problems from before you connected are listed without a notification.

## Files and checks

- The [Satisfactory file parser](https://github.com/etothepii4/satisfactory-file-parser) reads saves and blueprints. A browser worker handles local file input. The app also interprets complete property tag booleans using the [UE property flag](https://github.com/FabianFG/CUE4Parse/blob/master/CUE4Parse/UE4/Assets/Objects/FPropertyTag.cs) for the installed parser version. Some object classes and modded files are unsupported.
- Findings distinguish configuration and known last-belt limits from possible causes. Empty buffers, overhead slabs and low productivity warrant inspection. A single sample cannot establish the whole history. The train inspector shows recorded consists and schedules. It does not forecast block reservation timing.
- **What started it** looks at machines that ran less than 85% of the last measured five minutes. A machine short of a part is followed up its belts or pipes to the machines making that part. A full machine is followed down to whatever should take it. The search passes splitters, mergers, lifts and containers, and stops at the first thing that explains itself. Items on each belt decide which branch counts. It compares rated supply and demand when every maker works. Trains and trucks are not followed between stations, and the clues come from one moment, so causes marked **Likely** need a look in game.
- **What if I remove it?** reads who supplies whom, then works out how well each machine could run before and after the removal. Supply is shared between the machines that want it, at rated speed. A save does not record how rich a node is, so an extractor's rate comes from what its users consume, between half and double the normal rate. Machines also stop when a byproduct has nowhere left to go, or when their last line to a generator is cut. Stock in containers on the way delays the effect. Trains and trucks are treated as steady supply.
- **Filling up or running out** compares what machines made and used in the last measured five minutes with the room left in each container. Containers fed or emptied by trains, trucks or other containers get no time, because one save cannot show that flow.
- Experimental files use a [pinned MIT blueprint toolkit](https://github.com/ftovaro/satisfactory-blueprints/tree/167244b9a7e2b02d22dc7c62ad9da3c86e172292), the local build recipes and the file parser. Each downloaded pair is serialized and reopened. The checks cover components, belts, lift orientation, power links, machine recipes and clocks. The connected towers additionally trace each path from the 60 ore/min input to either the three separate products or 5 reinforced plates/min. The checks cover lift openings, edge-connected foundations, supported power poles, inter-floor cable clearance and the power circuit. Only an in-game test can confirm placement in your build. See the [blueprint guide](https://satisfactory.wiki.gg/wiki/Blueprint). License texts for the two file tools are in the iron kit.
- [Ficsit Remote Monitoring](https://docs.ficsit.app/ficsitremotemonitoring/latest/webserver.html) is optional. The monitor reads [factories](https://docs.ficsit.app/ficsitremotemonitoring/latest/json/Read/getFactory.html), [power](https://docs.ficsit.app/ficsitremotemonitoring/latest/json/Read/getPower.html) and [trains](https://docs.ficsit.app/ficsitremotemonitoring/latest/json/Read/getTrains.html). It also reads the player, world storage and Dimensional Depot every 15 seconds and schematics every minute. Requests run one at a time and are not cancelled once started. Demo and simulated HTTP tests do not demonstrate a live connection to an installed mod.
- The [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) handles read-only tool calls. The local app can explicitly copy a chosen save into the MCP library. See [agent setup](agent.md) for the data boundary.
