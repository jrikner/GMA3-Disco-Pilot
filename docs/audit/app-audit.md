# Application audit

**STOP after Stage 1. Three console safety blockers prevent Stage 2.** A strobe can outlive the permission or test that started it. Build can issue an overwrite without evidence that the slot is empty.

Reviewed the branch at `d6cdd690`. Baseline npm test and Vite build both exited 0. All 260 Node tests and the three offline detection scripts passed. No player, console, sound playback or packaged runtime was used.

## Scope and evidence

A repository-wide static scan covered Electron, renderer, wizard, fixtures, styles, scripts, tests, verification records, docs, glossary and build settings. Manual tracing concentrated on the paths below. This was not a manual line-by-line review of every file. References use repository-relative filenames and line numbers. **Ran** means an external Node harness imported the actual modules with synthetic data, fake time or a recording sink. **Reasoned** means source inspection. Physical outcomes remain unverified.

Compared with PRs #126 and #127 and the open issue list. Existing limitations include blocked blackout with a closed gate, default speed master ambiguity, detection accuracy, limited resume evidence, physical output, signing, eval and the handwritten verification evidence. These are excluded from the counts. The new gate finding concerns an already started effect whose end is discarded.

## 1. Correctness

- **Major C1 · src/audio/genreDetector.js:738–771,795–797,860–861 · Reasoned.** Stop clears the callback and resets state while prediction can still be awaiting a result. A new Start installs another callback. The old completion can report through it, advance hysteresis or release the new run's busy flag. Capture a generation before prediction and check it on success, failure and finally. Test by resolving the previous prediction after restart.
- **Major C2 · src/dashboard/Dashboard.jsx:271–285 and src/wizard/BuildShow.jsx:62–72 · Reasoned.** A read starts on one connection but records trust against whichever connection is current when it resolves. A changed destination can inherit approval. Capture connection ID and endpoint before awaiting, discard a mismatch and require a new read. Apply the same check between Build parts.
- **Minor C3 · electron/preload.cjs:13–16 · Reasoned.** Unsubscribing one microphone observer removes every observer on that channel. A second consumer loses permission changes. Remove only the wrapper registered by that subscription, as OSC does.

## 2. Operator console safety

- **Blocker S1 · src/dashboard/Dashboard.jsx:292–295, src/engine/lightingEngine.js:190–208,625–633 and src/ma3/sendGate.js:146–157 · Ran.** With only Send anyway authorising a layered drop, the real queue and gate delivered strobe On. Revoking permission after 700 ms and advancing 30 seconds blocked one command. The recorder saw no strobe Off even after Stop. Engine active state was false. It clears state before delivery. Retain the original checked destination and active effects, finish their Off commands through the queue before revoking permission, and flag unresolved cleanup on transport failure. Never grant a general bypass or redirect cleanup on reconnect.
- **Blocker S2 · src/dashboard/ConsolePanel.jsx:24–31,80 and src/engine/lightingEngine.js:890–897 · Ran for command and engine, reasoned for click.** The layered Strobe on Test uses a plain queued command. With the gate open, the generated Test sent On once. After 30 seconds and Stop, the engine still considered the effect inactive and sent no Off. A separate Off row needs manual intervention. Disable standalone On tests for strobe and hit until the engine can own a bounded test with cleanup on close, Stop and blackout.
- **Blocker S3 · src/ma3/importShow.js:13–26,117–121, src/ma3/clobber.js:151–163 and src/ma3/buildParts.js:245–272 · Ran.** A one-piece reply containing an empty JSON object parsed successfully. With no range or occupancy, the default range and empty set let a sequence-only script pass buildGate. A second identical read and simulated Preview confirmations sent all three commands including Store with overwrite to the recorder. Only post-write verification failed. Require an explicit valid range, occupancy, Preview state and consistent object records for each relevant pool on every read. Assert zero commands on incomplete data. No claim that normal reader output omits these fields.
- **Major S4 · src/ma3/liveLayout.js:315–343,462–481 and src/wizard/BuildShow.jsx:147–166,400–410 · Ran generator, reasoned effects.** Install promises free slots but emits file writes in truncating mode and deletion of a matching plugin before import. Rebuild removes matching layout, macro and appearance names before allocation. A name collision or failed replacement can destroy unrelated or working content. Preflight files and object identities, refuse ambiguous matches and stage replacement before removal. Explicit removal also needs that identity check.
- **Major S5 · src/engine/show.js:11–26, src/osc/sendQueue.js:53–77 and src/ma3/sendGate.js:136–141 · Reasoned.** A pending command carries neither plan nor connection. If targets change before drain, a command for a former slot can be classified as free against the new set. Bind queued work to a connection and plan generation, cancel stale work, and settle active effects before switching.

## 3. Detection

- **Minor D1 · src/audio/genreHeuristics.js:72–78 · Ran.** Seventeen matching frames, a hundred silent frames and one matching frame triggered the eighteen-frame fallback. Silent frames retain the candidate. Reset the streak on silence and test interrupted runs.
- **Minor D2 · src/engine/songChange.js:22–33,52–59 · Ran.** After a baseline of 120, a jump to 140 at 100 ms, silent frames at 200 and 3000 ms, then 140 at 4150 ms triggered a tempo change. Silence contributed to the four-second hold without meeting the silence threshold. Reset or pause the jump clock on silence. Test both sides of the silence threshold.

The tracker supplies rounded tempo and confidence. The section detector folds tempo into a narrower range for its bar duration (src/audio/sectionDetector.js:84–85). Drop confirmation, build strength and the independent quiet path need separate regression cases. Synthetic passes do not extend the real-music evidence in #127. No thresholds were changed.

## 4. Looks and Build

- **Major L1 · src/ma3/clobber.js:78–87, src/ma3/buildParts.js:251–264 and src/ma3/luaExport.js:86–93 · Ran.** Preview On, one EditRecipe and Preview Off passed script validation and produced Lua with one toggle. Recovery counts toggles only on interrupted sends. A successful odd script can leave the mode inverted. Reject unmatched toggles per executable part and export. Verify exit mode where available.
- **Major L2 · src/ma3/luaExport.js:86–94 · Reasoned.** Once Preview starts, exported Lua ignores subsequent command results and prints its count even if a preset store failed and recipes reference it. Stop on the first failure, clean up modes and report the failed step. Require read-back before declaring completion.

The fixed cue path remains selectable at src/wizard/BuildShow.jsx:241–245. Its action list and layered list both feed listActions. Removing it as dead code would break existing setups. Part assembly repeats referenced definitions, and resume filters segments before assembly (src/ma3/buildParts.js:124–148,238–244). Normal removal rechecks the generated list immediately before execution (src/ma3/clobber.js:263–285). S4 covers the separate layout path.

## 5. Electron and security

- **Major E1 · electron/main.cjs:281–318,348–405 and electron/preload.cjs:3–31 · Reasoned.** The bridge exposes raw transport and file operations. IPC handlers do not apply the permission handler's caller checks. A renderer able to invoke the bridge can issue transport requests outside the renderer queue. Validate the main frame and exact app origin per request, restrict navigation and enforce command authority in main. No hostile renderer was tested.
- **Major E2 · electron/main.cjs:33–76,405–410 · Reasoned.** Arbitrary JSON requests follow redirects and buffer the complete response. An oversized reply can exhaust main-process memory. Restrict destinations to required services at each hop, cap bytes and total time, and handle aborted responses.
- **Minor E3 · electron/main.cjs:378–394 · Reasoned.** Sanitising and truncating profile keys maps distinct inputs to one file. A later save silently replaces the earlier one. Reject ambiguous keys or use stable unique IDs and confirm replacement.

Context isolation is enabled. The packaged CSP keeps the documented eval exception (electron/csp.cjs:10–20). The save dialog mediates exports. Vite emitted models and test audio. The builder includes dist and Electron and declares a test-audio exclusion (package.json:67–70). Archive contents and packaged permissions were not verified.

## 6. Tests

- **Major T1 · tests/liveLayout.test.mjs:83–86 and verify/ledger.tsv:9–15,39 · Reasoned.** Source substring assertions survive an additional unconditional delete elsewhere. The ledger waives the UI and layout glue. Add a fake pool with unrelated objects, failed imports and duplicate names. Assert the complete mutation list, including no writes on refusal.
- **Minor T2 · tests/oscReceive.test.mjs:28–41 · Reasoned.** The packet test releases its temporary port before rebinding and waits for a message without a deadline. Port contention or a lost message can fail or stall CI. Bind once where possible, bound the wait and close sockets in test cleanup.

The suite asserts engine timer behavior and gate decisions independently. S1 and S2 passed through those modules together despite a green baseline. Preserve both reproductions in future integration tests. The Node runner took roughly ten seconds locally. The remaining synthetic scripts run serially. No repeated-run flake rate was measured.

## 7. Structure and readability

- **Minor R1 · src/engine/lightingEngine.js:759–786 (945 lines), src/ma3/showPlan.js:1 (800 lines) · Reasoned.** Two branches compute phrase eligibility and hold time independently. Adding beat-in-bar to one would leave the other on audio timing. Extract one decision function with tests for both layouts. Keep plan generation and legacy selection intact.
- **Minor R2 · src/audio/genreDetector.js:706–771 (882 lines) and src/dashboard/Dashboard.jsx:88–137,257–295 (699 lines) · Reasoned.** Async ownership spans model state, callbacks and UI lifecycle. C1 and C2 each require reasoning across starts and stops. Isolate per-run inference state and the connection-bound verification operation when fixing those races.

## 8. Performance

- **Minor P1 · src/dashboard/Dashboard.jsx:64,303 and src/ma3/sendGate.js:120–133 · Reasoned.** Each meter update rerenders the store subscriber and rescans up to 200 log records even when unchanged. Subscribe to a log revision and derive the visible rows only on changes. Profile before broader rendering work.
- **Minor P2 · src/osc/sendQueue.js:34–77 · Reasoned.** Commands with no replacement key accumulate without a bound when production exceeds drain. A six-hour overload could delay control changes. Track oldest age and depth, bound nonessential work and regenerate a full layout snapshot after discarding deltas. Sustained overload was not demonstrated.

History and command logs are bounded (src/store/appState.js:104 and src/osc/client.js:34–35). The layout hook clears timers and unsubscribes (src/dashboard/useLiveLayout.js:83–87). No long-run memory or IPC measurements were made.

## 9. User experience

- **Major U1 · src/dashboard/Dashboard.jsx:507,662 · Reasoned.** Effect indicators combine desired state and gate permission. S1 makes the active indication disappear exactly when cleanup was blocked. Show pending or unconfirmed Off prominently until resolved. Separate local command state from confirmed output.
- **Minor U2 · src/wizard/BuildShow.jsx:374 and src/ma3/clobber.js:161–165 · Reasoned.** A passing check says numbers are free even when rebuilding labelled objects. Distinguish empty slots from replacements and list affected objects before sending.

## 10. DJ link readiness

- **Major J1 · src/dashboard/useAudioPipeline.js:98–128, src/dashboard/frameStep.js:5–14 and src/engine/lightingEngine.js:684–725 · Reasoned.** Replacing frame tempo before frameStep also changes genre fallback, median tempo, song changes and section timing. Silence returns before tempo processing. Keep the original frame for audio decisions and the quiet rule, and resolve live tempo separately for display and timing. First add an audio-only identity test and a synthetic pitch jump that leaves song and section decisions unchanged.
- **Minor J2 · docs/pro-dj-link-handoff.md:39–44, src/engine/show.js:7–26 · Reasoned.** The handoff locates the gate in the dashboard. The implementation is src/ma3/sendGate.js and runs at queue drain. Correct that reference before integration. Keep the existing output route.

The frame exists at src/audio/bpmDetector.js:400–425. The actual call is inside useAudioPipeline, before the engine's single onFrame at line 672. The injectable section factory is at lines 108 and 724. There is no independent engine bar counter to set. Both look branches use phrase timestamps and elapsed time. Count a received beat once across repeated frames and test the transition to beat one in both layouts. Preserve manual tempo and review the octave hold at lines 229–252. The preload subscription at electron/preload.cjs:8–12 and main receiver at electron/main.cjs:326–353 are usable patterns. No DJ link module exists on this base.

After safety clearance, first cover and share the eligibility calculation in R1 and test the separate audio inputs in J1. No second engine loop is needed. No prerequisite or protocol edits were made.

## Improvement possibilities

Ranked by operator value relative to effort within each group. Estimates include focused regression tests.

### Worth doing before DJ link work

| Rank | Operator benefit | Size | Risk | Depends on |
|---|---|---|---|---|
| 1 | Disable unbounded flash and strobe tests | Hours | Low | S2 action IDs |
| 2 | Refuse incomplete occupancy reports before writes | Hours | Medium | S3 reader schema |
| 3 | End active effects before authority changes | Days | High | S1, S5 and a recording transport |
| 4 | Warn when cleanup remains uncertain | A day | Medium | Delivery state from rank 3 |
| 5 | Reject unmatched recipe toggles | Hours | Low | L1 part and export validators |
| 6 | Bind approvals to the connection read | A day | Medium | C2 connection generation |
| 7 | Keep audio decisions stable through source changes | A day | Medium | J1 and R1 tests |

### After

| Rank | Operator benefit | Size | Risk | Depends on |
|---|---|---|---|---|
| 8 | Preserve working layouts during replacement | Days | High | S4 inventory and T1 simulator |
| 9 | Report failed offline stores and exit modes | A day | Medium | L2 command results |
| 10 | Prevent stale genre changes after restart | A day | Low | C1 deferred prediction test |
| 11 | Avoid false changes across silence | Hours | Low | D1 and D2 interrupted inputs |
| 12 | Restrict privileged requests and oversized replies | Days | Medium | E1 and E2 caller inventory |
| 13 | Reduce meter-driven log work and surface backlog | A day | Low | P1 and P2 profiling |

## Proposed issues

- **Guarantee bounded effect tests and shutdown.** Cover Test, override withdrawal, Stop, blackout and destination changes together. Require a recorded Off on the original authorised target or a persistent cleanup warning.
- **Require complete console evidence before Build.** Validate the assembled reply before initial and repeated checks. Include missing occupancy, inconsistent ranges and incomplete pool records. Assert an empty command recorder for each refusal.
- **Protect layout and plugin replacement.** Inventory matching objects and existing files, refuse uncertain ownership and preserve the previous installation when import fails.
- **Validate recipe mode across Build and export.** Check toggle pairs per part, handle failed stores and verify exit state. Exercise successful and interrupted runs.
- **Scope asynchronous results to their originating session.** Test delayed console reads and genre predictions after reconnect or restart. Old results must leave the current session unchanged.
- **Separate tempo sources before integration.** Keep audio-only genre, song and section inputs stable while testing timed look changes across both layouts and fallback.
