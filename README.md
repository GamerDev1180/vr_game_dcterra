# IT Troubleshooting VR Championship

A competitive multiplayer WebXR game about diagnosing and repairing real PC hardware, built for IT students.
Babylon.js + WebXR on the client, an authoritative Node.js / Socket.IO server, and one shared TypeScript
rule engine that both sides run.

> **Status: Phases 1–5 are done; Phase 6 (graphics & polish) is next.** Two players race to repair the same
> procedurally generated, provably solvable PC. Matches run on an authoritative server (private rooms with a
> code, quick match, ready/countdown, server round timer, validated completion times, winner, rematch,
> reconnect). You can also practise alone or free-build in the sandbox. You diagnose with real evidence (fans,
> Q-LEDs, beep codes, POST messages, UEFI setup, memory/storage tests, a PSU tester, visual inspection) and
> repair with your hands; the bench burn-in decides when a PC is truly repaired.

---

## Installation

Requirements: **Node.js 20+** (22 LTS recommended) and npm 10+.

```bash
npm install
```

## Development commands

| Command              | What it does                                                                     |
| -------------------- | -------------------------------------------------------------------------------- |
| `npm run dev`        | Client dev server on <http://localhost:5173> (local authority, no server needed) |
| `npm run dev:server` | Authoritative game server on `:3001` (tsx watch)                                 |
| `npm run build`      | Production build of client (`client/dist`) and server (`server/dist`)            |
| `npm test`           | Vitest: rules, simulation, server session and case-generator suites              |
| `npm run typecheck`  | `tsc` for shared, server and client                                              |
| `npm run lint`       | ESLint (typescript-eslint, flat config)                                          |
| `npm run format`     | Prettier                                                                         |
| `npm run check`      | typecheck + lint + test                                                          |

### Playing a match (1v1, 2v2)

1. Run `npm run dev:server` (game server on `:3001`) and `npm run dev` (client on `:5173`).
2. Open <http://localhost:5173>, enter a name and choose **Quick match** (pairs you with the next player
   who picks the same difficulty) or **Create private match** (you get a 6-letter room code; the other
   player enters it under **Join**, or opens `http://<host>:5173/?join=CODE`).
3. In the lobby the host (★) picks the difficulty, round time, format (1v1 / 2v2) and whether fix counts are
   shown. Everyone presses **Ready**; a 5-second countdown starts the round.
4. Both workstations get the **identical case**. The bar at the top (and the bench monitor in VR) shows the
   server-synchronised timer and the opponent's live status (inspecting, POST stopped, in setup, burn-in…). The
   opponent's bench shows their power LED and status, never their parts.
5. The first team whose PC **passes the burn-in** wins. Its time is the server's scheduled end of that
   burn-in. At the time limit, the team that fixed more problems wins. Then **Rematch** (new case) or **Leave**.

The client connects to the page host on port 3001; pass `?server=http://host:3001` to use another server.
Two browser tabs on one PC are enough to try a match (each tab is its own player).

### Practice and sandbox (URL parameters)

| URL                                                     | Mode                                                            |
| ------------------------------------------------------- | --------------------------------------------------------------- |
| `/`                                                     | Main menu                                                       |
| `/?difficulty=beginner\|intermediate\|advanced\|expert` | Practice case (random seed, local authority, report at the end) |
| `/?difficulty=advanced&seed=abc123`                     | Replay one exact case (same seed + difficulty = identical case) |
| `/?mode=sandbox`                                        | Free build: every part loose on the bench                       |
| `…&server=http://localhost:3001`                        | Practice with the server as authority                           |

**Docker (server):**

```bash
docker compose up --build        # or: docker build -f server/Dockerfile -t itvr-server .
```

Set `CORS_ORIGIN` to the client origin(s), comma-separated.

---

## How to play

1. Read the **work order** (top-left on desktop, on the bench monitor while the PC is off): the customer's
   complaint and what they ordered. The complaint is derived from what the broken PC actually does.
2. Power on and **observe**: is the board standby LED lit? Do the fans spin? Which Q-LED stays on? What
   do the beeps and the screen say? Press **DEL** to get into UEFI setup if there is a picture.
3. **Inspect** up close (a stick that is not latched sits visibly raised), use the bench tools, and repair:
   reseat (remove + install), swap parts with the spares on the bench, move leads, apply thermal paste,
   clear CMOS, change setup settings.
4. Power on again. If POST is clean the OS loads and the **burn-in** runs: capacity, memory speed and
   channels, PCIe link, storage, memory stress and CPU load. It stops at the first crash, so it never lists
   every remaining problem. When everything passes the repair is verified and the **round report** explains
   every fault, its evidence and the correct troubleshooting method.

## Desktop controls (development mode, no headset needed)

Click the 3D view once so it has keyboard focus.

| Input                      | Action                                                                      |
| -------------------------- | --------------------------------------------------------------------------- |
| Left click                 | Pick up · install into the highlighted slot · drop · press buttons/switches |
| Right drag                 | Look around                                                                 |
| W A S D, Space / C         | Move, up / down                                                             |
| Mouse wheel                | Hold distance (or move forward when empty-handed)                           |
| Q / E, R / F               | Rotate / tilt the held part to inspect it                                   |
| Esc                        | Put the held part back (with nothing held: setup Exit page)                 |
| DEL · F1                   | During POST: enter setup · continue after a warning                         |
| Arrows · Enter · F10 · Esc | In setup: page/row · change value or run test · save & exit · exit page     |
| H                          | Controls help                                                               |

The same keys exist on the **bench keyboard** in front of the monitor (click / trigger them in VR).
Other bench tools: the **PSU tester** (unplug the 24-pin from the board first, then press TEST), the
**thermal paste syringe** (CPU installed, cooler off) and the blue **CLR_CMOS jumper** next to the CMOS
battery (PC off, side panel removed).

## VR setup

1. Use a WebXR browser: Meta Quest Browser, or Chrome/Edge on PC with a Quest Link/Air Link, SteamVR or WMR headset.
2. WebXR needs a **secure context**. `localhost` counts, but a headset on your LAN does not. Use one of:
   - Quest over USB: `adb reverse tcp:5173 tcp:5173` (and `tcp:3001` for the server), then open `http://localhost:5173` in the Quest browser.
   - Or serve HTTPS: add `@vitejs/plugin-basic-ssl` to `client/vite.config.ts` and open `https://<pc-ip>:5173`.
3. Click the headset button in the bottom-right corner.

| VR input           | Action                                                                |
| ------------------ | --------------------------------------------------------------------- |
| Grip (either hand) | Grab / release a part. Hand-to-hand transfer works.                   |
| Trigger + ray      | Side panel, PSU switch, power button, bench keyboard, tools, CLR_CMOS |
| Thumbstick         | Teleport (forward) · snap turn (left/right)                           |

Haptics: a light tick when your hand is near a part, a short pulse on a compatible slot, a strong buzz on
an incompatible slot or a rejected install, and a firm click on snap.

---

## Project architecture

```
shared/   Pure TypeScript game rules — no rendering, no I/O. Runs on client AND server.
  src/types/hardware.ts        Components, slots, connectors (incl. fan/front-panel headers, hosted leads)
  src/hardware/catalog.ts      Part catalog + variants (RAM kits, GPUs, SSDs), standard PC, sandbox bench
  src/hardware/build-state.ts  Public physical state: occupancy, partial seating, switches
  src/hardware/compatibility.ts  canInstall / canRemove / physicalFit, every rejection has a reason
  src/hardware/apply-action.ts   Physical reducer (install/remove/switches)
  src/workstation/             The simulation
    state.ts       Workstation = build (public) + runtime (public) + hidden (server only) + rules
                   toPlayerView(): the only thing a client ever receives
    bios.ts        UEFI settings model and option table (validated server-side, rendered client-side)
    memory.ts      Detection, channels, training, speed/voltage stability
    thermal.ts     Cooling quality → temperature curve, thermal trip
    post.ts        POST stages, Q-LEDs, beeps, warnings, boot device selection, OS burn-in
    diagnostics.ts BIOS view (hardware monitor), timed memory & storage tests, PSU tester
    reducer.ts     applyWorkstationAction(ws, action, now) + tick(): the single authoritative transition
  src/faults/                  Fault system
    types.ts       FaultTemplate: variants, difficulty, weight, conflicts, apply, isResolved,
                   declarative repair goals, symptoms/evidence/explanation/method, scoring
    templates/     power-cables, memory, cooling-gpu-storage (20 templates, ~50 variants)
    registry.ts    The list the generator draws from — adding a fault = one template + one line here
  src/cases/
    rng.ts         Seeded PRNG (mulberry32), forkable streams
    planner.ts     Turns repair goals into real player actions and runs them through the reducer
    generator.ts   Procedural case generator: difficulty rules, weighted + anti-repetition selection,
                   conflict rules, spares, work order, and validation (see below)
    report.ts      Post-round report and score
  src/protocol/                Actions (+ runtime validation of untrusted input), Socket.IO events,
                               match protocol (settings, snapshots, progress, results)

server/   Authoritative server
  src/network/socket-server.ts        Socket.IO: hello/resume, matchmaking events, practice/sandbox,
                                      actions routed to the player's match or practice session
  src/matchmaking/match-manager.ts    Player identities (public id + secret resume token), private room
                                      codes, quick match by difficulty
  src/matches/match.ts                Match state machine: lobby → countdown → running → finished;
                                      teams, ready, round timer, completion, ranking/winner, disconnect
                                      grace + forfeit, reconnect, rematch, anti-repetition history
  src/game-state/workstation-session.ts  One trusted Workstation (with hidden faults) per team;
                                      shape-checks, rate-limits, applies actions; ticks server-clocked events
  src/case-generator/create-case.ts   CSPRNG seeds → shared generator

client/   Babylon.js + WebXR
  src/hardware/     Board layout, models (case, PSU, board, CPU, RAM, GPU, cooler, NVMe, cables + fan /
                    front-panel plugs, bench keyboard, PSU tester, paste syringe), PcRig (anchors, snap zones,
                    hosted leads, partial seating, standby LED, paste layer, click targets)
  src/interaction/  InteractionController (device-independent), DesktopInput
  src/xr/           WebXR session, controllers, grip grab, haptics
  src/multiplayer/  Authority: LocalAuthority (practice) / NetworkAuthority (server; one per match round),
                    MatchClient (socket, resume token, server clock offset, match events)
  src/gameplay/     Round (one case: rig + POST presentation + setup UI; disposed between rounds),
                    PowerSequence (fans, Q-LEDs, beeps, POST, OS, burn-in, BSOD), FirmwareUI (UEFI setup)
  src/ui/           Diegetic monitor (POST / setup / burn-in / ticket / match timer), HTML HUD (work order,
                    report, settings), MenuUI (main menu, lobby, countdown, match bar, results)

tools/case-generator-tests/   Generator test suite (thousands of cases)
tools/blender/               Asset export rules
```

### The authority rule

The client never changes game state and never sees hidden state. Every interaction is an
`InteractionAction` (`install`, `remove`, `set-psu-switch`, `set-side-panel`, `press-power`, `post-key`,
`bios-set`, `bios-exit`, `bios-refresh`, `run-diagnostic`, `apply-thermal-paste`, `clear-cmos`, `psu-test`).
The authority runs `applyWorkstationAction` and returns a `PlayerView` plus per-action output (POST result,
BIOS view, PSU readings). There is no "I repaired it" action: the authority marks the PC repaired when its
own burn-in passes, and the completion time is the server's scheduled end of that burn-in.

- **NetworkAuthority**: the server holds the `Workstation` with hidden faults. Competitive play always uses this.
- **LocalAuthority**: the same reducer runs in the browser for practice and offline development.

### Competitive rules (server-side)

- **Fair cases:** one case per round, generated once with a server CSPRNG seed and cloned for every team.
  Each team's `WorkstationSession` is independent. Teammates in 2v2 share one workstation.
- **Server clock only:** the countdown, round timer, thermal trips, timed tests and burn-in all run on the
  server's clock (`Match.tick()`). A team finishes when its own burn-in passes. Its completion time is the
  scheduled burn-in end minus the round start, so client speed hacks change nothing.
- **Winner:** the first team to finish wins (equal validated times are a draw). At the time limit, teams rank by
  problems fixed, then score. Forfeits rank last.
- **Disconnects:** a player keeps their seat for 30 s (configurable). The client stores a resume token in
  sessionStorage and reconnects automatically, even across a page reload. A team with nobody back in time
  forfeits; leaving mid-round forfeits at once. In the lobby a vanished player loses their seat.
- **Information:** snapshots carry only public progress (phase, power, boot count, and a fixed/total count when
  the host allows it). Faults, health and CMOS contents never leave the server; the per-team round report is
  sent only after the round.
- **Rematch:** every connected player votes. The next round uses a new seed and the match's fault history
  (anti-repetition).

### Fault system and procedural cases

A **fault template** declares its variants for the current hardware (which stick, which cable, which
MT/s…), each with a difficulty tier and rarity weight, what it touches (for conflict detection), how it
breaks the assembled PC, how to tell it is resolved, its known repair as **declarative goals**
(`install`, `remove`, `reseat`, `paste`, `clear-cmos`, `bios`, `psu`), and the educational text.

`generateCase({ seed, difficulty, history })`:

1. Picks a hardware variant (RAM kit, GPU, SSD) from the seed.
2. Chooses faults by weighted selection: the required number of hard faults first, then fill-ups.
   Weights are shared within a template (so a template with eight MT/s values isn't eight times as likely), rare
   faults are rarer, and **recently seen** templates and variants are strongly down-weighted (anti-repetition).
   Touch/group conflicts prevent impossible or overlapping combinations.
3. Adds the spare parts the faults need, applies the faults and validates the case. It retries with a
   derived seed if any check fails:
   - every fault actually has an effect;
   - powering on unrepaired does **not** pass;
   - the combined repair, executed by the **planner through the real reducer**, passes the burn-in and
     resolves every fault;
   - no fault is silent: skipping one fault's repair never yields a passing PC while that fault remains.
4. Derives the customer complaint from what the broken PC actually does.

| Difficulty   | Faults | Tiers                           | Tools                       |
| ------------ | ------ | ------------------------------- | --------------------------- |
| Beginner     | 1      | beginner                        | all                         |
| Intermediate | 2–3    | ≤ intermediate, ≥1 intermediate | all                         |
| Advanced     | 3–5    | ≤ advanced, ≥1 advanced         | all                         |
| Expert       | 4–5    | any, ≥2 advanced-or-expert      | no Q-LEDs, no memory tester |

Same seed + difficulty ⇒ byte-identical case, which is how both players in a match will get the same repair.

**Current fault catalogue:** PSU switch off · cables unplugged (24-pin, EPS, PCIe, cooler fan, front panel)
· partially seated parts (RAM, GPU, NVMe, cables, cooler mount, fan lead, front panel) · RAM in wrong slots
(single channel) · dead RAM · unstable RAM · missing RAM · EXPO profile off · failed memory overclock (needs
CLR_CMOS) · DRAM under-volted · no thermal paste · cooler fan on SYS_FAN · cooler missing (thermal trip) ·
GPU in the x4 slot · dead GPU · dead SSD · SSD with media errors · SSD missing · drive missing from boot order
· Legacy/CSM boot mode.

### Interaction design

- Each slot has an **anchor** (where the part's origin seats) and an invisible **snap zone**.
- Desktop picks zones along the mouse ray. VR picks the nearest anchor within 7 cm of the held part.
- A compatible zone shows a green preview; an incompatible one turns red with the exact reason.
- Physical constraints come from the rules: DDR4 keying, socket mismatch, a cooler needs a CPU, a CPU under
  a cooler can't come out, GPU power only exists on an installed GPU, the cooler fan lead can only reach a
  header while the cooler is mounted and the cooler can't be lifted while its lead is plugged in.
- Partially seated parts are rendered raised/tilted, so they can be found by inspection. Reseating them
  (remove + install) fixes them.
- Cables are drawn as updatable Bézier tubes from their origin (PSU, case front I/O or the cooler) and
  spring back to it when released.

### Performance choices

- Every part is one merged multi-material mesh (one draw call, one pick target); only moving or
  re-coloured pieces (fan rotors, LEDs, side panel, keys, LCD) stay separate.
- Static environment meshes are merged and frozen; materials are frozen after setup.
- Picking only happens explicitly, with predicates. Per-frame paths reuse vectors and matrices.
- Reflections come from a probe rendered once; one directional shadow light.
- The simulation is cheap: generating and fully validating a case takes well under a millisecond.
- Known item: the client bundle imports the full `@babylonjs/core` index (~6.7 MB, 1.4 MB gzipped).
  Deep imports or `manualChunks` should roughly halve it (Phase 6).

## Asset requirements

The game runs with **procedural models**: real proportions, PBR materials and generated normal maps
(PCB traces, brushed aluminium, braided sleeving). The silkscreen labels (`DDR5_A2`, `PCIEX16_1`,
`ATX_PWR`, `CPU_PWR1`, Q-LED names) match the slot ids the rules use. The production art path is
Blender → GLB:

- Rules for origins, axes, units, triangle budgets and texture sizes are in `tools/blender/README.md`.
- Register a model in `client/public/models/manifest.json`. It replaces the procedural part automatically.
- Brands in the game are fictional (Vortex, Arion, Kestrel, Nova, FrostPeak, Voltis, Swiftbyte). Only use
  models you made or ones whose licence allows redistribution.

Audio is synthesised with WebAudio (clicks, latches, beep codes, fan noise that follows RPM, a room tone
from the server rack). Recorded samples can replace any of these sounds later.

---

## Current implementation status

| Area                                                                                                                                                                                                                                     | Status                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Monorepo, TS strict, ESLint, Prettier, Vitest, Vite, Docker                                                                                                                                                                              | ✅ (Docker image not yet built and run; see Notes)                       |
| Repair lab, two identical workbenches, lighting, reflections, shadows                                                                                                                                                                    | ✅                                                                       |
| Procedural hardware models incl. fan/front-panel plugs, bench keyboard, PSU tester, paste syringe                                                                                                                                        | ✅ procedural · Blender GLBs pending                                     |
| Desktop mode and WebXR (teleport, snap turn, grip grab, trigger, haptics)                                                                                                                                                                | ✅ desktop verified in browser · **VR not yet tested on a real headset** |
| Phase 3: hidden hardware state, POST/thermal/memory/boot simulation, UEFI setup, tests, PSU tester, paste, CLR_CMOS, burn-in                                                                                                             | ✅                                                                       |
| Phase 4: 20 fault templates, seeded generator, difficulty rules, conflicts, spares, anti-repetition, work orders, report                                                                                                                 | ✅                                                                       |
| Phase 5: main menu, private rooms (code / invite link), quick match, lobby + host settings, ready, countdown, server timer, opponent status, validated winner, results + report, rematch, disconnect grace / forfeit / resume, 2v2 teams | ✅ verified with two browser tabs                                        |
| Tests: 88 (rules, simulation, generator suite with 6,000 cases + fuzzing, sessions, match state machine, Socket.IO end-to-end match)                                                                                                     | ✅                                                                       |
| Phase 6–7: art pass, audio/haptics polish, guided practice/tutorials, multimeter, PSU/OS-recovery faults, VR menus                                                                                                                       | ⏳                                                                       |

### Notes

- The server image (`server/Dockerfile`) hasn't been built and run yet. The development environment had
  no Docker daemon. Run `docker compose up --build` once to confirm it works.
- WebXR code paths use the standard Babylon `WebXRDefaultExperience` APIs, but the grab radius, snap
  radius and haptic strengths need tuning on a headset.
- In the browser console in dev mode, `window.itvr` exposes `{ scene, rig, ic, authority, power, firmware }`
  for debugging. In local practice mode, `itvr.authority.generated.faults` reveals the case: handy for
  development, and the reason competitive play must use the server authority.
- Menus and the lobby are HTML (as specified for non-VR UI). In a headset you can play a running match
  (timer and opponent status are on the bench monitor), but joining one still needs the desktop menu.
  In-VR menus are planned with the polish phase.
- Match state lives in server memory: restarting the server ends running matches.
- The server's 2v2 support is covered by tests; the 2v2 flow has not been played with four real clients.
- The bench multimeter is still a prop.
