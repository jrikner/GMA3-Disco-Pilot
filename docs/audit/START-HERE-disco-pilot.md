# Disco Pilot · From operator audit to a verified fix

**Owner** Jonathan Rikner · **Prepared** 17 December 2026 · **Workspace** `/Users/JonathanRikner/Documents/New project`

> **Resume here.** Jonathan stopped the previous attempt before the research team launched. He then requested this handoff. No new audit, triage, product decisions or fixes are complete. When Jonathan tells a fresh session to execute this handoff, start at Phase 1. Do not treat receiving this document alone as consent to change the app or the desk.

## The brief in Jonathan’s words

> the app feels so unfinished with not working functions here and there, ma connection feels off (why do we need so many sequences IE?), layout feels wrong, doesnt feel like it references only to recipes, hard to pick where things are going to point/ what sequences to use as attributes, the settings feels all over and unclear, 3d not working and so on.

> Orchestrate how many subagents you want for research and exploring, they report to you, you and 2 more agents go through, review and make the list with what AND how to fix/improve/develop and so on. Triage everything so its good and actually working between you 3.

> Then you give me the full list with your suggestions and then question one by one with multi selection answers so i can pick.
>
> Then you implemene

He stressed **MANY** research agents. He wants the full chain from audit through team triage, his own triage, implementation and verification. The operator’s test is simple. Before pressing anything, he should know which fixtures will change, what will control them, where they will point, what the desk will store or play, and how to get control back.

| Phase | Who works | What ends the phase |
|---|---|---|
| 1. Establish the baseline | Lead | Installed build, source, applicable MA version and safe test environment identified |
| 2. Research and reproduce | Lead and 12 separate research agents | 12 evidence reports, an inventory of workflows and a list of unanswered questions |
| 3. Triage | Lead and two fresh independent reviewers | One reconciled list with evidence, recommendations, alternatives and acceptance tests |
| 4. Jonathan’s triage | Lead and Jonathan | Complete list delivered first, selections recorded one question at a time |
| 5. Implement | Lead and scoped workers as appropriate | Only selected changes, reviewed against the agreed outcomes |
| 6. Verify and deliver | Lead and both reviewers | Evidence for the integrated build, explicit gaps, recoverable installation if requested |

**The first user decision comes after delivery of the full reviewed list.** Do not begin product edits, feature prototypes in the active app, migrations or actual desk programming during research. Disposable tests, diagrams, isolated proof-of-concept calculations and reports are appropriate. If paused, record where to resume. Never infer approval from elapsed time.

## 1 · Establish what Jonathan actually runs

### Read first

1. Read the current user instructions, applicable AGENTS instructions and installed `codebase-memory` skill. In this workspace its location was `~/.codex/skills/codebase-memory/SKILL.md`. Use the graph for structural exploration. Check project freshness and path coverage, verify findings against source, and pass the graph context to each researcher. Prior project key was `Users-JonathanRikner-Documents-New-project`. Generated Lua, packaged assets, dynamically dispatched worklets and hardware behavior need direct inspection.
2. Read [operator guide](../operator-guide.md), [earlier audit](app-audit.md), [design handoff](../design-execution-handoff.md), [design direction](../design-direction-plan.md), [Dante notes](../dante-input-handoff.md), [Pro DJ Link notes](../pro-dj-link-handoff.md), [phrase lighting](../phrase-lighting.md), [glossary](../../GLOSSARY.md) and [README](../../README.md). Treat them as claims to test. Record what earlier reports got right, what has been fixed, what regressed and what remains unverified. Read relevant ADRs and local release evidence too.
3. Identify the running executable, bundle identity, app resource hash and any newer work across local branches, worktrees and uncommitted files. Record discrepancies before selecting the audit target. If a newer build exists, audit what Jonathan runs and distinguish any source-only fixes. Preserve everything outside scope.

### Verified handoff baseline

| Item | Value at handoff |
|---|---|
| Installed Apple Silicon app | `/Applications/Disco Pilot Layout Sync.app` |
| Bundle ID used by Compact packaging | `com.jrikner.discopilot.layoutsync1215` |
| Installed `Contents/Resources/app.asar` SHA-256 | `a289791e42ed7d369b598a6bacec20479d22728b803a618e4928f643696b50a4` |
| Signed local DMG, no notarization | `/Users/JonathanRikner/Downloads/Disco Pilot Compact - Apple Silicon.dmg` |
| DMG SHA-256 | `6713cc328677040665815268c2ad4dd9107609565eac2fdb93b016fd045230fd` |
| Local source checkpoint | `codex/disco-compact-panels` at `887f8b0f27d0104e1913c44f7d88e045e5a0b160` |
| Actual checkout | Dirty `feat/dj-link` at `1bd33d9f5aedf3170997c731d24f4027be96d7d4`. Its HEAD predates important work. |
| Previous local evidence | `release/compact/evidence/` including `combined.sha256`, `contents.log`, `unit.log`, `fit.log`, `native-*.log`, screenshots and signatures. The `release/` tree is Git-ignored. |

The two hashes above were rechecked while writing this document. The contents of 262 files across the roots below matched the Compact checkpoint before adding this handoff. This was a byte comparison including untracked files. It does not cover every generated asset. A plain Git diff can incorrectly make untracked source look absent. Do not reset, clean, switch or stash the working tree, copy a whole older checkout over it, or build from HEAD and call it current. Keep this brief available even if a separate worktree is used.

Read-only preflight from the project root, suitable for a new session on this Mac:

```sh
pwd
git status --short --branch
git worktree list
git log -5 --oneline codex/disco-compact-panels
shasum -a 256 "/Applications/Disco Pilot Layout Sync.app/Contents/Resources/app.asar" \
  "$HOME/Downloads/Disco Pilot Compact - Apple Silicon.dmg"
codesign --verify --deep --strict "/Applications/Disco Pilot Layout Sync.app"
```

Optional source comparison. It reads from Git and disk without updating the real index. Expect this handoff and any newer work to appear as additions or changes. Review them instead of discarding them.

```sh
python3 - <<'PY'
from pathlib import Path
from subprocess import check_output
import hashlib
base = "887f8b0f27d0104e1913c44f7d88e045e5a0b160"
roots = ["README.md", "docs", "electron", "package.json", "public/worklets",
         "scripts", "src", "tests", "tools/beat-link"]
def records(*args):
    return [s for s in check_output(["git", *args, "--", *roots]).decode().split("\0") if s]
tree = {r.split("\t", 1)[1]: r.split("\t", 1)[0].split()[2]
        for r in records("ls-tree", "-r", "-z", base)}
files = set(records("ls-files", "-co", "--exclude-standard", "-z"))
for name, oid in sorted(tree.items()):
    p = Path(name)
    if not p.is_file():
        print("MISSING", name)
        continue
    b = p.read_bytes()
    if hashlib.sha1(b"blob " + str(len(b)).encode() + b"\0" + b).hexdigest() != oid:
        print("CHANGED", name)
for name in sorted(files - tree.keys()):
    print("ADDED", name)
print(len(tree), "reference files")
PY
```

The previous build passed 502 Node tests and 15 playback layout checks at five window sizes across three audio states. Isolated packaged UI and Dante checks passed. These checks do not prove the product works end to end on the physical desk. The last observed session was offline rehearsal, disarmed, monitor off, listening to Y004 Rio TX4 feeding Y001 QL1 RX4, briefly near −97 dBFS. This is historical context. Rediscover current state. Never hard-code this route.

### Preserve the show and the operator’s work

- During the audit use a temporary Electron profile, isolated fixtures, local simulations and muted audio. Keep the existing app, profiles, installed plugins, live audio routing and console state untouched. Check that temporary user data really resolves to the temporary directory before actions. A second process can still contend for ports. Inspect each test harness first.
- The earlier real desk address was `10.0.0.1` with **no prefix**. A prior reply indicated grandMA3 2.5.1.1. Earlier sessions also used onPC, other addresses and different shows. Confirm the current desk, software, station/session, show, DataPool, interface and OSC settings. Never assume a historical address is today’s target. Keep remote checks separate from offline tests. Do not run desk-facing imports, stock test suites of unknown scope, console scripts, layout installers, ARM or cue triggers as routine diagnostics.
- Jonathan’s standing desk rule is **use the chosen location if free, otherwise the next verified free location. Never overwrite anything.** Preserve existing show objects, including same-name objects. A later selected feature authorizes only its intended behavior. Verify current permission and show state before any live operation. A previous rehearsal restart does not justify interrupting a performance.
- Preserve recipe-only automated programming and playback, deliberate show verification and arming, manual takeover, offline resume, safe fixture exclusions, per-show calibration, explicit genre overrides and no automatic Rock without drum evidence. Treat these as regression requirements to verify. Do not weaken them to simplify the UI.
- Preserve independent monitor gain, raw analysis calibration and existing subscriptions. Never normalize noise to create a beat. No publishing, pushing, destructive cleanup, unsolicited external communications or sharing private show or network data.

## 2 · Send out the research team

**Launch real research agents.** Use 12 distinct assignments R01–R12, then two new reviewers V1 and V2. The previous session allowed three subagents alongside the lead. Discover actual capacity. With three slots, start R01–R03 together, backfill from the queue as each finishes and reserve two fresh slots for review. Give each a named owner and its own report. The lead coordinates, runs independent cross-feature journeys and checks the evidence. Previously completed agents from other tasks do not count.

Create a new audit folder such as `docs/audit/<date>-<baseline-short-sha>/` for curated reports. Keep raw logs, captures and temporary profiles in a separate private, ignored run folder. Use a single owner for interactive app testing at a time. No agent may disturb the running operator session. Sanitise screenshots and fixtures before including them in a shared report.

**Include this assignment in every research brief**, together with the common constraints above, the baseline and graph findings:

> Research only. You share this workspace. Write only your assigned report and private evidence. Do not implement fixes or modify anyone else’s work. Read the actual current source. Cross-check user-facing behavior and primary references. Provide concrete operator steps, actual and expected results, source paths with symbols and lines pinned to the baseline, confidence, consequences, at least one implementable remedy, costs and a regression test. Explain what you could not verify. Return a short summary, evidence paths, open questions and findings that overlap another owner. Report directly to the lead.

### Research assignments

| Owner | Scope and first places to inspect | Required result |
|---|---|---|
| **R01 · Sequences and recipes** | `src/ma3/{showPlan,buildInventory,buildParts,commands,recipePolicy,recipePlayback,luaExport}.js`, `tests/recipes.test.mjs`, `tests/e2e/recipeFixture.mjs` | Generate actual object counts from safe fixtures. Explain each sequence’s purpose, dependencies, count formula and whether it can be combined or omitted. Compare current and reduced designs. |
| **R02 · MA connection and recovery** | `src/osc/`, `electron/{main,networkRoute,oscReceive}.cjs`, `src/ma3/reader.js`, `src/dashboard/{ConsolePanel,Preflight,useOutputControl}.*` | State diagram from address selection through proof of show identity, Verify, ARM, loss and recovery. Trace stale replies, retry, wrong interface, wrong show, prefix and duplicate station cases. |
| **R03 · Recipe integrity and output safety** | `src/engine/{show,lightingEngine,liveOutput}.js`, `src/ma3/{sendGate,programGuard,createOnly,clobber}.js`, queues, exported commands and Lua | Inventory every outbound path. Trace one normal cue, one manual effect and all exceptions to the recipe invariant. Identify bypasses or prove why suspected ones are benign. |
| **R04 · Desk layout and plugin** | `src/ma3/liveLayout.js`, `src/dashboard/useLiveLayout.js`, `electron/exportPlugin.cjs`, layout tests and emitted Lua/XML | Draw the current tile-to-action mapping. Explain install, refresh, layer mismatch, stale acknowledgements, unsupported tiles, duplicate installs, free slots and recovery. Mock up a better operator layout. |
| **R05 · Aiming and attribute mapping** | `src/wizard/{FixtureGroupGrid,ImportFromConsole,BuildShow}.jsx`, `src/ma3/{importShow,recommend,showPlan}.js`, `src/engine/{direction,composition}.js` | Map the steps to assign real groups, position targets, presets, MAtricks, masters and sequence roles. Show where selections persist, which are live, and how a conflict or removal should be resolved. |
| **R06 · Fixtures, protection and calibration** | `src/fixtures/gdtfService.js`, fixture heuristics, build guards, `src/dashboard/Calibration.jsx`, `src/engine/calibration.js` | Reproduce Aura false positives, genuine effect devices, mixed groups, overlap, missing capabilities and unsupported axes. Test size, speed and dimmer depth per setup, reload and reset. |
| **R07 · 3D and stage rehearsal** | `src/dashboard/{StageDesign,LookAudition,OperatorTools,DirectionEditor}.jsx`, related styles, renderer assets and Electron configuration | Reproduce “3D not working” in the installed-equivalent Electron build. Identify the actual rendering technology. Separate disabled entry, empty data, blank rendering, frozen interaction and symbolic limitations. Supply screenshots and a fix or redesign for each supported diagnosis. |
| **R08 · Setup, settings and persistence** | `src/{App,Home,WorkspaceBar,SaveSetup}.jsx`, `src/wizard/`, `src/store/`, profile and migration paths | List every setting, entry point, default, effective precedence, storage scope, apply/save behavior and output consequence. Propose a single location for each with migration and undo plans. |
| **R09 · Operator interaction and visual layout** | `Dashboard.jsx`, `Dashboard.module.css`, `PerformanceBar`, `OutputBar`, `PlaybackDetails`, overlays, keyboard and accessibility | Walk setup and live tasks at realistic sizes. Map non-working, disabled, ambiguous and duplicate controls. Check focus, accidental triggers, navigation, compactness and no scrolling in the six playback panels. Distinguish the app UI from the desk layout. |
| **R10 · Audio, Dante and monitoring** | `electron/dante*.cjs`, `src/audio/{capture,dante,inputGain,monitor}.js`, `public/worklets/`, `useAudioPipeline`, Dante UI | Verify selection, true RX→TX resolution, fresh patch, metering, silence vs missing data, input gain, separate monitor routing, output loss, muting, cleanup and reconnect. Include ordinary Mac audio. |
| **R11 · Music intelligence and lighting quality** | `src/djlink/`, `electron/{djLink,djLinkPackets,trackBridge}.cjs`, `tools/beat-link/`, genre/beat/drop detectors, `src/profiles/`, `src/engine/{phraseLighting,restraint,director,performance}.js` | Trace paired decks, metadata, beat grids, phrase timing and drop warnings through actual lighting choices. Test missing and stale sources, seek, loop, handover, false drops, no drums, Wada, movement, chases, cue recall, restraint and locks. |
| **R12 · Reliability and release** | `package.json`, `electron/{main,preload,csp}.cjs`, packaged resources, `scripts/`, `tests/`, build records | Find source/package drift, missing models, Java bridge and plugin assets, dead controls, unfinished code, permissions, race conditions, resource leaks, recovery gaps and misleading passing tests. Build a coverage map and reversible release plan. |

R11 is broad. Split DJ data from musical/lighting evaluation if either lacks depth. Add specialists for uncovered flows. Give every additional agent a distinct output. Report actual agent counts and progress honestly. Reassign failures, inspect the reports and reject claims without evidence.

### External evidence standard

Use live web research for this assignment. For each specialty start with primary sources, find actual applicable sections and record direct links, version, date consulted and the exact behavior supported. A homepage is a starting point only. Prefer MA’s manual matching the **verified** desk version. Label adjacent-version guidance and confirm significant differences against release notes or an isolated test. Look for independent examples where the manual leaves workflow questions open.

- [MA Lighting manuals](https://help.malighting.com/) and [grandMA3 downloads and release notes](https://www.malighting.com/downloads/products/grandma3/) for recipes, cooking, tracking, preset modes, attributes, phasers, selection grids, MAtricks, sequences, priorities, layouts, feedback, OSC, Lua and DataPools.
- [Apple Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/), [Electron documentation](https://www.electronjs.org/docs/latest/) and [MDN](https://developer.mozilla.org/) for macOS interaction, focus, audio output, rendering and lifecycle. Match the project’s actual versions.
- [Audinate](https://www.getdante.com/), Yamaha manuals, [Deep Symmetry’s protocol research](https://djl-analysis.deepsymmetry.org/), [Beat Link](https://github.com/Deep-Symmetry/beat-link) and relevant upstream issues for device behavior and limitations. Distinguish supported APIs from community protocol observations. Check licenses before any reuse.
- [GDTF](https://gdtf.eu/), fixture manufacturer manuals, relevant open-source implementations and experienced lighting operators for capabilities, aiming, fixture order, repeatable musical looks and large-show ergonomics. Cite specific pages or pinned source revisions. No private captures in searches. Do not equate examples from other products with MA support.

## Lead’s independent work during the waves

Build a **control inventory** from every visible screen, menu, tab, popover, shortcut, import, export, repair path and persisted setting. Include status-only actions and those reachable only in unusual states. For each, record prerequisites, what changes on screen, what persists, what reaches the desk, failure feedback, recovery, evidence and owner. Look for orphaned controls, success reported before confirmation, misleading previews and inconsistent state after reopening.

Run complete journeys in a scratch profile, starting from what a working lighting operator would try. Keep a chronological log of expected result, actual result, affected artifacts, relevant screenshots and trace. Capture failures before proposing changes.

1. Empty show → offline example → exit → real setup draft → save → restart → reopen. Confirm isolation, defaults, old-profile compatibility and offline startup.
2. Simulated import → classify groups → protect fixtures → choose what each group may do → pick positions and attribute sources → review exact destinations → allocate → generate a dry-run program → inspect readback. Repeat with missing, renamed, overlapping and conflicting objects.
3. Begin with a pre-existing programmer’s show. Compare creating only missing resources with explicitly binding existing ones. Evaluate the requested use of sequences as attribute sources. Trace one front wash, two mover groups and an excluded effects group through independent aim, colour, intensity, beam and movement.
4. Rehearsal → select audio → confirm DJ/audio priority → change a look → verify in simulation → deliberate ARM **in a simulator only** → hold, freeze, takeover, release, loss, return to offline and re-verify. Attempt stale data, a show switch, duplicate ACK, failed command, partial build, cancelled build and interruption during cleanup. Never use an existing production show for these experiments.
5. Layout export/install simulation → layer changes → refresh → reinstall alongside old objects → stale plugin or lost feedback → reconnect. Check both the desk-style layout and the app’s actual visual hierarchy.
6. 3D journey with unmapped, minimally mapped and fully mapped setups. Try the documented entry points, known and unknown aim, 2D and 3D, draft and applied states, A/B capture, scrubbing, pausing, resize, reopening, no GPU acceleration and normal GPU when available. Verify the scene visually. A mounted container or WebGL context is insufficient.
7. Audio and operator stress. Test a quiet signal, true silence, packet loss, device changes, mute, audio-only operation, missing DJ metadata, manual overrides, long labels, high activity and a long session. Separate technical correctness from musical usefulness. Identify any device-dependent or artistic checks Jonathan still needs.

### Five proofs the final report must contain

**1. Why so many sequences?** Count what is actually created for a minimal show, a representative mixed rig and a large rig. Document inputs. Compare composer output, generated commands and simulated or real readback separately. Count sequence containers, cues, cue parts, recipe lines, presets, groups, MAtricks, masters, macros, executors and layout objects separately. Distinguish allocated ranges, reserved gaps, reused and newly created objects. Tie every sequence to its role, creation condition, runtime caller, independent concurrent state, and behavior on takeover and Off. Identify unused and redundant resources. Show measured before counts and labelled estimates for each alternative. Compare current architecture, fewer sequences with more cues or parts, and an operator-owned binding model. Explain tracking, priority, release, crossfade, speed, independent layer and rebuild tradeoffs. Never promise a target count before validating musical behavior.

**2. Is the playback really recipe-only?** Produce a trace table from UI or automatic trigger → decision → planned object and cue → emitted desk command → cooked line source and modifiers → verification or unknown. Separate provisioning presets, authoring recipe lines, cooking, transport and playback, permitted master control, direct attribute data, programmer writes and safety releases. A sequence call alone proves nothing about cue contents. Conversely a setup command alone does not establish a runtime bypass. Include direct OSC, queues, macros, layout callbacks, Lua, audition, manual controls, overrides, legacy imports and error paths. Test for foreign content and changes after verification. Assign a disposition to every suspected exception.

**3. Can Jonathan author and inspect the routing?** Show a proposed matrix with **group, role, allowed attributes, aim target, source object type/name/number, destination, owner, conflicts, verification and preview**. Use one concrete example all the way to the desk. Distinguish group selection, attribute preset, recipe modifier, sequence as playback container and existing sequence as a requested source. Research what the desk version can reference directly. If a requested reference is infeasible, compare explicit mapping, a safe adapter and omission, with consequences. Never silently flatten a recipe into direct values. Include a way to audition, inspect, undo and see what must be rebuilt.

**4. What is wrong with connection and layout?** Give a timeline showing which layer proved each state, correlation IDs, what is pending, when it expires, and what actions are allowed. Separate reachable network, OSC dispatch, reply, correct show and DataPool, verified recipe inventory, layout installation, layout synchronization and armed output. Show exactly what a missing or stale response looks like to the operator. Supply a tile-by-tile proposal and explain state ownership if both app and desk can initiate actions.

**5. Why does 3D feel broken?** Deliver a reproducible case, a screenshot or equivalent observation, cause or bounded uncertainty, and independent acceptance criteria for entry, geometry, animation, aim accuracy and stage correspondence. The previous guide described a symbolic rehearsal with prerequisites. Check what exists today. Compare fixing that experience, a geometry-backed visualizer, and integration with the console or another supported visualizer, including data needs and implementation cost. Never treat a drawing as proof of physical aim or safe audience exposure.

## 3 · Three-person triage

After the 12 reports arrive, send the same evidence bundle to **two fresh reviewers**. The lead also scores every candidate independently. Do not feed reviewers the preferred answer before their first pass.

- **V1, console programmer and reliability reviewer.** Challenge recipe semantics, feasibility on the actual MA version, routing, sequencing, ownership, failure recovery, architecture and test evidence. Reproduce the most consequential failure cases.
- **V2, working operator and product reviewer.** Walk the real Electron workflows. Challenge discoverability, confusing choices, setting scope, preview truthfulness, density, performance and whether the proposed fix would make a show easier to run. Check the receive-only workflows and accessibility.
- **Lead, integration reviewer.** Trace downstream interactions, surface tradeoffs between teams, re-run disputed cases, reconcile evidence and own the final priority order. Compare proposed solutions on the same fixtures.

For each item each reviewer records **agree / amend / reject / needs evidence**, priority, evidence and a reason. Merge duplicates without losing distinct symptoms. Keep disputed findings visible. Recheck disagreements with a focused test or primary source. A vote cannot prove hardware behavior or override an unresolved risk. Keep confirmed defects, design debt, feature ideas and unverified reports distinct.

| Priority | Meaning |
|---|---|
| P0 | Unintended output, destructive writes, loss of control, show corruption or a false safety guarantee. Contain first. |
| P1 | Essential workflow blocked, materially incorrect behavior, unreliable routing or failure recovery. |
| P2 | Repeated operator friction, unclear states, inefficient programming or costly maintenance. |
| P3 | Optional improvement, creative extension or polish. |

Rank by impact, reproducibility, frequency, risk, prerequisites and effort. Mark unknown frequency honestly. Preserve high-consequence hypotheses as urgent investigations. Use effort bands with assumptions. Describe migration and rollback costs separately. Do not invent an issue quota.

**One finding record per distinct problem.** Use durable IDs such as MA-01, RCP-02, UX-03 and VIS-04. Never renumber after Jonathan starts choosing.

```text
ID and operator-facing title
Workflow and exact reproduction, baseline, fixture and preconditions
Expected outcome / observed outcome / affected user and consequence
Evidence grade, file and symbol references, test or capture, direct external sources
Cause, uncertainty, contrary evidence, affected versions
Recommendation and alternatives, including keeping current behavior
How to implement, affected modules, data migration, dependencies, rollback
Acceptance test with an observable pass condition and one failure case
Priority, confidence, effort, risk, owner
Lead verdict / V1 verdict / V2 verdict / resolution and remaining dissent
Decision ID / Jonathan's choice / implementation status / verified build
```

Use distinct evidence labels for **source inspection**, **reproduced in simulation**, **packaged Electron**, **onPC**, **physical desk readback**, **physical rig observation** and **operator acceptance**. Label an unconfirmed report as such. Always attach the version and limits. A passing test is useful only for the behavior it actually exercises.

## 4 · Deliver the list, then let Jonathan triage

**First deliver the complete reviewed list in accessible form.** Put the headline conclusions, direct answers to his five concerns, major risks and the recommended order in chat. Link the full local report with absolute paths. Include a searchable table or spreadsheet if the backlog is long. Provide all findings, the what and how, priorities, evidence links, options, tradeoffs, dependencies, tests and review status. Include uncertain items and rejected ideas with reasons. Summarize the scope actually covered, agent reports received and gaps. Do not hide the rest of the list behind a first question.

Then ask **one decision at a time**, in dependency order. Begin with the highest-impact architectural choice illuminated by the evidence. Group compatible options that represent a single decision. Keep unrelated choices separate. Offer plain-language selectable answers, the recommended combination with a short reason, costs, and “keep current”, “defer” or a custom answer where meaningful.

- Use genuine multi-select when the interface supports it. If the question tool is single-choice only, provide a checkbox-style list in chat and accept combinations such as **A + C** or **all except D**. Never force one answer when multiple are valid. Mark mutually exclusive alternatives clearly. Send only one pending question and wait for an actual reply.
- Confirm what was selected in one line and update the decision log. If an answer revises an earlier choice, identify affected items and revisit only real conflicts. Do not silently include extras or treat a preselected option as accepted. Do not repeat settled questions.
- Record every decision as **selected / deferred / rejected / pending**, with exact IDs, dependencies, exclusions and acceptance conditions. Maintain a visible running tally. If asked to stop, stop and leave the next unanswered question recorded. If Jonathan explicitly asks to implement a subset now, freeze that subset and keep other decisions pending.
- At the end, give a concise readback of approved scope, deferred work, ordering and any unavoidable prerequisites. Resolve conflicts before coding. Proceed with the chosen scope under Jonathan’s instruction to implement. Avoid a redundant approval cycle.

Example of the **format only**, never pre-fill the result:

> **D01 · Which routing controls should be available when you set up a group?** Select any combination.
>
> - [ ] A · Assign where that group aims using a named position preset.
> - [ ] B · Select existing compatible sources for individual attributes.
> - [ ] C · Inspect the exact cue, recipe references and destination before building.
> - [ ] D · Defer this change. Exclusive with A–C.
>
> Recommended combination and why, with the actual findings, compatibility limits and cost from the review.

## 5 · Implement only the choices

1. Recheck the baseline and concurrent work. Freeze the selected IDs and acceptance tests. Keep a recoverable source snapshot including new files and a separate verified copy of the previous build. Follow the session’s worktree, branch and attachment instructions. One integrator owns shared contracts, state migration, release and test fixtures.
2. Start with a failing regression test or reproducible operator journey for each selected defect. Write concrete success criteria for each selected feature. Implement in small, dependency-ordered batches. Assign disjoint file ownership to workers and tell them to preserve other edits. Keep review and implementation roles independent.
3. Where selected, stabilize the source-of-truth model and output boundaries before building controls that depend on them. Reuse shared validation across wizard, generator, queue, Lua, layout and preview. Preserve old setups with explicit migrations, conflict reporting and a way back. Never assume a migration reauthorizes output.
4. After each batch, re-run the relevant journeys and update the finding IDs with changes, evidence and remaining limits. Bring both reviewers back. V1 verifies command semantics and adverse cases. V2 verifies the operator task in packaged Electron. The lead resolves defects, rechecks integration and owns the final go/no-go.
5. If new evidence changes an agreed tradeoff, return to Jonathan with one focused decision. Continue independent approved work. Do not use implementation to quietly reopen unrelated rejected features.

## 6 · Prove the result and deliver it

Use the current package scripts after inspecting them. These are starting points, not proof by themselves.

| Check | Required evidence |
|---|---|
| Baseline and integration | Run `node --test --test-concurrency=2 tests/*.test.mjs` on baseline and candidate. Inspect `npm test` for extra audio checks. Report failures, skips, test counts and comparison. Include `git diff --check` and check new files separately. |
| Console and recipes | Safe fixtures and isolated fake transport. Verify inventory, exact target identities, all emitted command classes, no occupied writes, no unsafe partial build, no stale ARM, cancellation, re-Verify, session change, disconnect and takeover. Read harnesses before running import, layout or output suites. |
| Operator UI | Run the actual packaged app on a temporary profile. Exercise `tests/e2e/ui.e2e.mjs`, `playbackFit.mjs` as a helper, plus relevant dashboard, handover, layout and calibration cases. Check 1024×700, 1280×720, 1280×800, 1170×801 and 1400×900. All six playback panels and safety controls must remain reachable without scrolling, clipping, overlap or hidden overflow. Include long names, warnings, monitoring and offline/live simulation. |
| Audio and music | Exercise network simulations, routing, silence, monitoring and release, DJ pairing and metadata loss, tempo/genre/drop fixtures, manual selection and Wada. Preserve independent monitor gain and output choice. Verify match between decisions, displayed state and simulated calls. Keep input audio private. |
| 3D | Capture visible results with normal GPU and fallback paths, known targets and meaningful animation over time. Compare intended, rendered and desk-observed coordinates where evidence exists. Check empty states and re-entry. |
| Longevity | For relevant timing, transport or resource changes, run an appropriately long muted soak with state transitions and recovery. Record duration, drops, memory, errors and termination. Do not relabel an unfinished run as passed. |
| Real hardware | If authorized and available, separately document read-only state, isolated onPC, desk tests and actual rig observations. A send callback, a simulator and a desk acknowledgement establish different things. If access is missing, name the exact remaining check and retain a safe offline path. |

Inspect `release/compact/{package.sh,check.mjs,native.sh,verify.sh,stage.sh,install.py}` as historical references if present. Some depend on a particular filename, previous hash, fixture, output device, path or signing identity. **Do not rerun an old installer or replace an old release folder blindly.** Keep new outputs isolated. Confirm models, worklets, Beat Link tooling, permissions, plugin pair, bundle identity and profile compatibility. Verify signatures, mounted image, packaged resources and hashes. Distinguish signed, notarized, installed, running, Git-integrated and published status. No publishing is requested.

When an installation is requested, recheck current operating state and authorization before any interruption. Keep a verified rollback, avoid the live show and protect the user’s settings. Restore only the agreed rehearsal state after rechecking the route. Never silently re-arm or turn speakers on. Verify the actual installed executable and the original reported workflows after launch. Give Jonathan a concise changelog mapped to selected IDs, links to the build and evidence, what changed operationally, unresolved items, hardware limits and rollback instructions.

### Continuity across sessions

Keep the following in the audit folder, with stable IDs linking them. Do not create empty evidence or mark a stage complete on intent alone.

| Record | Minimum content |
|---|---|
| `STATUS.md` | Phase, last completed step, evidence cutoff, active agents, work still running, next action, pending user question and safety state |
| `BASELINE.md` | App and source provenance, versions, drift, environment, verified facts and assumptions |
| `COVERAGE.md` | Screens, controls, workflows, supported states, evidence and gaps |
| `research/R01.md` … `R12.md` | Findings, external sources, experiment details and open questions for each owner |
| `reviews/lead.md`, `reviews/V1.md`, `reviews/V2.md` | Independent findings and per-item verdicts before reconciliation |
| `REPORT.md` and `FINDINGS.csv` | Complete reconciled backlog and recommendations presented to Jonathan |
| `DECISIONS.md` | Question ID, options, answer, linked findings, dependencies, scope and next question |
| `FIXES.md` and `VERIFICATION.md` | Selected IDs, changes, reviewer results, builds, tests, known limits, rollback and final status |

**First action when authorized to resume** — verify the current baseline, initialize the run records and launch R01, R02 and R03. Tell Jonathan which researchers are actually active. Do not start by asking him to redesign the app himself.
