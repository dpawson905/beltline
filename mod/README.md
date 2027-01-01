# Beltline Link

The game side of "Build in game". It is based on
[Satisfactory MCP Server](https://github.com/ksooad/satisfactory-mcp) by ksooad
(commit c49e08d, MIT, see [LICENSE](LICENSE)).

Our changes:

- Building is paid from the inventory and the Dimensional Depot, in the order the player chose.
- Only unlocked buildings can be built.
- `lightweight_remove` really removes a foundation or wall, and returns its parts.
- `set_clock` sets a machine's clock speed, with power shards you carry or keep in the depot.
- `list_players` and `give_player` let the host give unlocked items to anyone in the world.
- `build_road` and `list_roads` build curved roads with the Road Maker mod, if it is installed.
- Only the host needs the mod.
- `dismantle` returns the parts and whatever was inside.

Tested in a Creative world: building, paying, removing, giving items and power shards. The depot is charged too. **Not tested yet: a second player.** Building it needs the Satisfactory modding tools: Visual Studio 2022,
the custom Unreal Engine 5.6.1-CSS, Wwise and the SML starter project. See the
[modding documentation](https://docs.ficsit.app/satisfactory-modding/latest/Development/BeginnersGuide/dependencies.html).
