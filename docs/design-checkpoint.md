# Disco Pilot Design rehearsal checkpoint

Base commit `dd4a36bbd8174d2dd74c5b5de518e1eb8649c92c` on `feat/dj-link` plus the original Operator working tree. All 75 supplied manifest entries matched before edits. The working tree includes the original uncommitted changes. The local release folder holds the integrated candidate and evidence. No clean checkout of the base reproduces this build.

## Engineering rounds

| Round | Implemented and tested | Remaining scope |
|---|---|---|
| 1 | Opt-in restraint, named thresholds, decision reasons, hit, strobe and White tracking, seeded comparison for both layouts | Review the thresholds and look quality with the designer. Arbitrary command semantics remain unknown |
| 2 | Nine directions and a versioned custom editor with named motifs, duplication, recall and reset | Recurrence follows the chosen motif. No independent audio fingerprint matching |
| 3 | Five trims, bounded level steps, deferred structural changes and reset. Existing layer locks and mutes take precedence | Movement controls size, contrast controls dimmer depth and density thins existing effects. Individual group density requires new recipes |
| 4 | Group roles, draggable map, keyboard sliders, hero and protected-key proposals, capability fallback | Group proposals remain rehearsal-only. Current Build recipes stay fixed |
| 5 | Weighted palette proposals, separate audience study, exclusion handling, substitutions and continuity | Preset matching uses the setup map. Actual wheel slots and optical colour need validation |
| 6 | Perform dashboard with Design and System inside Tools, persistent engine, Hold, Accent, Lift and Reset | Setup and Build remain in the wizard. Physical reading distance and extensive large-type review remain open |
| 7 | Preflight, setup lock, disarm takeover, queue age and rate, renderer delay, existing comparison and recovery | No automatic touring remap, dedicated backup input or selective takeover of owned playbacks. Wall-clock soak pending |
| 8 | Manual night progression, per-phase limits and optional trusted 4/8/16/32-bar audio boundaries. Passive DJ timing continues | A direction carries its motif across sources. No deck-specific crossfade or real deck acceptance |
| 9 | Reversible cues, one session signature at Peak, opt-in local voting, review, export and reset | No unattended application or persistent signature catalogue |
| 10 | Optional symbolic perspective view, captured A, live B, phase scrub, 2D fallback, detail limits and stall pause | Shared renderer thread. A pause after a stall cannot guarantee isolation from that stall. Physical accuracy pending |

## Repeatable evidence

The baseline passed 311 Node tests. The candidate passed 350. Both use Node 25.9.0 and npm 11.12.1. The original cue and layer hashes in `tests/restraintTrace.test.mjs` cover ordered logical actions, simulated dispatches and picture changes, seed 42, zero timing tolerance. The separate restrained cases compare musical events at 10, 20 and 40 frames per second.

| Setting | Automatic hits | Strobe starts | Strobe seconds | Longest hold | Layer changes | Peak queue | Oldest dispatch | Open effects |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Off | 4 | 3 | 16.65 | 8 s | 58 | 12 | 650 ms | 0 |
| Moderate | 2 | 3 | 4.65 | 16 s | 55 | 12 | 650 ms | 0 |
| High | 1 | 2 | 1.25 | 16 s | 48 | 12 | 650 ms | 0 |

The 64-second synthetic comparison includes the manual Drop in strobe totals. The monotonic result applies to this passage. The original six-hour accelerated interruption test exercised 14,052 commands, 180 strobe starts and 180 cycles each for input loss, blackout, audio fallback and restart. Queue p50/p95/max were 150/450/600 ms, maximum Off delay 300 ms, peak timers 3 and final pending releases zero. It used simulated time. No touring readiness claim follows.

The first new dashboard test missed the nested map disclosure. Opening it explicitly fixed the test. The browser workflow uses fake console responses, a muted microphone fixture and loopback DJ packets. WebGL fallback does not test inference. Vite warns about the large renderer chunk. No real console, DJ players, physical outputs, public release or artistic approval were involved.

## Next checkpoint

In rehearsal compare Architectural and Cinematic on the same recorded inputs with automatic flashes and strobes excluded. Review motif changes, position, density and timing with the designer. For the next engineering slice, add an offline group-to-recipe diff alongside `src/ma3/showPlan.js`. Extend `tests/composition.test.mjs` to prove the active build stays pinned until a separately verified replacement. Keep console commissioning, room checks and the 8–12 hour wall-clock soak separate.

To roll back, quit Design, check for unfinished output on the original desk if applicable, and use the preserved Operator build in its own profile. Run only one app at a time. Never use an old verification to authorize a new show.
