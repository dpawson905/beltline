# Mod page: Beltline Link

Draft for ficsit.app. Check every line again when the release is tested, and leave out what did not pass.

- **Name:** Beltline Link
- **Mod reference:** `BeltlineLink`
- **Short description:** Lets the Beltline planner build in your running game.
- **Source:** https://github.com/dpawson905/beltline

## Full description

Plan a factory in the free [Beltline](https://github.com/dpawson905/beltline) app and watch it appear in your game.

This mod does nothing visible by itself. You need the Beltline desktop app on the same computer.

**What you can do from the app**

- Build blueprints, platforms and roads where you want them.
- Clear the trees and bushes in the way, and keep what they give.
- Set clock speeds with the power shards you have.
- Give unlocked items to anyone in the world you host.
- Move your character to a place on the map.

Buildings cost what they always cost, from your inventory or the Dimensional Depot. Only unlocked buildings can be built.

**Good to know**

- Only the host needs the mod. It does not work on a dedicated server.
- Curved roads also need the Road Maker mod.
- This is an early version. Save before you build.

**How to start**

1. Install this mod and start your world.
2. Open Beltline on the same computer.
3. Open a blueprint and choose **Build in game**.

**Credits**

Based on [Satisfactory MCP Server](https://github.com/ksooad/satisfactory-mcp) by ksooad, under the MIT license.

## Network Activity Transparency

The mod listens on your own computer only (127.0.0.1, port 8899), so the Beltline app can talk to the game. Other programs need a key that the mod makes and stores in its own folder. The mod itself sends nothing to the internet.

## AI Usage Transparency

Much of this mod's code was written with generative AI (Claude), and so was the text on this page. The mod has no AI inside. Programs on your computer that have the key, including AI assistants, can use it to control the game.
