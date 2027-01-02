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
- `build_curved_glass` makes a glass wall for any curve, from a radius, an angle and a height. Worlds that use it need this mod.
- `build_lift` builds conveyor lifts straight up or down between floors.
- `build_pipe` lays a pipe between two places and joins it to machines and other pipes.
- `go_to` moves you to a place on foot, without hurting you when you land.
- `set_recipe` can also take the exact recipe name, for alternate recipes.
- `build_floor_hole` puts the finished plate around a lift or pipe that goes through a floor.
- `build_beam` builds beams and columns between two places.
- `clear_plants` removes the trees, bushes and grass where you build, and keeps what they give.
- Measuring the ground looks past plants.
- Only the host needs the mod.
- `dismantle` returns the parts and whatever was inside.

Tested in a Creative world: building, paying, removing, giving items, power shards, curved roads, columns and clearing plants. The depot is charged too. **Not tested yet: a second player.** Building it needs the Satisfactory modding tools: Visual Studio 2022,
the custom Unreal Engine 5.6.1-CSS, Wwise and the SML starter project. See the
[modding documentation](https://docs.ficsit.app/satisfactory-modding/latest/Development/BeginnersGuide/dependencies.html).
