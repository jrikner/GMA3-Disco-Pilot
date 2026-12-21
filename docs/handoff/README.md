# Disco Pilot · Claude Code handoff

**20 December 2026 · Jonathan Rikner · local Apple Silicon build · live qualification on hold**

Disco Pilot is an Electron and React app that analyses music and drives a layered grandMA3 lighting program. The operator imports groups, maps fixtures and palettes, chooses pool numbers, checks the desk, builds recipes, then uses the dashboard to play the verified show. A desktop action can affect real lights, a shared programmer, other playbacks and linked speed masters.

**Current boundary.** Jonathan's last console instruction was “console is read only until i say were done”. Earlier permission for controlled tests does not lift that restriction. Use mocks by default. Keep the running app and operator profile intact. No desk writes, Preview changes, onPC joins, selection, transport, speed changes, effect triggers, installs, removals, new Dante subscriptions or routing changes. Avoid taking over UDP 9124. A separate Mac application can still join the live show. No hardware connection is necessary to pick up this work.

## 21 December 2026: audit fixes

74 findings from a second audit are fixed on branch `claude/gma3-disco-pilot-audit-20c22c`, one commit each with the ID in the subject (`git log --grep BUG-014`). 707 offline tests pass. No desk, onPC, Dante or DJ hardware was contacted. Stage `PEEwvb9J` does not contain these changes.

**Test build:** `release/pilot-1218/stage-BffsyJ81` in the main checkout, built from `e32d5192` as **Disco Pilot Audit Test** (`com.jrikner.discopilot.audittest1221`), signed, not notarized, not installed. It has its own settings folder, so it starts without saved setups. Installer SHA-256 `1812f5e1b92be2d62c201906b1375e22269b83321b90b4bcd4c336017560dd2d`, app.asar `a16affac9d63797b3810955bac0831de0edf8e322a4a643024617bb6d574b2de`. Twelve browser tests pass against the packaged app (`evidence/packaged`), with the simulated Dante part of `backup` skipped. Do not run it next to the installed app: both use UDP 9124 and would control the same desk.

To build another from a worktree:

```bash
DISCO_ASSETS=/Users/JonathanRikner/Desktop/Projects/GMA3-Disco-Pilot DISCO_APP_NAME='Disco Pilot Audit Test' DISCO_APP_ID=com.jrikner.discopilot.audittest1221 bash scripts/stage-compact.sh dmg
```

**Step-by-step version for Jonathan: [DESK-TEST.md](DESK-TEST.md).** Known gap found while writing it: when the Mac's own send fails (`EHOSTUNREACH`, for example its cable is out), `liveOutput.js` disarms with `lost` false, so **Resume show** may not be offered (it depends on whether the failed send or the missed heartbeat comes first). Reproduced offline, not fixed.

What needs a desk, once Jonathan allows it (follow DESK-TEST.md for the order):

1. ARM, Take Over and DISARM. The lease proof now runs in slices, renewals are one packet, and commands carry serial numbers so a lost one is sent again.
2. Pull the network cable while armed, with and without "keep Base, Colour and Position on". Then **Resume show**.
3. Downbeat: does a Goto restart a phaser that runs on a speed master?
4. Preview on the desk while armed: nothing new may start, Off must still work.
5. The 60 s self-test in Tools → System, then two reads of the show in a row. The second is one packet.
6. Import and Verify: the show reader now arrives in numbered pieces, with a count check and a 30 s clean-up timer.
7. On Dante hardware: start with a lost request (resend after 0.5 s; a flow opened twice is given back), and the backup input. **While the backup runs, the app opens and releases a short muted Dante subscription to the lost source about every 9 s** to see whether it is back. A setup without a backup input never does this.

Browser tests that already failed before this work, at the same line: `app`, `output`, `djlink`, `example`, `calibration`. `genre` needs WebGL. `ui`, `rig` and `access` need a staged build and pass on `BffsyJ81`. The playback benchmark still misses its three synthetic drops.

## First message for a fresh Claude Code session

> Pick up Disco Pilot in the current working copy. Read CLAUDE.md and docs/handoff/README.md, verify the checkout and run the quick offline check. Keep all existing edits and leave the installed app, desk and audio alone. Tell me which build is installed, what was tested and what remains unresolved. If I include a task below, continue with it and verify the result offline.

Append the next task to that message if you already know it. For example, “Trace why the playback benchmark misses the three labelled drops. Report the first failing step and the evidence before changing the detector.”

## First five minutes

Open Claude Code **in the existing folder** using Jonathan's requested Opus 5.5 and Medium effort if available. No prior chat or external issue tracker is needed. The repo entry is [CLAUDE.md](../../CLAUDE.md). In a terminal run the following from the project root.

```bash
cd "/Users/JonathanRikner/Desktop/Projects/GMA3-Disco-Pilot"
pwd -P
git rev-parse --show-toplevel
git branch --show-current
git rev-parse HEAD
git status --short --untracked-files=all
bash docs/handoff/check-offline.sh quick
```

- The handoff baseline is `feat/dj-link` at `1bd33d9f5aedf3170997c731d24f4027be96d7d4`. Before the handoff documents there were **107 modified tracked files and 160 untracked files**. That work, then uncommitted in `~/Documents/New project`, was committed and merged into this repository on 20 December 2026; Git now reproduces it. Ignored assets (`release/`, `public/models/`, `test-audio/`, `tools/beat-link/target/`) are not in Git; they were moved into the main checkout, and the old folder no longer exists. Absolute paths inside older evidence (for example `combined.sha256`) still name `~/Documents/New project`; the hashes match the moved files. Git worktrees do not contain these ignored assets.
- The quick run passed **33 tests**. See [the runner](check-offline.sh) and [the network double](offline.cjs). They use the existing Node dependencies, reserve a fake 9124, reject unexpected network calls in these Node tests and write isolated evidence under a new temporary directory. They do not sandbox arbitrary programs or hardware.
- For structural queries use the installed `codebase-memory` skill at `~/.claude/skills/codebase-memory/SKILL.md` or `~/.codex/skills/codebase-memory/SKILL.md`. Match the root above to project `Users-JonathanRikner-Desktop-Projects-GMA3-Disco-Pilot`, indexed on 20 December 2026 (the old `Users-JonathanRikner-Documents-New-project` index points at a deleted folder). Check index status, search and trace the relevant symbols, check index coverage, then verify changed paths in source. Read ignored release evidence directly.
- After verifying the checkout, follow Jonathan's next request. If he asks to continue engineering without naming an issue, the first reproducible offline defect is the end-to-end music benchmark below. No new feature or hardware operation is implied by this handoff.

## Which records to trust

| Record | What it establishes |
|---|---|
| [DECISIONS.md](../audit/2026-12-17-887f8b0f/DECISIONS.md) | All 22 topics plus D01.1 are settled, including D22 A+B+C. Read the relevant sections before editing. |
| [IMPLEMENTATION.csv](../audit/2026-12-17-887f8b0f/IMPLEMENTATION.csv) | Per-finding implementation, regression, evidence, reviewers and remaining limits. 106 selected rows, 52 Verified and 54 Hardware open. Those are the recorded Phase 6 statuses. |
| [FIXES.md](../audit/2026-12-17-887f8b0f/FIXES.md) and [VERIFICATION.md](../audit/2026-12-17-887f8b0f/VERIFICATION.md) | Earlier review, hardware observations and outstanding acceptance checks. The `E/` evidence belongs to stage `Zk82MRBg`. |
| [STATUS.md](../audit/2026-12-17-887f8b0f/STATUS.md) and [original brief](../audit/IMPLEMENT-disco-pilot.md) | Historical scope. Their statements about starting Phase 5, hardware availability, installed predecessor and current candidate have been superseded. |
| [Fixture map](../../release/fixture-map/README.md), [destinations](../../release/build-destinations/README.md), [sequences](../../release/individual-sequences/README.md) and [custom pools](../../release/individual-pools/README.md) | Later operator changes in order. The newest note and current source supersede older UI wording. These are local files in the ignored release tree. |

Preserve rejected R02-01 and R02-02. Preserve deferred R03-06, R12-03, R02-06, R02-08 including R12-02, R01-04 and R04-13. R06-07 and R07-03 share a selected row. Do not reopen triage or convert simulated tests into hardware approvals.

## Latest working state

**Custom Pools and Wada** was staged on 18 December in `release/pilot-1218/stage-PEEwvb9J`. The current checkout's `src`, `electron`, `tests`, `scripts` and `tools/beat-link/src` matched that snapshot at handoff. Its [evidence directory](../../release/pilot-1218/stage-PEEwvb9J/evidence) includes the [checksums](../../release/pilot-1218/stage-PEEwvb9J/evidence/combined.sha256), [operator run](../../release/pilot-1218/stage-PEEwvb9J/evidence/operator.log), [simulated send](../../release/pilot-1218/stage-PEEwvb9J/evidence/conflict-send.log) and [replacement run](../../release/pilot-1218/stage-PEEwvb9J/evidence/rebuild.log).

| Item | Location or identifying value |
|---|---|
| Installed application | `/Applications/Disco Pilot Layout Sync.app` |
| Setup and local receipts | `~/Library/Application Support/Disco Pilot Layout Sync/` · preserve this profile, including local storage |
| Package identity | Compact 0.1.0 · `com.jrikner.discopilot.layoutsync1215` · signed for local testing, no notarization |
| Current installer | `~/Downloads/Disco Pilot Compact - Custom Pools and Wada - Apple Silicon.dmg` |
| Installer SHA-256 | `3227a1ba3e19aabbd05507a28b775fb6d7faf67411a8e26bf6d869c03ac4b999` |
| Installed and staged app.asar SHA-256 | `072760459031eaed92bed8dc7cb854d99e6b77f8a3485248c4a49496f4ec7812` |

These hashes matched on 20 December. Recheck for drift before relying on them. Older packaged builds and some staged build dependencies were cleared during disk cleanup. Old rollback instructions used different identifiers and binaries. Confirm actual backups before any later authorized installation. The installed app is protected.

## Operator workflows and code map

Read only the rows relevant to the incoming task. Paths are relative to the project root.

| Area | Entry points and invariants |
|---|---|
| Import | `src/wizard/ImportFromConsole.jsx`, `src/ma3/importShow.js`, `reader.js`, `recommend.js`. Lights uses the shorter fixtures-only read after a full cue walk timed out. Build and live control still require complete evidence for affected objects. Verify endpoint, callback, current show and reader scope before assuming a prefix fault. |
| Fixtures and rehearsal | `src/fixtures/routes.js`, `src/engine/fixtureMap.js`, `composition.js`. Keep automatic permissions editable and preserve held groups, subfixture identity and overlap checks. Use actual patch XYZ when meaningful. Selection grids indicate relative arrangement only. Keep real 3D calibration distinct from layout fallback. |
| Build and conflicts | `src/wizard/BuildShow.jsx` → `BuildDestinations.jsx` and `src/ma3/showPlan.js` → `recipePolicy.js`, `programGuard.js`, `allocateBuild.js`, `slotConflicts.js`. Auto and Manual are independent for sequences, MAtricks and presets. Numbers are 1–9999 within the applicable pool, subject to desk capacity. Preserve manual IDs across mode and library changes. Recheck after every edit. |
| Replacement and removal | `src/ma3/buildInventory.js` → `replaceBuild.js` → `ownership.js`. Check saved claims, exact object content, current targets, references, playback status and station identity. Keep both uninstall paths, in-app and standalone console macro, including interrupted builds. See `uninstall.js`. |
| Send and playback | `src/ma3/buildParts.js`, `createOnly.js`, `recipeEvidence.js`, `src/dashboard/useOutputControl.js`, `src/engine/show.js`, `lightingEngine.js`. Keep fresh connection checks, exact recipe parts and source evidence, guarded stores and verified checkpoints. The operator explicitly chooses shared masters. The app drives BPM on these and every linked object. Keep independent programming user, profile and programmer checks. Takeover or emergency must stop automation and release all app playback over one second. Physical timing remains unverified. |
| Wada | `src/wizard/WadaColours.jsx`, `src/ma3/colourPlan.js`, `src/engine/composition.js`, `src/ma3/showPlan.js`. In Colours select Wada, a genre and a combination. Older profiles with a saved stage may require selecting Wada once to opt back in. Respect artist keys, held groups, exclusions, saturation and legal preset mappings. |
| Desktop and setup | `electron/main.cjs`, `src/store/appState.js`, `src/store/validateSetup.js`. Preserve the existing profile, recovery markers and OSC socket ownership. Use a disposable user-data directory for every test launch. |

### The most recent operator question

Jonathan wants to keep existing preset and MAtricks numbers. The app supports replacement **only for verified Disco Pilot objects after explicit review**. Exact numbers alone never grant permission. On an authorized isolated show the workflow is **Build the show → Where to store → Let me replace verified Disco Pilot objects → Check Console**. Review eligible rows individually, including owning sequences when needed. Unselected or shared objects stay protected. Replacement removes the approved objects before recreating them, so an interruption can leave empty slots. The exported plugin cannot perform this replacement.

If a target lacks a valid receipt, the fallback is **Review all conflicts → Use suggested numbers → Check Console**. Only the conflicting new assignments move. Jonathan's screenshot showed `Preset 1.932` holding `DP Full#4` plus eleven more conflicts. The remaining names and proposed 1.944–1.955 range were simulated. No live slot availability is established. Tests compared 1,496 commands and 53 objects in a mock send. Preserve this distinction in all operator advice.

## Verification and next work

1. **Music.** Run `bash docs/handoff/check-offline.sh full`. On 20 December 608 tests passed with no skips. The music scripts also finished (three since 21 December, the old drop score was removed). The playback probe still missed all three drops at 12, 28 and 44 seconds across 559 frames with no false or manual triggers. `scripts/test-playback-drops.mjs` asserts frame count, output, labels and false/manual triggers, but never requires a hit. Compare `tests/dropReference.mjs`, `src/engine/rehearsalTrace.js` and `src/engine/lightingEngine.js` at the three timestamps. Trace detector output, section state, eligibility, restraint and emitted events before proposing a change. Keep safety gates intact and test silence and false positives. Do not tune against only this clip.
2. **Quit.** Some instrumented instances stalled after successful mock sends and required cleanup. A native Quit with default graphics exited in about 7 seconds on a blank profile and 25 seconds on a copied test profile. The cause is unresolved. Use [the native run](../../release/pilot-1218/stage-PEEwvb9J/evidence/native-profile.log) and [operator notes](../../release/individual-pools/README.md). Never kill an app by shared name.
3. **Hardware and distribution.** A prior read-only Compact XT 2.5.1.1 trial found five groups with 56 memberships and 40 distinct subfixtures. All patch XYZ values were zero. A separately authorized temporary receive-only Dante flow for Y001 QL1 RX13 from Y002 Rio1608-D TX5 was released. BlackHole later went silent. These are historical observations. No route or permission carries forward. Actual programming, physical effects, output release timing, both uninstall paths, real 3D calibration, isolated DJ collision tests and distribution review remain open under the register. Follow D22 for component licensing and source availability. The physical checks require Jonathan to lift the restriction and identify an isolated show, isolated outputs and one hardware operator with a separate user and programmer.

### Reproduce a packaged UI check offline

The test below uses the **existing staged build**, a temporary profile, fake input, muted output and simulated OSC. It tests that artifact, so later source edits need their own staged build. Leave the installed bundle alone.

```bash
stage="$PWD/release/pilot-1218/stage-PEEwvb9J"
exe="$stage/mac-arm64/Disco Pilot Layout Sync.app/Contents/MacOS/Disco Pilot Layout Sync"
shots="$(mktemp -d "${TMPDIR:-/tmp}/pilot-check.XXXXXXXX")"
DISCO_ISOLATED=1 node "$stage/source/tests/e2e/individualPools.e2e.mjs" "$exe" "$shots"
```

Inspect `tests/e2e/recipeFixture.mjs` for the transport substitution. Do not run unrelated hardware probes, old generated helpers or past rollback snippets as a batch. For a requested new build use `bash scripts/stage-compact.sh dmg` from the existing checkout. It writes a new private stage, compiles the Java bridge, checks models and signatures, mounts the DMG read-only and compares payloads. Local prerequisites include Node 25.9.0, installed dependencies, Lua, JDK 21 targeting 17, the Beat Link libraries in `tools/beat-link/target/lib`, pinned model files and the local signing identity. Re-run the affected tests, full suite and staged operator test. Record the new stage, file hashes, evidence and any missing checks. Keep release approval separate from build success.
