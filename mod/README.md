# Beltline Link

The game side of "Build in game". It is based on
[Satisfactory MCP Server](https://github.com/ksooad/satisfactory-mcp) by ksooad
(commit c49e08d, MIT, see [LICENSE](LICENSE)).

Our changes:

- Building is paid from the inventory and the Dimensional Depot, in the order the player chose.
- Only unlocked buildings can be built.
- `lightweight_remove` really removes a foundation or wall, and returns its parts.
- `set_clock` sets a machine's clock speed.

**Not compiled or tested yet.** It needs the Satisfactory modding tools: Visual Studio 2022,
the custom Unreal Engine 5.6.1-CSS, Wwise and the SML starter project. See the
[modding documentation](https://docs.ficsit.app/satisfactory-modding/latest/Development/BeginnersGuide/dependencies.html).
