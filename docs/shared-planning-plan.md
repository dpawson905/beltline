# Planning together

Darrell and a friend want to see the same map and plan on it together, also while they play. The friend's own AI should be able to build on Darrell's map, with Darrell's permission. Steps 1 and 2 are built. The rest is not.

## How it works for the two of them

1. Darrell presses **Plan together** and gets a code to send.
2. The friend enters the code in Beltline. Darrell sees who is asking and lets them in.
3. Both see Darrell's world, each other's mouse on the map, and the same plans, marks and squares. Changes show up at once.
4. When the friend wants something built, Darrell sees it on the map first and presses **Build** or **No**.

Darrell's Beltline is the host. It keeps the plans, so they are still there next time. The friend can only join while Darrell's Beltline is open. The game only has to run for building.

## What is shared

| Shared                                                                  | Never leaves Darrell's computer                                                      |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| The map of the world: machines, belts, floors, walls, how well they run | The save file itself                                                                 |
| Plans, marks, squares and notes                                         | The key to the running game                                                          |
| Names and mouse positions of who is in                                  | Inventories, what is in storage, the recipes you found, other worlds and other plans |

Each person's game pictures and detailed map stay on their own computer. The friend reads them from his own game.

## The grid

Squares of 800 by 800 m (100 foundations) with letters and numbers, like B4. Each square can have a name, a color, a note, and who builds there. It works on any world, so a brand-new one is not needed.

## Connecting the two computers

We use [iroh](https://docs.rs/crate/iroh/latest), a free library for Rust, which the desktop app is already written in. It tries these in order:

1. **UPnP**: the router opens a port by itself. It also tries the two similar ways some routers use instead.
2. **A direct connection without an open port**, which both sides set up at the same time.
3. **A relay**: a server in between passes everything on. This is the fallback when a router or provider blocks the rest.

All traffic is encrypted between the two computers, also through the relay. A relay can't read it, but it does see both internet addresses, when they connect and how much they send. The two players see each other's internet address too.

The library's free relays are meant for hobby use. They limit speed and promise nothing. That suits two friends. If many Beltline users start doing this, we need our own relay.

Opening a port is a change to the router, so Beltline says so before the first time. The port belongs to this one connection and is given back when Beltline closes.

### Keeping others out

- The code is long and random, works once and expires.
- A code alone is not enough. Darrell also has to let the person in.
- After that, Beltline recognizes the friend's computer. Darrell can remove it at any time.
- The game's own door stays closed to the internet. It only listens to Darrell's computer, as now.

## Building in Darrell's game

The friend never talks to the game. He sends a request, and Darrell's Beltline checks it and builds it with the same limits as now.

- **Ask me every time** is the standard.
- **Let him build in his own squares** is a choice for later, for one friend at a time.
- Darrell can stop everything with one button.

Two limits to know about:

- Building goes through Darrell's character, so it uses his materials.
- Rocks and ground are only right near a player. Whether it is enough that the friend stands there has to be tested.

## The friend's AI

His AI connects to **his own** Beltline on his own computer. It can read the shared map and make plans. A plan from an AI arrives like any other request, marked as made by AI, and Darrell decides. So the AI never gets a way into Darrell's computer.

Today's connection for AI programs only reads, and is not part of the installed app. It has to move into the app first.

## Steps

Each step is useful by itself and gets tried before the next.

1. **Grid and marks** on the World map, on one computer. Done on 2027-01-01.
2. **Connect two Beltlines**: code, letting someone in, and the friend sees the world. Built on 2027-01-01 and tried over the internet on one computer. The test between the two real computers is still open.
3. **Plan together**: marks, squares, plans and mouse positions, live for both.
4. **Build requests**: the friend asks, Darrell approves, and the game builds.
5. **The friend's AI** makes plans and requests through his own Beltline.

Step 2 is the uncertain one, so it starts with a small test between the two real computers before the rest is built on it. That test needs the Windows version, because the version we test with runs inside Linux on Windows, behind a network of its own that the router doesn't see.

## Not part of this

- **Playing without Darrell.** The world closes when he leaves. That needs a dedicated server, and our mods are not made for one.
- **Planning in a browser or on a phone.** Both need the installed app.
- **Large groups.** We build and test it for two, and don't block more.

## Sources

- [iroh 1.5.0, standard features](https://docs.rs/crate/iroh/1.5.0/features)
- [portmapper: UPnP, PCP and NAT-PMP](https://docs.rs/crate/portmapper/latest)
- [iroh's free relays](https://docs.iroh.computer/iroh-services/relays/public)
