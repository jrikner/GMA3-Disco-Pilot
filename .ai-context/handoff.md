# Handoff: verify and fix the grandMA3 console side with onPC

## Goal
GMA3 Disco Pilot must run a real gig on 2026-12-14. The app was rebuilt in a cloud session with no console available. Your job: run it against grandMA3 onPC on this machine, find every command the console rejects, and fix it. Nothing else is known to be broken.

## Where things are
- Repo `jrikner/GMA3-Disco-Pilot`, branch `claude/bold-tesla-83pyzc`, draft PR #86 (one commit). Work on that branch; push only there.
- Run: `npm install`, `npm run dev`. `DISCO_DEVTOOLS=1 npm run dev` opens DevTools.
- Checks: `npm test` (20 unit tests, tempo 38/38, drop detection). `npx vite build && npm run test:e2e` runs the whole app in Chromium with a fake microphone (set `E2E_CHROMIUM` if Playwright cannot find a browser).
- README has the gig-day checklist and hotkeys.

## How the app talks to the console (decided, do not redesign)
- All control is command-line text sent as one OSC string to `/<prefix>/cmd` (default `/gma3/cmd`, UDP 8000). No fader/key OSC addresses, no executors. Reason: the old code's addresses and generated Lua could not work on MA3, and the command line is the one documented, version-stable entry point.
- The app owns 7 sequences from `seqStart` (default 901): +0 Looks (cue = (genreIndex+1)*10 + variant 1–3), +1 Base (dimmers full), +2 circle, +3 pan, +4 tilt, +5 dimmer pulse, +6 Hit (drop flash). Looks hold colour only, so changing a look does not steal the dimmer phaser.
- Speed master 1 = beat, speed master 2 = beat/4 for movement: `Master 3.1 At BPM 125`.
- Every action is operator-overridable (dashboard → Console → Commands; `-` silences). This is the escape hatch if building fails: map existing sequences instead.
- The app pushes the build script over OSC itself (80 ms per line); Lua plugin export is optional.

## Files that matter
- `src/ma3/commands.js` — runtime command strings (`gotoCue`, `sequenceOn/Off`, `speedMasterBpm`, `groupRef`).
- `src/ma3/showPlan.js` — `buildShowPlan(session)` generates the ~380-line build script; `removalCommands`. **Most fixes will land here.**
- `src/ma3/luaExport.js` — Lua/XML plugin export.
- `src/engine/lightingEngine.js` — what is sent and when (pure; tests in `tests/engine.test.mjs`).
- `src/osc/client.js`, `electron/main.cjs` — transport. Verified: real Electron sends a correct OSC packet over UDP.
- `tests/ma3.test.mjs` asserts exact command strings; update it with any syntax change.

## Console verification — done on onPC 2.5.1.1 (see README "Verified on a console")
Fixes made: Goto is now `Goto Sequence S Cue N Fade T`; build sets `OffWhenOverridden` No and Hit priority High; `/NoConfirmation` spelled out; build warns that it overwrites the sequence block.
The list below is the original checklist, kept for reference.

## What to verify, in order of risk
Set up onPC: Menu → In & Out → OSC, add a line, Receive = Yes, Receive Command = Yes, port 8000, prefix `gma3`, Enable Input on. In the app use host `127.0.0.1`. Watch Command Line History / System Monitor.

1. Test message from the Console step: `Lua "Printf('...')"` (`TEST_COMMAND` in `src/wizard/ConsoleConnection.jsx`). If quoting fails, replace with something simpler.
2. Phaser building (riskiest, written from the manual only): `Step 2`, `At Relative ...`, `At Phase 0 Thru 360`, `Attribute "Pan" At SpeedMaster 1` / the speed-master assignment form.
3. Option spelling: `Store Sequence N Cue M /Overwrite`, `Delete Sequence N /NoConfirm`.
4. `ClearAll` vs `ClearSelection`, and group selection by name `Group "Movers"`.
5. Colour attribute names in RGB mode: `ColorRGB_R/G/B`. Preset mode (`colorMode: 'presets'`) avoids these.
6. Runtime: `Goto Cue 22 Sequence 901 Fade 1`, `On Sequence N`, `Off Sequence N`, `Master 3.1 At BPM x` (range 0–225). Confirmed in the manual, still unrun.
7. Behaviour on stage: does the Base + Looks + pulse layering look right, does `Off` on all sequences give a true blackout, does the Hit flash release.
8. Whether 80 ms per line is slow enough for the console to keep up with 380 lines.

Fix in `showPlan.js` / `commands.js`, re-run `npm test`, rebuild on onPC until the history is clean. The build script is also editable in the UI for one-off fixes.

## Not done / open
- **Genre model not installed or tested.** `essentia.upf.edu` was unreachable in the cloud. Run `npm run setup:models`, then the MAEST conversion (README sections 3–6). Without it the app falls back to tempo-based genre plus number keys 1–8; this is acceptable for the gig if time is short.
- macOS microphone permission and real audio input are untested (only Chromium's fake microphone).
- Cosmetic: label misalignment in the first row of the Build step.
- `help.malighting.com` was not reachable from the cloud; syntax came from search snippets of the manual. You can read it directly.

## Rejected
- OSC fader/key addresses and executor mapping: needs the operator to hand-map pages and was the source of the old breakage.
- Triplet tempo folding by default: caused 84→126 and 150→113 aliases; now opt-in.
- Auto drop-calibration that played test audio through the output: removed.

## Conventions
- Commit messages and PR text carry no model names. Do not skip or weaken tests to get green.
- After code changes run `graphify update .` if graphify is installed.
- The PR must stay honest about what was verified on a console; update its "Not verified" section once onPC passes.
