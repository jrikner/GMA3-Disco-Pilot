# Disco Pilot · Engineering handoff

**Start here.** Read the [design direction plan](design-direction-plan.md) in full. Preserve the running product. Start with a deterministic comparison of the current show and an opt-in restraint policy. Deliver the ten rounds in order, keeping the application usable after each. This document is a handoff. No new design round has been implemented yet.

## 1. Protect the actual starting point

The checkout is an Electron, React and Vite application. The branch at handoff was `feat/dj-link`. HEAD was the **audit** commit `dd4a36bbd8174d2dd74c5b5de518e1eb8649c92c`. **The working application includes 43 tracked changes and 32 untracked files beyond that commit**, before adding these documents. A clean checkout of HEAD alone loses the Operator work. Later edits may be legitimate. Check them first.

1. Read the current user request and applicable AGENTS.md. Use the installed codebase-memory skill for structural exploration. Check index coverage for evidence paths and verify uncertain results in source.
2. Run `git status --short --branch`, `git rev-parse HEAD`, `git diff --stat HEAD`, `git diff --cached --stat` and `git ls-files --others --exclude-standard`. Inspect the current tree before touching it. Do not reset, clean, stash away or overwrite existing work. The private launch note contains a recovery manifest and instructions. If only the audit is present, recover the Operator delta first.
3. Read [operator guide](operator-guide.md), [layer ADR](adr/0001-looks-are-combined-from-layers.md), [DJ timing ADR](adr/0002-dj-network-is-a-second-source.md), [DJ handoff](pro-dj-link-handoff.md), [glossary](../GLOSSARY.md) and [historical audit](audit/app-audit.md). Treat the audit as historical evidence. Reproduce remaining issues against current code.
4. Record the baseline test results below. Keep failures distinct from regressions. Use the working no-prefix app as the behavioural reference. Preserve its bundle and profile. Keep test profiles, show captures, addresses, local paths and raw commands out of public commits.
5. Keep changes scoped to the current round. Use existing tooling and dependencies where practical. Respect existing verification files. Run npm test before commits. Keep unrelated work separate. The handoff does not authorize publishing, pushing, PRs or changing a live show.

## 2. What already works

| Area | Preserve |
|---|---|
| Connection | Empty default OSC prefix, /cmd, editable custom prefix, active vs draft destination, network route check, port diagnostics, token-correlated console replies and Preview checks |
| Live output | Rehearsal, separate Verify and ARM, no automatic re-arm, destination and show checks, expiring permission, priority shutdown, pending Off tracking, local recovery marker and manual acknowledgement |
| Build | Cue and layered layouts, Compact and Full libraries, planned ranges and duration, exclusive operations, read-back checks, local ownership inventory, reviewed replacements, bounded removal and layout protection |
| Music | Audio tempo, section and genre processing, passive DJ Link with stale fallback, manual tempo, existing energy presets, layer holds, fade lengths, repeat avoidance, quiet breakdown and effect timers |
| Operator | Named setup save and comparison, compact dashboard, command drafts, symbolic A/B audition, rolling meter and event review, feedback, output history and JSON export |
| Verification | Fake console, silent input, synthetic music, six-hour accelerated interruption test, real loopback read-only checks |

The last signed local build was in `release/operator-no-prefix/mac-arm64/Disco Pilot Operator.app`. Its renderer matched `dist/assets/index-WWeLF6vg.js` at handoff. The visible app version alone cannot distinguish builds. The local bundle was signed and verified, with notarization disabled. The Operator variants can share profile storage. Run one at a time and isolate tests.

### Evidence and boundaries

- The no-prefix revision passed **311 Node tests** and the offline output browser test. Earlier revisions passed the full npm suite, operator loopback, and the synthetic show workflow. Repeat them on the current baseline. Some browser tests deliberately exercise fallback. WebGL model inference, real DJ players, a physical console and a wall-clock soak remain open.
- Real grandMA3 onPC **2.5.1.1** answered the signed app on loopback, UDP **8000**, empty prefix, **/cmd**, normal reply port **9124**. The previously used gma3 prefix timed out. An older app had occupied the reply port. A socket opening proves no delivery.
- Two imports agreed on **123 groups, 47 colour presets and 178 position presets**. Ten suggested groups were applied only to an isolated test profile. The Build check reported free targets, zero verified removals and zero unverified replacements. The proposed plan was **10,138 commands, five parts, largest 3,471, estimated 13m 47s plus replies**. These figures describe one show and one selection.
- Dashboard verification correctly kept ARM disabled because sequence 910 did not match DP Colour. Free Build slots and absent playback objects are compatible observations. **No real Build, removal, layout install, live playback or physical output acceptance occurred.** Do not reuse the earlier read as permission or current evidence.

## 3. Source map and boundaries

| Responsibility | Read first |
|---|---|
| Audio and timing | `src/dashboard/useAudioPipeline.js`, `src/dashboard/frameStep.js`, `src/djlink/mergeFrame.js`, `src/djlink/liveDeck.js`, `electron/djLink.cjs` |
| Musical state | `src/engine/lightingEngine.js` — createLightingEngine, onFrame, currentSection, applyLayers, applySequences, triggerDrop, flashHit, watchStrobe, strobeDue and sendDark |
| Visual vocabulary | `src/engine/looks.js` — sectionState and effectCue. `src/engine/performance.js` — DEFAULT_PERFORMANCE, mergePerformance and shapeLayers |
| Output | `src/engine/show.js`, `src/engine/liveOutput.js`, `src/dashboard/useOutputControl.js`, `src/ma3/sendGate.js`, `src/osc/sendQueue.js`, `src/osc/heartbeat.js` and `src/osc/client.js` |
| Console objects | `src/ma3/showPlan.js`, `buildParts.js`, `buildInventory.js`, `clobber.js`, `importShow.js`, `reader.js`, `liveLayout.js` and `src/wizard/BuildShow.jsx` |
| Operator and persistence | `src/dashboard/Dashboard.jsx`, `OperatorTools.jsx`, `LookAudition.jsx`, `recorder.js`, `src/store/appState.js`, `compareSetups.js` and `src/Home.jsx` |

Keep the direction logic pure and independent of React, transport and wall-clock globals. Inputs should include the current intention, capability set, permissions for creative choices, musical evidence, operator choices, elapsed time and previous decision state. Return a proposed picture, reason and next state. Use the same result for audition, rehearsal and live evaluation. Keep emitted commands inside the existing output path. Never let a visualiser, preference model, new control or DJ listener transmit directly.

**Do not assume every design choice is expressible at runtime.** Map each change to existing built slots, cue numbers, roles and presets. If new programming is required, identify it in Design and defer activation until a verified Build. Keep the active plan pinned while editing. Respect the library actually built. A legitimate existing cue must not silently acquire a different meaning after a software update.

## 4. First assignment — restraint, end to end

### A. Capture the old behaviour

Use the injected clock and recorder patterns in `tests/musicEngine.test.mjs` and `tests/liveOutput.test.mjs`. Write a deterministic, console-free fixture covering a stable verse, rise, spurious transient, repeated detections, a confirmed drop, silence, recovery and a second genuine peak. Include simultaneous operator requests and a DJ-to-audio transition. Capture time, source, section, confidence, transition reason, selected layers, logical command actions and dispatched On/Off pairs. Control randomness. Keep synthetic data small.

Run both layered and cue paths with existing defaults. Compare the same seed twice. Preserve a compatibility path for older setups. The existing six-hour stress test deliberately exercises many strobes. Keep its original coverage and add a separate restraint scenario. Do not lower its assertions to accommodate quieter art direction.

### B. Implement one decision per musical event

Suggested files are `src/engine/restraint.js` and `tests/restraint.test.mjs`. These are proposals. Follow existing conventions.

- Start with a pure reducer returning allow, soften or hold, a stable reason, the dominant layer and updated counters. Track musical event identity separately from frame count. Use elapsed time for hard deadlines and musical time for phrasing. Do not reset cooldowns simply because the genre, source or song changed.
- Compare off, moderate and high restraint under the same trace. Start opt-in for existing setups. Expose candidate artistic thresholds as named parameters and document the choice. Never claim an artistic strobe setting establishes physical safety.
- Inspect **all entry points**. Confirmed and manual drops pass through triggerDrop. An unconfirmed strong onset can call flashHit independently. Layered strobe is derived from sectionState and applied repeatedly in applyLayers. The cue path uses applySequences. Repeated frames, resync, Freeze, unlock and changing a slider must not re-spend an event or restart a pulse.
- Suppress a disallowed start before generating a command. Preserve matching releases, timer-driven shutdown, blackout, disarm and recovery. Do not skip the whole frame when suppressing one layer. Do not advertise a suppressed drop as fired. Ensure reported state matches what was actually allowed.
- Keep manual White distinct from a timed hit. Define their interaction with Drop, mutes and blackout in tests. Manual controls remain deliberate and respect existing effect protections. Custom raw commands have unknown semantics. Do not promise to enforce fixture-level limits by parsing arbitrary text.
- Apply saved settings through the current session, draft and Apply model. Validate ranges, migrate missing values, show setup differences and reset correctly. Do not persist meter ticks, timers, live permissions or temporary decisions. Changing a live creative trim must not reconfigure the show unexpectedly.
- Show a short reason when a meaningful decision changes, such as “Holding the verse — drop uncertain” or “Accent skipped — recovering from peak”. Avoid per-frame logging. Add a rehearsal comparison with counts and durations. Existing timeline playback is a visual cursor over sampled data. It cannot reconstruct full engine input. Use deterministic fixtures for exact comparisons.

### C. Required first-round evidence

| Scenario | Pass condition |
|---|---|
| Existing setup, feature off | Same intended cue choices and command order as the captured baseline, with timing tolerance stated |
| False drop, repeated event, jitter | No budget spent twice, no accidental full-stage peak, no pulse extended by repeated frames |
| Confirmed peak with cooldown | One eligible response, subsequent suppression explained, eligibility restored at the boundary |
| Different frame rates and tempos | Same musical decisions for equivalent events. Include a tempo change during an active effect |
| Manual hit, White, Freeze, blackout and disarm | No stuck effect, no stale raise after shutdown, no suppressed Off, no automatic re-arm |
| Lost input, changed show, expired reply, failed Off | Existing disarm and recovery behaviour preserved. No cleanup redirected to another destination |
| Older profile, custom actions, missing layer, Compact library | Migration is deterministic. Unsupported targets never generated. Rehearsal generates zero console traffic |
| Repeated whole passage | Report automatic hits, strobe starts and total duration, hold length, layer changes, peak queue depth, oldest dispatch and unresolved effects for each setting |

The first deliverable should let the operator hear or review the same passage with restraint off and on, understand why a choice changed and revert immediately. Use muted synthetic tests by default. Schedule listening and visual acceptance with the designer separately.

## 5. Continue through the plan

Use the acceptance criteria in each [plan round](design-direction-plan.md). Finish vertical slices through engine, UI, persistence, rehearsal, tests and docs. Keep a working build after every slice.

| Round | Deliverable and main dependency |
|---|---|
| 2 | Versioned direction schema, preset catalogue, custom editor and motif recall. Reuse round 1's decision and reason model |
| 3 | Five trims, smoothing, effective-value indicators and reset. Verify precedence against locks, mutes and restraint |
| 4 | Group roles, optional stage map, capability matrix and composition resolver. Prove what the recipe compiler can express before extending it |
| 5 | Palette allocation, exclusions, wheel matching and continuity. Compare approved substitutions across rigs |
| 6 | Design, Perform and System workspaces. Keep one engine and one output owner across navigation. Dashboard unmount currently stops the engine, so address lifecycle before moving controls |
| 7 | Preflight, takeover, show lock, fallback, diagnostics and soak. Treat existing safety invariants as requirements in every earlier round |
| 8 | Phrase confidence, deck handover and night phases. Keep DJ Link passive and preserve audio-derived song and section behaviour |
| 9 | Reversible director cues, signature moments and opt-in learning. Export and reset preferences independently of the live session |
| 10 | Optional 3D rehearsal consuming read-only decisions. Prove the existing 2D and headless workflows remain usable |

If using parallel agents, assign separate ownership for pure musical decisions, stage and colour data, UI and accessibility, and independent verification. One integrator owns shared engine, session schema, output boundaries and merges. Agree on the fixture and data contract before parallel edits. Do not have multiple agents drive the console.

## 6. Verification and delivery

From the repository root, record versions and run the baseline. Use the installed Chromium headless shell for browser tests. If the variable is unset, locate it with the private launch note.

```sh
node --version
npm --version
git diff --check
npm test
npx vite build
npm run test:e2e:dashboard
npm run test:e2e:operator
npm run test:e2e:output
npm run test:e2e
node --expose-gc --test tests/musicEngine.test.mjs
```

- During iteration, run `node --test tests/engine.test.mjs tests/looks.test.mjs tests/musicEngine.test.mjs tests/liveOutput.test.mjs tests/sendGate.test.mjs tests/sendQueue.test.mjs` plus new tests. Add Build, layout and migration suites whenever those surfaces change.
- Browser tests need the current Vite build. Output and app tests use a fake desk. Operator tests use loopback DJ packets, so run those separately from any real DJ session. Full model inference is a separate check. Do not infer its success from tempo fallback. Keep audio muted in automated runs.
- **Exclude** `npm run test:e2e:import` from offline batches. It targets a real console and uses an older diagnostic sequence. Review it before any authorized run. Also keep real Build, removal, installation, arming and physical output outside routine verification.
- Test UI at 1024 × 700 and 1400 × 900. Capture rehearsal, uncertain timing, muted layers, locked controls, blackout and recovery. Check focus after modal close, held keys, no hidden warnings and no duplicate listeners after navigation.
- For long runs report duration, clock type, machine load, heap and RSS trends, command volume, p50/p95/max dispatch latency, Off latency, outstanding timers, interruptions and recovery. Report simulation, browser, packaged-app and physical evidence separately.
- For hardware commissioning, confirm the current target and authorization, protect the original show and use a disposable copy with physical output isolated. Start with read-only checks. Review the exact object diff and recovery procedure before writes. Stop on ambiguous ownership, missing read-back, Preview uncertainty, changed destination, failed cleanup or unexpected output. A UDP send cannot confirm darkness.
- Package each candidate separately. Verify signature and archive contents against tested assets. Retain the previous known-good app and record rollback steps. No silent replacement of an installed app or user profile.

### Leave this checkpoint after every round

```text
Round and exact source revision or local manifest
Working build and previous rollback candidate
What changed for the operator
Settings migration and compatibility
Decision trace and before/after metrics
Commands run, exit codes, failed cases and evidence paths
What was simulated, what touched hardware and what remains unverified
Known limitations and outstanding artistic decisions
Next smallest executable task with files and acceptance test
```

If only one task fits the next session, complete section 4A and the first tested allow/soften/hold path. Leave a reproducible comparison, not another speculative roadmap.
