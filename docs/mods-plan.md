# Getting our mods on SMM

Darrell chose two mods, with Beltline Link first. Nothing has been uploaded. SMM shows what is published on ficsit.app.

## Two mods

|                            | Beltline Link                                               | Modular Glass                                                            |
| -------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------ |
| For                        | People who use the Beltline app                             | Anyone who builds                                                        |
| Does                       | Lets the app build, connect and measure in the running game | Flat, curved, slanted and triangle glass with the same frames and colors |
| Who needs it               | Only the host                                               | Everyone in the world, and the server                                    |
| Name that can never change | `BeltlineLink`, may still change                            | `ModularGlass` (free on 2027-01-01)                                      |
| State                      | Works for us in Creative and in a real save                 | Only a curved pane that the app places, without a build menu entry       |

Roads, lifts, pipes, beams and floor plates stay in Beltline Link. They place pieces of the game itself, or of Road Maker, so they add nothing new to a world.

## Order

Beltline Link goes first: it is nearly done, and app users have no easy way to get it today. The glass set follows once it looks right.

## Beltline Link before it can go out

1. **Move the curved glass out.** It is a new building, so friends without the mod would not see it properly. That breaks "only the host needs it". Worlds that already have our glass, like the beach factory, must keep it. The old piece therefore stays loadable but can't be built anymore, until those panes are replaced.
2. **Tighten the door to the game.** Written, not compiled yet. Only this exact computer is accepted as the sender now, and the key never ends up in the game's log.
3. **Test with a second player.** Building, paying and giving items have only been tried alone. We also test that a friend without the mod can join.
4. **Say what it can't do.** It works through the host's own character, so not on a dedicated server. We package it for Windows only, and check that ficsit.app accepts that.
5. **Set the version to 1.0.0**, and update the game and SML versions it asks for. ficsit.app advises against starting with 0.
6. **Point the app to SMM** when the mod is missing.
7. **Fill the mod page.** The text is ready in [mod-page-beltline-link.md](mod-page-beltline-link.md). It still needs pictures from the game.

## Glass set before it can go out

1. **The look is chosen:** Grid, with a black frame and smoke glass as the standard. The source for the flat and curved pane is in `mod-glass/`, not compiled or tried yet.
2. Make the first set: flat pane, curved pane, slanted pane, and triangles for both sides. More designs come later.
3. Make them buildable by hand, with a build menu entry, icon, cost and unlock. For curves, the player also picks a radius and an angle.
4. Make the colors follow the game's own paint tool: first color for the frame, second for the glass.
5. Test placing, painting, removing, saving and loading, alone and with two players.
6. Package for Windows, Windows server and Linux server.
7. Replace the glass on the beach factory.

Ada's Aesthetic Assets already has slanted walls and glass roofs. Connected & Tinted Glass (new, December 2026) colors the game's own glass and hides the frame lines between panes, but adds no pieces. We did not find real curved panes or bar designs, so that is what sets ours apart. We copy nothing from either.

## What ficsit.app asks for

- **AI use must be stated** on the page: the code, and any text, icons or pictures made with AI. For us that is most of it, so we say so plainly.
- **Network use must be stated.** Beltline Link opens a door for other programs on the same computer. It sends nothing to the internet.
- No features behind payment, and no intrusive ads.
- Mods with code get an automatic check, usually 1 to 3 minutes.
- Beltline Link is based on Satisfactory MCP Server by ksooad (MIT). The license goes along and the page credits them.

## Who does what

Claude prepares the files, page texts, pictures from the game and disclosures, and tests what can be tested alone.

Only Darrell can sign in to ficsit.app, create the pages, upload the files, and play the two-player test with a friend.

## Sources

- [Releasing a mod](https://docs.ficsit.app/satisfactory-modding/latest/Development/BeginnersGuide/ReleaseMod.html)
- [Uploading to ficsit.app](https://docs.ficsit.app/satisfactory-modding/latest/UploadToSMR.html)
- [Content policy](https://ficsit.app/content-policy)
