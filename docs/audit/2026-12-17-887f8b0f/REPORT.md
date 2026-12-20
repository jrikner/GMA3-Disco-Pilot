# Disco Pilot · Operator audit

**17 December 2026 · Installed Compact 0.1.0 · Source 887f8b0f · macOS arm64**

**Use offline rehearsal for now.** I would withhold live ARM, automatic programming and removal, remote layout control and active Track Data on a working network. The application cannot reliably establish who owns each destination, whether it still contains the approved programming or whether a momentary effect actually stopped. No live incident was observed. No locks, software changes or desk changes were applied by this audit.

[Search all findings](Review.html) · [Open the spreadsheet](FINDINGS.csv) · [Five detailed proofs](PROOFS.md) · [Decision log](DECISIONS.md)

116 original records · 348 individual assessments · 114 distinct findings · **P0** 29 · **P1** 68 · **P2** 17

The register separates 74 defects, 23 risks requiring investigation, 16 design problems and one feature proposal. Priorities reflect consequences within the observed boundary.

**18 December · D01 answered.** Jonathan selected exact cue and recipe verification, retained current connection checks and replaced the dedicated-only master proposal with explicit selection of existing speed masters. D01.1 B gives Disco Pilot BPM control of the selected masters, including shared ones. Preserve their labels and existing assignments.

**18 December · D02–D05 answered.** Independent programming preferred, full uninstall in the app and on the desk, one-second release of Disco Pilot layers on takeover or emergency, connection feedback, allocation and reuse selected. [Decision log](DECISIONS.md) controls scope and identifies deferred options.

**18 December · D06–D09 answered.** Jonathan selected editable fixture classifications and permissions, calibration, full routing with recipe-source inspection, synchronized layout controls and layout installation and recovery. The separate display refresh and resend redesign is deferred.

**18 December · D10–D13 answered.** All offered options selected. D10 includes a full 3D visualizer with fixture geometry and a guided MA comparison. The effort for R07-01 including these additions is XL.

**18 December · D14–D17 answered.** All recommended options selected for Dante and monitoring, input health and gain, DJ Link and Track Data, phrase guidance and remembered looks. Hardware verification remains open.

**18 December · D18–D21 answered.** All recommended options selected for night limits, blackout and colour, musical detection and evaluation, application lifecycle and permissions, and release tests. D22 was subsequently approved.

**18 December · D22 A+B+C selected. All 22 topics decided.** The [implementation handoff](../IMPLEMENT-disco-pilot.md) and [decision log](DECISIONS.md) govern scope. This report describes the audited baseline. The operator subsequently offered console testing and the house playlist through BlackHole.

## What changes the recommendation

| Observation | Consequence for a show | Recommended response |
|---|---|---|
| A same-name copy or different DataPool passed model checks. A successful response could appear fresher than its receipt. | A familiar number can now mean a different object. | Bind checks to the actual station, session, show generation, pool and endpoint. Expire proof by receipt time and stop queued work immediately on a mismatch. |
| Twelve separate modeled edits were indistinguishable in the generated reader’s summary. They included Hit group, source, direct values and a command. An extra cue was accepted on first capture. | The operator can approve or remove programming they did not create. | Require exact contents and ownership for the requested operation. Retain all uncertain or shared objects. No forced overwrite or automated deletion by label. |
| Switching the simulated pool between Hit and Take Over sent Off to the changed sink. Both the changed and unchanged runs cleared recovery. A dropped Off with local success also escaped detection. | Manual control can return while the old effect remains unresolved. | Take Over must always stop local driving first. Address cleanup only to the proven original, keep unresolved state visible and use independent desk-side expiry for momentary effects. |
| Clearing Dimmer still generated intensity. A held key could overlap an active selection. Import could silently add or retain an aim. | A visible exclusion or aim may disagree with the program. | Check actual members, permission per attribute and coverage of each preset. Omit unapproved movement. Diff the exact resulting commands before Build. |
| In the installed app a genre priority edit cleared both automatic exclusions. Enter selected a hidden genre. Pasting 1.5 left Build blank and persisted the value. | Routine editing can silently change performance policy or block recovery. | Preserve explicit bans across unrelated edits, prevent focus behind panels and validate temporary numbers before committing them. |
| A zero-level simulated breakdown still requested 40% and Wide. A synthetic tonal return requested Hit and Strobe at High restraint. | Creative controls can be mistaken for absolute limits. | Apply declared limits to every section. Give automatic effect bans independent enforcement. Evaluate the live signal path on labelled passages. |
| A saved TX reopened another feed after a label swap. Preview stayed active after simulated output loss. The optional helper can defend its virtual player number. | The selected feed, monitor destination or player can differ from operator expectations. | Revalidate source and output, mute on ambiguity, keep passive timing separate and qualify active reads in isolation. |

## Direct answers

1. **Why so many sequences?** The generator reserves an eight-number range. A dimmer-only show without effects used two sequences. The mixed and 24-group rigs used eight each. They separate colour, base, aim, movement, dimmer rhythm, beam, strobe and hit. Compact reduced mixed cues from 276 to 161 while retaining all eight layers. Full then Compact left 16 in the simulated pool because the old generation was preserved. Keep independent playback where useful, offer explicit omissions, reuse only unchanged verified programming and show exactly what a rebuild will add. [Counts, tradeoffs and formulas](research/R01.md)
2. **Is it recipe-only?** The normal playback gate limits commands to intended sequences, notices some mismatches and permits declared transport and masters. Build also uses Preview programmer values to provision sources. The readback cannot establish that the desk still contains only the intended recipe lines. Refuse unprovable routes, protect Preview at each mutation and verify dedicated speed masters. [Trigger-to-command trace](research/R03.md)
3. **Which groups, positions and sources?** Show one row per group with permissions, named aim, source number, coverage, destination cue and part, owner and conflict. Distinguish inherit from none. Keep existing sequences as possible playback containers. Offer an optional inspector to locate unambiguous original recipe references. There is no verified arbitrary sequence-as-attribute path here. [Worked routing example](PROOFS.md) · [Source feasibility](research/R05.md)
4. **Why do connection, layout and settings feel unreliable?** A route, a reply, a matched show, a verified program, an installed layout, an acknowledged frame and ARM each answer different questions. Give each a visible owner, time and next action. Use one controller with fresh revisions and an optional display-only layout. Keep six playback panels. Separate saved setup, Mac device settings, draft edits and live overrides. [Timeline](research/R02.md) · [All 23 tiles and mockup](research/R04.md) · [Settings ledger](research/R08.md)
5. **Why does 3D look broken?** The packaged SVG scene drew a grid without placement and moving symbols after placement. Swapping actual aim sources left the same projection. An excluded group could also appear active. Show prerequisites, use the same eligibility and selected half as Build, identify the actual preset and mark unknown geometry. Use verified stage and fixture data or a matched console viewer for focus. [Reproduction and images](research/R07.md) · [Unplaced](../../../release/audit-1217/empty.png) · [Placed](../../../release/audit-1217/proposal.png)

## Order of work if selected

1. Preserve the running install, recoverable setup copies and the exact dirty source. Freeze acceptance tests for approved IDs. Establish fake output and regression fixtures. Keep existing controls available for manual recovery.
2. Contain unintended actions first. Prove destination, recipe content, effect release and non-destructive writes. Protect fixture membership, automatic exclusions, aim and local keyboard activation. Disable unsupported paths with an explicit reason. A manual takeover must never depend on a working network.
3. Build the route comparison and connection status from the same verified objects. Preserve older generations. Give layouts their own installation and session records. Review old setups offline and never migrate authority.
4. Address interaction, monitoring, stage and music changes on the shared model. Preserve independent monitor level, manual genre and manual handover. Repeat the operator journeys at all five sizes after each relevant batch.
5. Qualify an isolated candidate with both reviewers. Test real elapsed time, shutdown, failures and recovery. Independently validate a scratch console show, mapping and effects before drawing any live conclusions. Installation, publishing and physical actions remain separate.

These are the original review recommendations. The [decision log](DECISIONS.md) governs implementation. The decision sequence below groups related choices. It does not imply a requirement to take an entire group or commit to a release.

## Alternatives set aside

- **One combined sequence for everything.** Colour and aim alone would move the mixed case from 276 to an estimated 377 cues while saving one sequence and coupling fades. Keep separate lanes until independent holds, speeds, tracking and release are proven.
- **Clear and rebuild, or reuse by name.** Both can damage operator programming. If occupied, search forward from the requested address and show any displacement. If exhausted, stop.
- **Approve the whole show from one successful ping, ARM check or layout test.** A reply proves only its own operation. It cannot certify the next pool, unknown cue data, or releasability.
- **Copy values from arbitrary sequences.** This loses recipe ownership and may incorporate tracking or direct data. A narrowly validated inspector or omission is preferable.
- **Treat a drawing or musical score as live proof.** The stage projects synthetic coordinates. The legacy drop benchmark exercises a different detector. Keep the tests, qualify their claims.
- **Rewrite the entire application.** The existing command allowlist, fake transports, working rehearsal, explicit manual choices and tested recovery paths are valuable. Replace specific weak assumptions at their boundaries.

## What was checked

The [baseline](BASELINE.md) matches 262 source and documentation files in the scoped trees. The installed archive matched all 113 staged comparisons. All 83 declared model shards and three worklets matched the installed archive. The separate helper directory also matched. The ordinary Node suite passed 502 tests with zero failures or skips. All three audio scripts passed within their limited scenarios. One packaged UI pass timed out during handover and the rerun passed. Three unchanged browser journeys used obsolete labels and failed. Private copies with updated expectations passed. That is an open coverage gap. No original tests were rewritten.

[Controls](CONTROLS.csv) lists 375 JSX sites and ten shortcut or menu entries, including templates and conditional paths. [Coverage](COVERAGE.md) maps screens and historical claims. The [journey log](JOURNEYS.md) distinguishes installed Electron, browser tests, simulations and source review. Six playback panels fitted five sizes in the ordinary isolated checks. Stress cases still clipped text or hid focus. The muted two-minute wall-clock exercise is a short test. Six simulated hours cannot establish real endurance.

**Still open** — current physical desk version, session, show, pool and OSC configuration, onPC programming and cook on a disposable show, reference visibility and logging on real hardware, rig orientation and aim, release behavior during failure, real Dante and DJ hardware, listening on representative music, extended endurance, accessibility with assistive technology and operator acceptance. Installed onPC 2.5.1.1 identifies the local documentation target. There was no new physical desk readback, live cue, remote programming, installation, real player conflict, user-profile edit or operator approval. No candidate has been built.

## How to read the records

One lead and two fresh reviewers assessed every original candidate. [Lead](reviews/lead.md) · [V1 console and reliability](reviews/V1.md) · [V2 operator and product](reviews/V2.md). The searchable list keeps original findings, proposed fixes, tradeoffs, dependencies, exact pass and failure cases, dissent and uncertainty together. A research filename and line number identify the case in its original context. Probe paths are relative to the project root and remain local. The owner is the research area, not an assignment to implement.

P0 means contain a credible unintended action, loss of control, destructive change or misleading protection first. P1 covers a broken essential task or material unresolved risk. P2 covers repeated friction. P3 is optional. Field frequency is unknown. Evidence first, then severity, reproducibility, prerequisites and effort inform priority. A simulated action proves the application behavior at that boundary. Physical consequences remain open. Research grades and initial priorities may differ from the final judgment. The resolution and recommended change govern.

S is up to two engineering days, M is three to five, L is one to two weeks, XL is multiple weeks. Estimates assume one engineer familiar with the code and existing test doubles. Work overlaps. Separate the cost of profile and plugin migration from implementation. Backing up and restoring an unchanged draft is low effort. Reconciling unknown old desk objects, proving component identity or testing changes on isolated hardware can add substantial time. Rollback restores offline state only.

116 original records · 348 individual assessments · 114 distinct findings · **P0** 29 · **P1** 68 · **P2** 17

50 combined records include an amendment, an evidence request or a different rating. Priorities differed for 8 original candidates. See each row’s resolution and original votes in the [searchable edition](Review.html). P0 includes urgent investigations. It is not a count of physical incidents.

**Consolidation.** R07-03 and R06-07 are the same exclusion failure. R12-02 and R02-08 are the same receiver ownership problem at different lifecycle points. Each pair retains both IDs, both regression scenarios and all votes. R01-06 covers duplicate or impossible choices, R03-07 owns the White claim. R02-03 owns changes to the destination and R08-07 owns late edits at the same destination. The unprotected dimmer is R06-03, while R05-05 is the broader authoring decision.

**Decisions with unresolved evidence.** I prioritized blocking unknown selective aim and enabling takeover from the Dante dialog. I also prioritized renderer loss and potential unintended audio as urgent containment investigations. I retained P1 on stale layout display because the late press was ignored in that experiment, while the independent accepted-press defects remain P0. The reviewers’ differing priorities remain in the register. MA tracking, Aura personality coverage and real duplicate player behavior require separate evidence. V2 preferred P2 for bounded catalogue queries. I kept R12-09 at P1 because the main process also handles console traffic. Its performance impact still needs measurement. No vote substitutes for those observations.

### Study index

- [R01 · Sequences and counts](research/R01.md) · 7 candidates
- [R02 · Connection and verification](research/R02.md) · 8 candidates
- [R03 · Recipes and output](research/R03.md) · 7 candidates
- [R04 · Layout and plugins](research/R04.md) · 14 candidates
- [R05 · Aim and source routing](research/R05.md) · 7 candidates
- [R06 · Fixture protection](research/R06.md) · 8 candidates
- [R07 · Stage and 3D](research/R07.md) · 7 candidates
- [R08 · Settings and storage](research/R08.md) · 11 candidates
- [R09 · Playback and access](research/R09.md) · 9 candidates
- [R10 · Audio and Dante](research/R10.md) · 7 candidates
- [R11 · Music and lights](research/R11.md) · 12 candidates
- [R12 · Release and reliability](research/R12.md) · 12 candidates
- [R13 · DJ bridge](research/R13.md) · 7 candidates

## Decisions in dependency order

| ID | Topic | Recommendation | Tradeoff |
|---|---|---|---|
| D01 | Proof required before live output | Tie permission to the current station, session, show, pool, inventory, response time and dedicated masters. Any unsupported proof keeps that path offline. | More checks and some older setups may need manual review. |
| D02 | Programming and removal | Guard each change on the desk, enforce the same preflight on exports, stop safely at known boundaries and retain uncertain objects. | Longer builds and fewer automatic cleanup options. |
| D03 | Momentary effects and recovery | Require independent expiry for momentary effects and keep manual takeover guidance available after a renderer failure. | Some effects may need a supported desk helper or stay unavailable. |
| D04 | Connection and status | Show the actual return path, distinguish route, reply and permission, cancel stale reads and release abandoned ports. | More explicit statuses, fewer silent retries. |
| D05 | Sequence allocation and reuse | Allocate only used roles from the requested free slot, preserve changed generations, recheck matching ones and test release semantics. | Uses some space to preserve previous programming. |
| D06 | Fixture permissions and calibration | Prove each member and mode, prevent overlap with protected groups and suspend mismatched calibration. | More preparation for mixed or incompletely described groups. |
| D07 | Aim and attribute routing | Expose each allowed source and destination, clear overrides explicitly, withhold movement without approved aim and label actual colour results. | Selective mappings require coverage data. Inspecting existing cue references adds work. |
| D08 | Desk layout ownership and feedback | One controller session, current display revision, explicit action acknowledgment and a visible stale state. Distinguish refresh from resend. | Requires coordinated plugin and app versions. |
| D09 | Layout installation and cleanup | Use validated drafts, forward allocation, receipts for partial installs, intentional install and preservation of shared resources. | Old installs may remain beside replacements until reviewed. |
| D10 | Stage and 3D rehearsal | First repair the schematic and the A/B comparison. Use the console viewer for focus checks. Treat a full geometry viewer as a separate option. | True geometry requires a separate data and validation project. |
| D11 | Setup integrity and comparison | Validate and back up versions, reject stale replacements, show exact differences and recover from failed saves. | Requires migrations and additional recovery screens. |
| D12 | Settings and live overrides | Separate saved setup, machine, draft and run controls. Preserve effect bans. Restore temporary fields independently. | Explicit Apply and Save actions remain distinct. |
| D13 | Playback and accessibility | Keep six panels, visible keyboard focus, permanent handover, readable status and scoped shortcuts. | Secondary labels may need expansion for full text. |
| D14 | Audio routing and monitoring | Revalidate every route and lock, stop retries on request, mute lost speakers and report uncertain flow release. | Changed routes need deliberate reselection. |
| D15 | Input health and gain | Drive Auto only from contiguous delivered blocks. Distinguish loss from silence and cap analysis gain independently of monitoring. | Less boost until a clean signal returns. |
| D16 | Player identity and Track Data | Keep passive timing independent. Qualify active reader conflicts, track identity, timeout and query feedback. | Some devices may provide tempo only. |
| D17 | Phrase guidance and remembered looks | Keep Warnings only, avoid false pullbacks, fall back to audio and save only what is visible and compatible. | Older looks may need approval before recall. |
| D18 | Night limits, blackout and colour | Enforce creative limits on every automatic section. Restore the right identity and respect exclusions and real palette variety. | May reduce effect density and colour variety when little is mapped. |
| D19 | Musical detection and evaluation | Measure the actual playback path. Validate drum and drop decisions against positive and negative material. Keep manual overrides. | Greater precision may miss real events. Musical judgments require listening. |
| D20 | Desktop lifecycle and permissions | Keep inputs until committed exit, restrict IPC and bound fixture lookups away from console traffic. | Requires packaged fault tests and may limit some slow lookups. |
| D21 | Release tests and reproducibility | Verify frozen inputs, packaged inference, worklets, plugins and helpers. Run isolated operator workflows on every candidate. | Slower builds and more demanding release gates. |
| D22 | Compatibility and delivery | Keep the profile identity and a verified rollback, replace one-off installer assumptions and resolve component declarations before distribution. | Delivery decisions depend on the target machine and whether distribution is requested. |

## Complete reconciled list

Expand the ID in [Review.html](Review.html) for the case, remedy, alternative, acceptance, migration, reviewer evidence and decision status. The [CSV](FINDINGS.csv) contains the same details for offline use. Each row also links to the original research in case the browser does not support local HTML.

| Finding | Priority | Decision | What happens | Recommended change | Effort |
|---|---|---|---|---|---|
| [R01-01](Review.html#R01-01) · [case](research/R01.md) | P0 | D01 | Build can claim another programmer’s extra cue | Compare exact IDs, counts and assignments at every stage. Quarantine surplus. | M |
| [R02-01](Review.html#R02-01) · [case](research/R02.md) | P0 | D01 | ARM and removal can target another pool or a same-named copy | Bind the station, session, show generation, DataPool, endpoint and program to proof. Invalidate all dependent actions together. | L |
| [R02-02](Review.html#R02-02) · [case](research/R02.md) | P0 | D01 | Delayed heartbeat can extend output after the last reply has expired | Timestamp receipt, order ping generations and expire independently of IPC settlement. | M |
| [R03-01](Review.html#R03-01) · [case](research/R03.md) | P0 | D01 | Verify accepts a changed recipe or foreign cue content | Check ordered recipe and cooked references, direct data, commands and edits. Require fresh provable ownership to play. | L |
| [R03-05](Review.html#R03-05) · [case](research/R03.md) | P0 | D01 | A speed master can acquire another show dependency | Verify dedicated users and matching slot before labels, BPM, reset or release. | L |
| [R03-02](Review.html#R03-02) · [case](research/R03.md) | P0 | D02 | Remove can delete changed or shared objects | Retain by default. Allow removal only with per-operation desk identity and dependency checks. | L |
| [R03-03](Review.html#R03-03) · [case](research/R03.md) | P0 | D02 | Leaving Preview during Build exposes programmer commands | Guard each step at the desk including selection and cleanup. Stop on lost state and require confirmed outcomes. | L |
| [R03-06](Review.html#R03-06) · [case](research/R03.md) | P0 | D02 | Exported Build can start with missing source groups | Embed the same source and destination preflight as the wizard. Abort before the first write. | M |
| [R03-04](Review.html#R03-04) · [case](research/R03.md) | P0 | D03 | A lost release can leave a momentary effect running | Require bounded local expiry on the desk and release feedback. Distinguish latched looks. Always latch Take Over locally. Withhold misdirected cleanup and show the original target until resolved. | L |
| [R12-03](Review.html#R12-03) · [case](research/R12.md) | P0 | D03 | Renderer loss leaves no independent recovery instructions | Invalidate the sender, persist unresolved states and show a native manual-takeover notice on crash or hang. | M |
| [R06-01](Review.html#R06-01) · [case](research/R06.md) | P0 | D06 | Mixed groups can conceal a non-lighting device | Require every member to be classified and approved for its role. Block mixed and unknown groups by default. | L |
| [R06-02](Review.html#R06-02) · [case](research/R06.md) | P0 | D06 | A held artist key can still belong to an active group | Intersect actual fixture and subfixture IDs across all protected and active selections before Build and ARM. | L |
| [R06-03](Review.html#R06-03) · [case](research/R06.md) | P0 | D06 | Clearing Dimmer still generates full intensity and strobe | Separate capabilities from permission. Apply effective per-group allowlists to every layer including Base and Hit. | M |
| [R05-01](Review.html#R05-01) · [case](research/R05.md) | P0 | D07 | Import silently adds unreviewed aim targets | Require approval of the entire effective per-group list and freeze it for Build. | M |
| [R05-02](Review.html#R05-02) · [case](research/R05.md) | P0 | D07 | Clearing the visible aim or unticking import can retain old routes | Represent inherit, explicit list and none separately. Invalidate affected checks on clear. | M |
| [R05-03](Review.html#R05-03) · [case](research/R05.md) | P0 | D07 | Existing preset checks accept incompatible fixtures | Validate member coverage, mode and pool for every source before cooking and again at Verify. Block unknown motion destinations before any writes. | L |
| [R05-04](Review.html#R05-04) · [case](research/R05.md) | P0 | D07 | Movement can be generated without an approved base aim | Omit motion for groups with no approved base aim in every generated variant. | M |
| [R04-01](Review.html#R04-01) · [case](research/R04.md) | P0 | D08 | Remote presses can work without a registered layout | Require a verified install, fresh session and acknowledgement for every remote action. | M |
| [R04-02](Review.html#R04-02) · [case](research/R04.md) | P0 | D08 | Delayed or competing frames can take back the desk panel | Issue one explicit controller lease, pin the reply endpoint and reject retired sessions before state changes. | L |
| [R04-03](Review.html#R04-03) · [case](research/R04.md) | P0 | D08 | A restarted plugin can lose the next blackout press | Handshake a new plugin instance, reject presses until acknowledged and show a restart warning. | M |
| [R04-04](Review.html#R04-04) · [case](research/R04.md) | P0 | D08 | A late toggle can undo a newer operator decision | Send desired state, event ID and displayed revision. Reject old revisions and confirm outcomes. | M |
| [R04-07](Review.html#R04-07) · [case](research/R04.md) | P0 | D08 | Relinking may invoke an unverified plugin with matching labels | Require an independent check of the actual plugin contents. If unavailable, block automatic invocation. | L |
| [R04-05](Review.html#R04-05) · [case](research/R04.md) | P0 | D09 | Removal deletes targets used by other layouts | Inspect inbound references at removal, keep every shared or uncertain object. | L |
| [R04-06](Review.html#R04-06) · [case](research/R04.md) | P0 | D09 | A previous remove request can delete a reinstallation | Use a fresh install identity, one-use removal authorization and current pool check. | L |
| [R08-01](Review.html#R08-01) · [case](research/R08.md) | P0 | D12 | Changing genre priority can remove Band and both automatic effect exclusions | Change only context weights. Publish policy and dashboard state together, with explicit differences from the stored setup. | S |
| [R09-01](Review.html#R09-01) · [case](research/R09.md) | P0 | D13 | Enter changes a genre completely hidden behind Director cues | Close or reposition the popover when focus leaves and keep takeover reachable. | S |
| [R09-02](Review.html#R09-02) · [case](research/R09.md) | P0 | D13 | Opening Dante takes away the one-action handover | Keep one common output and takeover strip in every playback dialog including Dante. | S |
| [R10-02](Review.html#R10-02) · [case](research/R10.md) | P0 | D14 | Preview stays active when its output disappears | Mute and close both preview and monitor on lost or ambiguous sink. Require explicit restart. | M |
| [R11-01](Review.html#R11-01) · [case](research/R11.md) | P0 | D18 | A quiet breakdown starts effects above the night limits | Enforce ceilings on every automatic section after shaping and reconcile captured locks explicitly. | S |
| [R01-05](Review.html#R01-05) · [case](research/R01.md) | P1 | D02 | A large Build exceeds its own batching target | Bound complete cue transactions with verified checkpoints and size estimates. | L |
| [R02-03](Review.html#R02-03) · [case](research/R02.md) | P1 | D04 | Import can contact the previous desk and reuse its groups | Invalidate reads, cached candidates and pending Apply immediately on edit. | M |
| [R02-04](Review.html#R02-04) · [case](research/R02.md) | P1 | D04 | Check Network can show the wrong return path | Use the socket route for all callbacks and display an explicit verified override. | M |
| [R02-05](Review.html#R02-05) · [case](research/R02.md) | P1 | D04 | A hostname or conflicting reply can obscure which station answered | Resolve and pin the numeric peer, reject conflicting reply identities. | M |
| [R02-06](Review.html#R02-06) · [case](research/R02.md) | P1 | D04 | A delayed Verify blocks retry beyond the expected deadline | Set an end-to-end deadline, cancel subscriptions and ignore late completions. | S |
| [R02-07](Review.html#R02-07) · [case](research/R02.md) | P1 | D04 | Preflight can pass a lost console and misdirect troubleshooting | Present local socket, last response and authorized show separately with expiry. | S |
| [R02-08](Review.html#R02-08) · [case](research/R02.md) | P1 | D04 | An abandoned console check can leave its receiver open | Close late servers, keep an error listener and serialize retry. Tie receiver ownership and async completions to one live window generation and tear down on loss. | M |
| [R01-03](Review.html#R01-03) · [case](research/R01.md) | P1 | D05 | Rebuilds lose sight of older libraries and their cost | Keep immutable per-build receipts and re-verify unchanged generations before reuse. | L |
| [R01-04](Review.html#R01-04) · [case](research/R01.md) | P1 | D05 | A static show requires two speed masters and drives both | Compile a master dependency list and claim only used roles through every layer. | M |
| [R01-07](Review.html#R01-07) · [case](research/R01.md) | P1 | D05 | Inherited tracking may change the intended movement | Inspect effective tracking, priority and release on a scratch show before choosing explicit per-layer settings. | M |
| [R08-06](Review.html#R08-06) · [case](research/R08.md) | P1 | D05 | Applying suggested numbers retains previous hidden pool addresses | Replace allocation as a single object, show the resulting checked destinations and invalidate stale plans. | S |
| [R06-04](Review.html#R06-04) · [case](research/R06.md) | P1 | D06 | A repatch can leave unsupported movement in the plan | Recompute per-member supported attributes on fresh reads and invalidate plans on changed capabilities. | M |
| [R06-05](Review.html#R06-05) · [case](research/R06.md) | P1 | D06 | Online lookup can label fallback data with the requested mode | Require exact mode matching and show the actual source, missing axes and confidence. | M |
| [R06-06](Review.html#R06-06) · [case](research/R06.md) | P1 | D06 | Some Aura wash modes still look like effect devices | Collect mode-specific readbacks, match exact verified light-only macros and retain independent exclusions. | M |
| [R06-08](Review.html#R06-08) · [case](research/R06.md) | P1 | D06 | A changed rig can silently reuse calibration | Tie curves to versioned rig fingerprints. Preserve old curves as inactive drafts for review. | M |
| [R01-06](Review.html#R01-06) · [case](research/R01.md) | P1 | D07 | Colour and beam choices can resolve to identical or unsupported looks | Hide unsupported optics and group identical recipes only where tracking and timing match. Preserve logical names and show missing mappings. | M |
| [R03-07](Review.html#R03-07) · [case](research/R03.md) | P1 | D07 | All White may leave the palette unchanged or select red | Derive labels and preview from actual lines, require an explicit white mapping to promise white. | M |
| [R05-05](Review.html#R05-05) · [case](research/R05.md) | P1 | D07 | Capability checkboxes cannot express who controls an attribute | Build the routing matrix with source, permission, inherited defaults, owner, preview, diff and undo. | L |
| [R04-11](Review.html#R04-11) · [case](research/R04.md) | P1 | D08 | Test success does not establish usable controls | Distinguish display acknowledgement from position, visibility, mask and press validation. | M |
| [R04-12](Review.html#R04-12) · [case](research/R04.md) | P1 | D08 | The desk can look live after disarm | Expire desk controls quickly and mark the entire layout stale, with best-effort close. | M |
| [R04-13](Review.html#R04-13) · [case](research/R04.md) | P1 | D08 | White, Freeze and Resync hide the actual playback effect | Separate display refresh and resend, label input freeze and show actual Hit semantics. | M |
| [R04-08](Review.html#R04-08) · [case](research/R04.md) | P1 | D09 | A plugin call without arguments can rebuild a layout | Make default invocation show status and require explicit install intent. | S |
| [R04-09](Review.html#R04-09) · [case](research/R04.md) | P1 | D09 | Occupied numbers jump backward | Scan forward from the requested address and stop on exhaustion without wrapping. | S |
| [R04-10](Review.html#R04-10) · [case](research/R04.md) | P1 | D09 | A partial install can block every retry | Preflight all resources, journal each confirmed write and resume only an exact partial match. | L |
| [R04-14](Review.html#R04-14) · [case](research/R04.md) | P1 | D09 | Invalid pool edits can throw during render | Keep number fields as validated drafts and make generation failure recoverable. | S |
| [R06-07](Review.html#R06-07) · [case](research/R06.md) | P1 | D10 | Rehearsal can promote an excluded fixture to Hero | Share exclusion logic across proposal, preview and Build, with a visible held marker. | S |
| [R07-01](Review.html#R07-01) · [case](research/R07.md) | P1 | D10 | Changing the position preset leaves the same apparent aim | Display actual preset bindings and mark coordinates unknown without measured geometry. | XL |
| [R07-02](Review.html#R07-02) · [case](research/R07.md) | P1 | D10 | Second half changes the hero in the list while the proposal lights the first half | Feed the selected half into the same composition and palette calculation as the list. | S |
| [R07-05](Review.html#R07-05) · [case](research/R07.md) | P1 | D10 | Stage entry can disappear or open on an empty grid | Keep a visible Stage entry with prerequisites, mapping link and offline sample. | S |
| [R08-02](Review.html#R08-02) · [case](research/R08.md) | P1 | D11 | A damaged autosave can prevent startup or be replaced by an empty show | Quarantine unreadable data, start offline recovery and preserve the original bytes. | M |
| [R08-03](Review.html#R08-03) · [case](research/R08.md) | P1 | D11 | Opening newer data can downgrade its schema and retain unexpected fields | Reject newer schemas read-only and allowlist durable fields in known versions. | M |
| [R08-04](Review.html#R08-04) · [case](research/R08.md) | P1 | D11 | A failed autosave leaves the current setup different from the one that reopens | Display dirty or failed state, retain the previous good save and offer Save As and retry. | M |
| [R08-05](Review.html#R08-05) · [case](research/R08.md) | P1 | D11 | A saved setup can pass comparison then break the Lights editor | Validate and normalize every nested record before replacing the draft. Report conflicts. | M |
| [R08-07](Review.html#R08-07) · [case](research/R08.md) | P1 | D11 | An old import review or late fixture lookup can replace newer edits | Bind requests to setup, row ID, edit generation and endpoint. Discard outdated results. | M |
| [R08-08](Review.html#R08-08) · [case](research/R08.md) | P1 | D11 | Compare hides the actual change and opening replaces the only draft | Show semantic diffs and retain a restorable copy of the replaced draft. | M |
| [R09-03](Review.html#R09-03) · [case](research/R09.md) | P1 | D13 | Lock setup cuts off the connection status | Reserve minimum header status space and collapse secondary navigation first. | S |
| [R09-07](Review.html#R09-07) · [case](research/R09.md) | P1 | D13 | Blackout can engage behind Tools without feedback in the dialog | Mirror active blackout in every foreground strip and expose a distinct restore gesture. | S |
| [R08-11](Review.html#R08-11) · [case](research/R08.md) | P1 | D14 | Setup lock leaves a second input-switch path open | Apply the same session and route checks to all switches. Explain how to unlock. | S |
| [R10-01](Review.html#R10-01) · [case](research/R10.md) | P1 | D14 | Saved direct TX can open the wrong feed | Pin device and channel identities. Recheck labels and route on start and require reselection if changed. | M |
| [R10-04](Review.html#R10-04) · [case](research/R10.md) | P1 | D14 | Receiver level sweeps bypass the individual patch check | Pass immutable RX identities for each sweep pair, recheck both patches and discard stale meter updates. | M |
| [R10-05](Review.html#R10-05) · [case](research/R10.md) | P1 | D14 | A disconnected Mac input keeps retrying with no Stop control | Separate requested, retrying and capturing states. Give Stop to every pending start and cancel late grants. | S |
| [R10-07](Review.html#R10-07) · [case](research/R10.md) | P1 | D14 | Stop cannot report a failed temporary flow release | Track owned handles through bounded release, show requested, failed or unknown, and check before retry. | M |
| [R10-03](Review.html#R10-03) · [case](research/R10.md) | P1 | D15 | Packets can raise Auto even when analysis receives nothing | Base health and automatic gain on fresh, contiguous delivered blocks. Show gaps separately from silence. | M |
| [R13-01](Review.html#R13-01) · [case](research/R13.md) | P1 | D16 | Track Data can contest a real deck joining later | Default to passive. Require a planned reserved number and tested conflict withdrawal before allowing active metadata. | M |
| [R13-02](Review.html#R13-02) · [case](research/R13.md) | P1 | D16 | Pairing a deck does not resolve an ambiguous metadata source | Refuse ambiguous analysis, clear guidance and display both conflicting sources. Preserve independent pinned beats when valid. | M |
| [R13-03](Review.html#R13-03) · [case](research/R13.md) | P1 | D16 | Replacing media can leave the preceding grid attached | Scope metadata to a media and load generation and clear cached fields on uncertain identity. | M |
| [R13-04](Review.html#R13-04) · [case](research/R13.md) | P1 | D16 | A stalled helper can retain discovery after reporting ready | Add a parent watchdog, orderly termination, recovery indication and one verified passive owner. | M |
| [R13-05](Review.html#R13-05) · [case](research/R13.md) | P1 | D16 | Starting Track Data can change a device's role | Preserve the device type on delegation and exclude unknown roles until identified. | S |
| [R08-09](Review.html#R08-09) · [case](research/R08.md) | P1 | D17 | Track memory survives incompatible colour changes | Include route and palette signatures and make old recalls suggestions until checked. | M |
| [R11-06](Review.html#R11-06) · [case](research/R11.md) | P1 | D17 | A track with no phrases or saved look suppresses ordinary variation | Only activate guidance for actionable metadata. Preserve normal audio decisions and visible warnings on loss. | S |
| [R11-07](Review.html#R11-07) · [case](research/R11.md) | P1 | D17 | A short forward seek can issue the one-beat pullback | Validate grid progress against elapsed time, speed and measured jitter. Reacquire after a stable interval. | S |
| [R11-08](Review.html#R11-08) · [case](research/R11.md) | P1 | D17 | Retrying discovery can change Warnings only back to Follow phrases | Separate saved intent from reader lifecycle. Reconnect in the last chosen mode with fresh data. | S |
| [R11-09](Review.html#R11-09) · [case](research/R11.md) | P1 | D17 | Remember Look saves unseen movement and chase during an intro | Save the effective visible layers and separate variants including explicit off states. Preview recall differences. | M |
| [R11-02](Review.html#R11-02) · [case](research/R11.md) | P1 | D18 | Retiring Rock during blackout can restore the old Rock cue | Refresh the pending identity in blackout without sending, then resolve manual locks before restore. | S |
| [R11-11](Review.html#R11-11) · [case](research/R11.md) | P1 | D18 | Wada excludes a colour that standard fallback immediately restores | Resolve exclusions against every effective palette and require an explicit exception or omitted role on exhaustion. | M |
| [R11-03](Review.html#R11-03) · [case](research/R11.md) | P1 | D19 | Repeated pitched notes can satisfy the Rock drum check | Use corroborating transients and sustained confidence. Evaluate drums and the full classifier on labelled songs separately. | M |
| [R11-04](Review.html#R11-04) · [case](research/R11.md) | P1 | D19 | A drumless tonal transition can trigger a high-restraint flash and strobe | Separate an explicit automatic-effects ban from restraint. Test independent percussive and structural evidence on returns. | M |
| [R11-05](Review.html#R11-05) · [case](research/R11.md) | P1 | D19 | The drop score tests a different detector while playback misses all three reference events | Measure the real playback chain with timed positives, false positives and command traces. Keep the legacy score separate. | M |
| [R12-01](Review.html#R12-01) · [case](research/R12.md) | P1 | D20 | Cancelling Quit can leave playback without its inputs | Separate quit request, approval and committed cleanup, with idempotent shutdown. | M |
| [R12-08](Review.html#R12-08) · [case](research/R12.md) | P1 | D20 | Console, setup and media requests use inconsistent permission checks | Centralize IPC checks for the current trusted frame, schemas and relevant authority. Restrict permission to requested audio. | M |
| [R12-09](Review.html#R12-09) · [case](research/R12.md) | P1 | D20 | Fixture lookup can occupy the same process that carries console traffic | Bound total time, bytes and parsing work, handle aborts and isolate lookups from output IPC. | M |
| [R12-05](Review.html#R12-05) · [case](research/R12.md) | P1 | D21 | Partial genre model passes the release check | Validate every declared path and digest before packaging. Run a packaged offline inference check. | M |
| [R12-06](Review.html#R12-06) · [case](research/R12.md) | P1 | D21 | A package can pass checks with a stale renderer or missing external assets | Build from a frozen tree, compare source and artifact manifests including external resources and exercise plugin export. | M |
| [R12-10](Review.html#R12-10) · [case](research/R12.md) | P1 | D21 | Three UI scripts fail on obsolete labels outside the passing Node suite | Use accessible stable locators and assert actual states in a mandatory isolated packaged regression suite. | M |
| [R12-12](Review.html#R12-12) · [case](research/R12.md) | P1 | D21 | A private test profile still competes for the console reply port | Separate offline simulations from hardware scripts. Inject test endpoints and prohibit external transport in default runs. | S |
| [R12-04](Review.html#R12-04) · [case](research/R12.md) | P1 | D22 | Standard packaging changes which setups and recovery record appear | Keep bundle and profile identity stable. Show the data path and provide explicit copy-based migration with no output authority. | M |
| [R12-07](Review.html#R12-07) · [case](research/R12.md) | P1 | D22 | Reusing the historical installer can bypass its safety checks | Retire the old procedure. Use explicit error paths, verified backup and same-volume replacement only when requested. | M |
| [R13-06](Review.html#R13-06) · [case](research/R13.md) | P1 | D22 | Bundled Beat Link has conflicting license declarations | Resolve exact component versions, notices and source availability before redistribution and verify the assembled package. | M |
| [R01-02](Review.html#R01-02) · [case](research/R01.md) | P2 | D05 | Six unused slots can move a two-sequence show | Show exact active destinations and gaps. Allocate only active roles in checked order. | M |
| [R05-07](Review.html#R05-07) · [case](research/R05.md) | P2 | D07 | No source picker for a programmer's existing sequence | Offer explicit preset bindings first, then an opt-in inspector for traceable cue lines only. | L |
| [R05-06](Review.html#R05-06) · [case](research/R05.md) | P2 | D10 | Focal setting and Audition give no route to real target selection | Label creative notes and show the actual effective target next to both studies. | M |
| [R07-04](Review.html#R07-04) · [case](research/R07.md) | P2 | D10 | B current mixes unapplied placement with the active decision | Separate saved, draft and active geometry and label each side of A/B. | M |
| [R07-06](Review.html#R07-06) · [case](research/R07.md) | P2 | D10 | Play can advance without any beam travel | Show motion source, still state, brightness-only playback and budget pause. Provide deterministic scrub. | S |
| [R07-07](Review.html#R07-07) · [case](research/R07.md) | P2 | D10 | Two groups at centre can look like one | Show a stack count and accessible selection or offer explicit spread in draft. | S |
| [R12-11](Review.html#R12-11) · [case](research/R12.md) | P2 | D11 | Export ratings and CSV give no recovery path on save failure | Use one atomic save result contract for ratings and CSV, distinguish Cancel, show destination and Retry. | S |
| [R08-10](Review.html#R08-10) · [case](research/R08.md) | P2 | D12 | The operator cannot see which copy will change | Give each setting one owner and show which copy will change with reset or Undo. | M |
| [R09-05](Review.html#R09-05) · [case](research/R09.md) | P2 | D12 | A temporary cue can become permanent for the run when switching to Band | Track temporary changes per field, preserve explicit manual edits and retain Undo for unaffected fields. | M |
| [R09-04](Review.html#R09-04) · [case](research/R09.md) | P2 | D13 | A permitted signature name runs off the right edge | Give countdown fixed space and constrain only the name with full accessible text. | S |
| [R09-06](Review.html#R09-06) · [case](research/R09.md) | P2 | D13 | A mouse handover leaves Space on Resume Preview | Move pointer focus to a neutral status after handover and preserve keyboard focus on keyboard activation. | S |
| [R09-08](Review.html#R09-08) · [case](research/R09.md) | P2 | D13 | Single-letter and digit shortcuts remain active on unrelated buttons | Offer performance shortcut mode with clear scope, remapping or disable and focus rules. | S |
| [R09-09](Review.html#R09-09) · [case](research/R09.md) | P2 | D13 | Console Done loses the keyboard return point | Restore focus to the invoker or a surviving neutral control on all close paths. | S |
| [R10-06](Review.html#R10-06) · [case](research/R10.md) | P2 | D15 | Auto can leave analysis at twice its stated limit | Normalize first when enabling Auto. Clamp every update, preserve manual gain separately and display changes. | S |
| [R13-07](Review.html#R13-07) · [case](research/R13.md) | P2 | D16 | No grid can mean a failed query or missing analysis | Show per-field status with bounded retries, sanitized errors and passive timing retained. | S |
| [R11-10](Review.html#R11-10) · [case](research/R11.md) | P2 | D18 | The chorus can call another Wada cue with the same colours | Choose contrast by ordered recipe signature and omit redundant calls when no alternate exists. | S |
| [R11-12](Review.html#R11-12) · [case](research/R11.md) | P2 | D19 | The default restraint comparison includes a manual Drop that the operator comparison excludes | Require explicit input and label manual events separately in every comparison fixture. | S |
