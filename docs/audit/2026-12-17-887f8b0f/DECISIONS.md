# Jonathan’s decision log

**22 of 22 main topics decided, including the D01.1 follow-up.** 106 distinct findings selected, 2 rejected and 6 deferred. None pending. All implementation and candidate validation remain to do. Approved operator choices and custom acceptance conditions override earlier recommendations, including exclusive-only speed masters and the smaller 3D option. See [implementation handoff](../IMPLEMENT-disco-pilot.md) and [full findings](FINDINGS.csv).

**Latest instructions, 18 December 2026.** A fresh lead must orchestrate real subagents, implement the full approved scope and keep working through validation. Jonathan explicitly reports the real console is connected and available for testing when needed, and a house playlist is running on the BlackHole input. This updates earlier audit-only restrictions for controlled testing. Verify both live conditions anew. Protect the current show, operator work, routing, playback and other users. Do not interrupt a performance or operate unknown physical effects. No request to install over the current app, publish, or distribute.

For D02–D09 omitted options are excluded from implementation. Follow the [selected work register](IMPLEMENTATION.csv) and retain earlier reviews as evidence. Historical acceptance language about previously unavailable hardware does not revoke the later test authorization. Where a selected requirement depends on an excluded investigation, implement the selected scope using the current connection policy. Record unresolved risk. Never silently mark unavailable evidence as passed.

## D01 · Evidence before desk control

18 December 2026 · Jonathan answered “B” and clarified that the current connection checks are sufficient and that he should be able to choose a speed master even when it is already in use.

| Option | Decision | Scope |
|---|---|---|
| A · Expand identity and freshness | Rejected | R02-01, R02-02. Keep current connection checks. The findings remain documented. |
| B · Exact recipe proof | Selected | R01-01, R03-01. Compare exact expected cue numbers, parts, ordered recipe lines, groups, sources, modifiers and contents. Reject surplus, changed, unreadable or foreign material, direct values and hidden commands. |
| C · Require dedicated masters | Rejected as proposed | R03-05. Replace with explicit selection below. |
| Custom · Choose existing speed masters | Selected | R03-05. Allow the operator to choose existing masters by name and number for beat and movement. A chosen master must survive Check Console and Build. Never substitute a free slot for an explicit binding. |
| D · Keep all, E · Defer all | Excluded | Neither applies to the selected scope. |

**Acceptance for B** — Fresh exact contents pass with the existing connection checks. Inject an extra cue before the first read, swap a source without changing totals or add direct values or a cue command. Each mismatch blocks the affected action with a specific reason. Repeat after Verify. D01 A remains out of scope. Exact contents alone cannot distinguish identical copies of a show. Record any MA readback limitation explicitly.

**Acceptance for custom selection** — With a named, in-use master and free alternatives, the selected number remains visible and stable through check, save, reopen, generation and playback. Show the conflict if it disappears. Preserve the existing name and unrelated programming through build and removal. D01.1 B authorizes the design to send BPM during deliberately armed playback. D05 C was omitted. Do not restrict the selected speed masters to active roles.

## D01.1 · Who sets the BPM of a chosen existing speed master?

18 December 2026 · **B selected** for R03-05. Disco Pilot drives BPM on the operator-selected beat and movement speed masters, including existing masters with other users. This changes the speed of all objects linked to those masters. Display that impact. The desk-only mode in A was not selected. Deferral was not selected.

**Acceptance** — Choose an in-use master with free alternatives, verify, save, reopen and build. Preserve the selection and existing label. When deliberately armed, send the intended BPM only to the assigned target for each role. No writes in rehearsal. No automatic substitution, relabel, reset to 60 BPM or deletion during cleanup. Simulate a missing selected master and show the conflict. Do not select another automatically. This replaces the original dedicated-only recommendation and test for R03-05. Test only on the confirmed isolated target under the updated authorization above.

## Decisions D02–D05 · 18 December 2026

### D02 · A + C + custom uninstall

- **Selected A** · R03-03. Check Preview and editing state at each programming step. Prefer a separate grandMA3 user and independent programmer so Jonathan can continue working. Do not switch his login, share his programmer, or silently clear his edits. Stop before writing if Preview is lost or object conflicts arise.
- **Selected C** · R01-05. Time estimate, progress, remaining objects and verified resume points. Test interruption and changed partial work.
- **Custom replacement for D and E** · R03-02. Add an Uninstall Disco Pilot button in the app and an uninstall macro on the console. Both must cover the entire installation across tracked generations. Use the same ownership rules and provide an equivalent removal summary. The desk macro should work without a running app. Include generated sequences, presets, MAtricks, macros, appearances, layout, plugin components and any other app-created resources, including the uninstaller itself. Preserve user-owned inputs, shared masters, unrelated playback and the current operator's work. Inspect external dependencies and exact ownership immediately before each change. Keep and identify ambiguous or externally used objects. No deletion by name alone. Test both entry points, changes between checks, partial installs and a second invocation.
- **Deferred B** · R03-06. Exported plugin preflight parity was omitted. This does not exclude the requested uninstall macro.

The preferred concurrency design is a separate station or onPC in the same session with its own user and profile. [MA 2.5 multi-user sessions](https://help.malighting.com/grandMA3/2.5/HTML/user.html) and [profile configuration](https://help.malighting.com/grandMA3/2.5/HTML/users_and_profiles_configuration.html) distinguish programmer data from shared show and output. A second login using the same profile is insufficient. Verify with two concurrent programmers in an isolated session. A background user on the same station is unproven. Preserve the operator’s existing station, account and profile.

### D03 · A + B + one-second release

- **Selected A and B** · R03-04. Keep desk-side expiry for timed effects and immediate local takeover. On Take Over or emergency, cancel new automated commands and queued starts immediately. Release all Disco Pilot playback over one second, including steady layers. Leave unrelated desk playback and selected shared speed masters intact. This is a release of app control, not a global blackout. An existing shorter timed-effect limit must never be extended.
- **Deferred C** · R12-03. No separate recovery window requested.

Test manual takeover, detected emergency, app loss and cable loss separately. A desk-local mechanism must be qualified for cases when the app cannot send. Time the one-second fade from the trigger and report loss-detection time separately. [MA 2.5 OffCue timing](https://help.malighting.com/grandMA3/2.5/HTML/qsg_cue_executor.html) establishes a timing mechanism only. Actual fades, non-fading attributes, movement, underlying looks, disconnect detection and release feedback need isolated validation. Never claim completion on local send alone. No automatic re-arm.

### D04 · A + B

**Selected A** · R02-07. Show network route, response, verified show and ARM separately. **Selected B** · R02-03, R02-04 and R02-05. Show the actual interface, endpoint and return path. Check consistent reply routing and discard prior reads and drafts when switching destinations. Test with two interfaces and a late reply from the old desk. Preserve D01 A as excluded. **Deferred C** · R02-06 and R02-08 including R12-02. General reconnect and retry redesign was omitted.

### D05 · A + B + D

**Selected A** · R01-02 and R08-06. Allocate active sequence roles only, display exact checked destinations and remove stale offsets. Use the requested free slot or the next verified free slot without overwriting. **Selected B** · R01-03. Keep build history and reuse only verified unchanged objects. Test minimal and mixed rigs, repeated builds and external edits. **Selected D** · R01-07. Validate tracking, priority and release on a scratch show, including the D03 fade. **Deferred C** · R01-04. Keep explicit existing-master choice and app BPM control from D01.1. No new active-role restriction on the chosen masters.

## Decisions D06–D09 · 18 December 2026

Jonathan selected D06 A+B+C+D with manual overrides, D07 A+B+C+D, D08 A+B+C and D09 A+B+C+D. D08 D is outside this selection.

### D06 · Fixture permissions and calibration

- [x] A · R06-01, R06-02. Check every fixture and subfixture and block unknown, unsafe or protected overlaps. Test an otherwise valid group with a hidden device and a held member.
- [x] B · R06-03. Enforce separate per-group attribute permissions in every layer, including Base, Hit and strobe. Test disabling Dimmer.
- [x] C · R06-04, R06-05, R06-06. Match exact fixture mode, recheck after repatching and distinguish verified Aura lighting modes from genuine effects. No blanket bypass.
- [x] D · R06-08. Keep calibration per setup. Suspend mismatched curves after a rig change until reviewed. Test reload and reset.

**Custom · Manual overrides for every automatic fixture decision.** Jonathan can inspect, correct and reset any suggestion for a fixture or group, including an effect classification, role, protection, capabilities and permitted attributes. Show the detected value, reason, chosen value and the resulting change. Save the choice with the setup. Reimport of the same fixture in the same mode must preserve it. Review after a patch change. Keep correction of a false classification separate from permission to drive specific functions. A manual correction must affect the actual plan, beyond the label.

**Acceptance** — Mark a falsely flagged light as a lighting fixture, enable only the intended attributes, preview and generate the same eligible lines. Mark a previously eligible fixture as an effect and confirm its exclusion from automation. Save, reopen, reimport and reset to detected defaults. Reject stale bindings after a changed patch. Preserve independent protection of overlapping fixtures and no silent enabling of extra attributes.

### D07 · Aim and attribute routing

- [x] A · R05-01, R05-02, R05-05. One matrix for each group’s actual aim, allowed attributes, source, owner and destination. Show inherited, explicit and none. Preview changes and undo. Verify clearing an override removes it.
- [x] B · R05-03, R05-04. Check preset coverage and base aim. Exclude motion without an approved target. Test crossed selective presets.
- [x] C · R05-07. Inspect an existing cue and offer compatible original recipe references. Refuse ambiguous, tracked or direct data. Never play or flatten the source sequence.
- [x] D · R01-06, R03-07. Filter unsupported optics, flag identical results and ask for an actual white source before offering White. Test iris-only and blue-only setups.

A and B use the effective operator choices in D06. C is limited to traceable source references. D governs what the mapped colour and White actions can deliver.

### D08 · Desk layout controls and feedback

- [x] A · R04-01, R04-02, R04-03, R04-04. One current controller. Acknowledge actions, reject old or duplicate presses and require a new handshake after restart.
- [x] B · R04-07. Verify the installed plugin contents before automatic relinking. Withhold automatic invocation if unverifiable.
- [x] C · R04-11, R04-12. Show stale status and disable presses on loss of sync. Test actual tile visibility and actions separately from display feedback.
- [ ] Deferred · D · R04-13. Separate display refresh from playback resend. Label Freeze Input and Hit or White by actual behavior.

A+B+C apply to the paired app and plugin. Do not separately redesign the refresh and resend controls under D08 D. The D07 White mapping remains selected.

### D09 · Layout installation and recovery

- [x] A · R04-08. Opening the plugin shows status. Only an explicit install creates objects.
- [x] B · R04-09, R04-14. Preview forward allocation and validate number edits before saving. Test an occupied start and an invalid decimal.
- [x] C · R04-10. Record each step and resume a partial install only if it still matches. Test a conflict on retry.
- [x] D · R04-05, R04-06. Strengthen the existing layout-only removal option using the D02 ownership checks and a single-use request tied to that install. A stale request must never remove a replacement.

D hardens the separate layout-only removal path in BuildShow.jsx 669–681. Full uninstall, preserving user objects and refusing stale removal remain part of D02 regardless. D09 depends on the D08 plugin decision.

## Decisions D10–D13 · 18 December 2026

Jonathan selected all offered options for these four topics, including both the full geometry-backed viewer and the guided grandMA3 cross-check.

### D10 · Stage and 3D rehearsal

- [x] A · R07-05, R07-06, R07-07. Make placement visible from the empty stage, keep overlapping groups selectable and clarify Play, Pause, scrubbing and reduced motion. Test entry, motion and reopening at the smallest size.
- [x] B · R05-06, R06-07 including R07-03, R07-01, R07-02, R07-04. Show actual chosen targets and exclusions, align the selected half of the show with the drawing and label draft, saved and live views. Never invent physical aim. Test swapped targets and both A/B views.
- [x] C · R07-01 selected extension. Build geometric 3D using real fixture positions, rotations, optics and calibrated target data. Test against known independent coordinates and represent unknown geometry explicitly.
- [x] D · R07-01 selected extension. Add a guided cross-check in grandMA3’s 3D viewer with the relevant fixtures, presets and cues. Verify manually in an isolated show. No implicit cue triggers or assumption of an embedding API.

A+B+C+D selected. D10 B depends on D06 and D07. D10 C requires fixture coordinates, orientation, beam angles, zoom and calibrated motion. Verify against independent reference positions and directions at multiple times, with missing geometry shown as unknown. Compare preview and grandMA3 evidence separately. The schematic remains useful for incomplete setups. It cannot satisfy the full visualizer requirement on its own.

### D11 · Setup integrity and comparison

- [x] A · R08-02, R08-03, R08-05. Preserve damaged or newer setups untouched and validate imported files before applying. Test old, truncated, future and malformed copies.
- [x] B · R08-08. Show exact differences before replacing a setup and keep a recoverable draft. Test changed destinations with the same object counts.
- [x] C · R08-07. Prevent late lookups or imports from replacing newer edits to a row or setup. Keep the D04 destination rule. Test delayed results on the same connection.
- [x] D · R08-04, R12-11. Keep the last good save, visibly mark unsaved changes, and offer retry or Save As on setup, CSV and ratings failures. Test full disk or quota, cancellation and retry.

A+B+C+D selected. Recoverable copies use additional local storage.

### D12 · Settings and live overrides

- [x] A · R08-10. Organize settings by Mac, saved show and current run. Make each edit’s destination explicit, including Apply, Save to setup, reset and undo. Reopen to check persistence.
- [x] B · R08-01. Preserve Band and automatic flash and strobe exclusions on genre edits. Keep dashboard and Tools in sync immediately, including when input has stopped.
- [x] C · R09-05. Let temporary cues expire per setting. Restore untouched values, preserve deliberate newer changes and keep Undo. Test a 16-second cue followed by a mode or trim change.

A+B+C selected. Group audio devices, network, monitoring and preferences under Application settings, fixtures, routing, recipes, calibration and musical preferences under Show settings, and energy, overrides, temporary adjustments and effects under Live controls. B and C preserve live intent.

### D13 · Playback and accessibility

- [x] A · R09-03, R09-04. Keep six playback panels, connection state and long cue timers visible without scrolling or clipping. Test all five target sizes.
- [x] B · R09-02, R09-07. Keep Take Over and blackout state visible in playback dialogs including Dante. Restore only by deliberate action. Route handover through the D03 one-second release.
- [x] C · R09-01, R09-06, R09-09. Prevent hidden focus activation and accidental Space resume after pointer takeover. Restore focus after closing panels. Preserve deliberate keyboard activation.
- [x] D · R09-08. Make performance shortcuts independently configurable, remappable or disabled. Text entry remains independent. Check enabled and disabled modes.

A+B+C+D selected. Requires packaged interaction tests. A may shorten secondary text while keeping the full label accessible.

## Decisions D14–D17 · 18 December 2026

Jonathan selected the recommended combination for each of D14 through D17. All offered options are selected. Use the authorized BlackHole source. Verify actual DJ hardware availability separately.

### D14 · Audio routing and monitoring

- [x] A · R10-01, R10-04. Recheck saved Dante transmitters and receiver patches on start and during level scans. Stop on mismatches and show the changed route. Test a label swap and a repatched receiver.
- [x] B · R10-02. Mute and stop preview and monitoring on loss of the selected output. Never switch speakers automatically. Require an explicit restart. Preserve output selection and independent monitor gain.
- [x] C · R08-11, R10-05. Apply setup lock to every input change, including no-signal alternatives. Show retry state with Stop. Cancel pending capture and discard late starts.
- [x] D · R10-07. Release only temporary flows created by Disco Pilot. Show failed or unconfirmed cleanup and preserve pre-existing subscriptions. Test a failed release.

A+B+C+D selected. Medium work. A changed route or lost output needs deliberate reselection or restart.

### D15 · Input health and analysis gain

- [x] A · R10-03. Distinguish silence, incomplete audio, dropout and valid delivered audio. Freeze automatic gain on missing or incomplete blocks. Do not amplify silence to invent a beat.
- [x] B · R10-06. Enforce the documented 32× Auto ceiling on activation and updates. Preserve manual gain separately, including 64× manual, without changing monitoring volume.

A+B selected. Small to medium work. Gain may pause during packet loss. Test sparse packets, quiet audio, true silence and switching from 64× manual to Auto.

### D16 · DJ Link and Track Data

- [x] A · R13-01. Use passive beat listening by default. Keep active Track Data opt-in with a reserved player number and qualified conflict handling. Verify a late real deck claim in isolation. Keep active reads unavailable until conflict behavior is proven.
- [x] B · R13-02, R13-05. Flag duplicate player numbers and preserve device roles. Ignore ambiguous metadata or mixer guidance. Keep a uniquely paired beat source when valid.
- [x] C · R13-03. Clear outdated grids, titles and phrase data on track or media changes. Test a new USB using the same numeric track ID.
- [x] D · R13-04, R13-07. Detect a stalled helper and restore passive listening. Show loading, unavailable analysis and failed requests separately. Allow targeted retry. Test post-ready silence and failed queries.

A+B+C+D selected. Active player conflict tests require isolated equipment. Passive timing can remain useful without full metadata.

### D17 · Phrase guidance and remembered looks

- [x] A · R11-06. Preserve normal audio-driven variation when only a track title or grid is present, unless an approved look applies.
- [x] B · R11-07. Suspend advance lighting moves after a seek or implausible beat jump. Resume on stable timing. Test a two-beat skip in 80 ms.
- [x] C · R11-08. Keep Warnings only or Follow phrases through discovery retries. A retry alone cannot enable phrase control.
- [x] D · R08-09, R11-09. Remember the visible look including parked layers. Preview incompatible recalls and require review when routing or palettes change. Test a saved intro with no motion and an edited palette.

A+B+C+D selected. D uses the D07 routing decisions. Previously saved looks may need one review.

## Decisions D18–D21 · 18 December 2026

Jonathan selected the recommended combination for each of D18 through D21. All offered options are selected.

### D18 · Night limits, blackout and colour

- [x] A · R11-01. Apply night phase level and density limits to all automatic sections, including breakdowns. Verify no Breathe or Wide requests when both limits are zero.
- [x] B · R11-02. Update the intended look during blackout without sending it. Restore the current eligible look with manual locks respected. Test losing automatic Rock during blackout.
- [x] C · R11-10. Choose Wada variations by the effective colours on each group. Skip equivalent cue calls.
- [x] D · R11-11. Apply avoided colours to fallback palettes as well. If no valid colour remains, show the conflict for remapping, an explicit exception or desk ownership.

A+B+C+D selected. Depends on D06 and D07. Restrictive palettes can offer fewer variations.

### D19 · Musical detection and evaluation

- [x] A · R11-03. Strengthen drum evidence for automatic Rock. Test pitched rhythmic notes against actual drum passages. Preserve manual Rock.
- [x] B · R11-04. Reduce false automatic flash and strobe on tonal builds and quiet returns using corroborating musical evidence. Explicit bans always win. Test known drops and the drumless glide.
- [x] C · R11-05. Benchmark the detector actually driving playback. Count hits, missed drops, false triggers, timing errors and emitted commands separately from the legacy benchmark.
- [x] D · R11-12. Match the restraint comparison to the exact selected design and report manual triggers separately. Verify UI and test results agree.

A+B+C+D selected. Depends on D03 and D12. Conservative detection may miss some desired events. Musical acceptance needs listening.

### D20 · Application lifecycle and permissions

- [x] A · R12-01. Keep active inputs running if Quit is cancelled. On confirmed shutdown release each resource once. Test a vetoed exit with simulated active inputs.
- [x] B · R12-08. Check the requesting app window and action for device, setup and console requests. Limit media permission to requested audio. Do not expand D01 connection checks.
- [x] C · R12-09. Limit time and size for online fixture lookups and isolate parsing from live control. Test slow, oversized and interrupted responses during handover.

A+B+C selected. Slow catalogue searches may time out and need retry. Test in packaged Electron.

### D21 · Release tests and reproducibility

- [x] A · R12-05. Verify every required model file and run offline genre inference in the packaged app. A single missing or damaged file fails the release check.
- [x] B · R12-06. Match the packaged renderer, worklets and DJ helpers against a frozen source snapshot and build manifest. Test export of both plugin files.
- [x] C · R12-10. Run repeatable packaged operator journeys before each release. Test visible behavior and results independently of button wording.
- [x] D · R12-12. Separate simulated tests from hardware tests. Isolate profiles and ports and block external desk traffic during default test runs.

A+B+C+D selected. Longer release checks. C relies on D for isolation. These choices concern tooling and tests only.

## Decision · D22 · Compatibility and delivery

18 December 2026 · Jonathan selected recommended A+B+C. The scope is a separately staged, verified local build. Choosing any of these options does not request installation, replacement of the running app or external distribution.

- [x] A · R12-04. Preserve Compact’s app identity and setup location. Show the data path and use a copy for any migration. Test a clean start and a disposable copy of an earlier profile. Recovery records must remain visible and no output can re-arm automatically.
- [x] B · R12-07. Replace the old one-off installer procedure with verified backup, refusal on mismatched versions or running instances and a tested rollback path. Exercise ordinary and optimized runs on disposable installations. Verify the restored build hash. Actual installation requires a separate request.
- [x] C · R13-06. Inventory bundled DJ components, verify the versions, license notices and source availability, and flag unresolved Beat Link declarations before redistribution. Inspect the assembled package. No external contact or publication.
- [ ] D · Defer all three compatibility and delivery improvements. Exclusive with A–C. Preserve the source snapshot and previous build as required by the handoff.

A+B+C selected. A uses D11, B uses A and D21, and C uses D21. These changes add migration and rollback testing and dependency review. Any unresolved license question stays explicit. It need not block local implementation or offline evaluation.

## Register

| ID | Topic | Original finding IDs | Depends on other topics | State | Answer |
|---|---|---|---|---|---|
| D01 | Proof required before live output | R01-01 R02-01 R02-02 R03-01 R03-05 | None | Selected | B + custom speed-master selection. Keep A as is. D01.1 B selected, Disco Pilot drives BPM. |
| D02 | Programming and removal | R01-05 R03-02 R03-03 R03-06 | D01 | Selected | A + C + separate-user preference and complete uninstall button and macro |
| D03 | Momentary effects and recovery | R03-04 R12-03 | D01 | Selected | A + B + one-second release of all Disco Pilot playback |
| D04 | Connection and status | R02-03 R02-04 R02-05 R02-06 R02-07 R02-08 R12-02 | D01 | Selected | A + B |
| D05 | Sequence allocation and reuse | R01-02 R01-03 R01-04 R01-07 R08-06 | D01 | Selected | A + B + D |
| D06 | Fixture permissions and calibration | R06-01 R06-02 R06-03 R06-04 R06-05 R06-06 R06-08 | D01 | Selected | A + B + C + D + editable overrides for every fixture decision |
| D07 | Aim and attribute routing | R01-06 R03-07 R05-01 R05-02 R05-03 R05-04 R05-05 R05-07 | D01, D06 | Selected | A + B + C + D |
| D08 | Desk layout ownership and feedback | R04-01 R04-02 R04-03 R04-04 R04-07 R04-11 R04-12 R04-13 | D01, D07 | Selected | A + B + C |
| D09 | Layout installation and cleanup | R04-05 R04-06 R04-08 R04-09 R04-10 R04-14 | D02, D08 | Selected | A + B + C + D |
| D10 | Stage and 3D rehearsal | R05-06 R06-07 R07-01 R07-02 R07-03 R07-04 R07-05 R07-06 R07-07 | D06, D07 | Selected | A + B + C + D, including full 3D and guided MA comparison |
| D11 | Setup integrity and comparison | R08-02 R08-03 R08-04 R08-05 R08-07 R08-08 R12-11 | D04 | Selected | A + B + C + D |
| D12 | Settings and live overrides | R08-01 R08-10 R09-05 | None | Selected | A + B + C |
| D13 | Playback and accessibility | R09-01 R09-02 R09-03 R09-04 R09-06 R09-07 R09-08 R09-09 | D03 | Selected | A + B + C + D |
| D14 | Audio routing and monitoring | R08-11 R10-01 R10-02 R10-04 R10-05 R10-07 | None | Selected | A + B + C + D (recommended) |
| D15 | Input health and gain | R10-03 R10-06 | None | Selected | A + B (recommended) |
| D16 | Player identity and Track Data | R13-01 R13-02 R13-03 R13-04 R13-05 R13-07 | None | Selected | A + B + C + D (recommended) |
| D17 | Phrase guidance and remembered looks | R08-09 R11-06 R11-07 R11-08 R11-09 | D07 | Selected | A + B + C + D (recommended) |
| D18 | Night limits, blackout and colour | R11-01 R11-02 R11-10 R11-11 | D06, D07 | Selected | A + B + C + D (recommended) |
| D19 | Musical detection and evaluation | R11-03 R11-04 R11-05 R11-12 | D03, D12 | Selected | A + B + C + D (recommended) |
| D20 | Desktop lifecycle and permissions | R12-01 R12-08 R12-09 | D01 | Selected | A + B + C (recommended) |
| D21 | Release tests and reproducibility | R12-05 R12-06 R12-10 R12-12 | None | Selected | A + B + C + D (recommended) |
| D22 | Compatibility and delivery | R12-04 R12-07 R13-06 | D11, D21 | Selected | A + B + C (recommended) |
