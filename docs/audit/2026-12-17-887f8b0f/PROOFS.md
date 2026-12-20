# Five operator questions

All examples below are **offline**. Object numbers describe isolated fixtures. Do not copy the numbers into a show. See [baseline](BASELINE.md) and [lead replays](JOURNEYS.md). The matching installed version of onPC is the documentation target. It does not identify a current desk.

## 1 · What is taking up the sequence pool?

[Independent count ledger](research/R01.md) gives inputs, formula per role, composition vs raw stores vs simulated readback, Part 0, presets, masters, references, timing, layout objects and release behavior. I reran the proof in Node. The eight-number range is a reservation, even when only two sequences are created.

| Synthetic rig | Sequences | Positive cues | Recipe lines | Generated presets | MAtricks | Existing groups / external presets |
|---|---:|---:|---:|---:|---:|---:|
| One dimmer, effects off | 2 | 2 | 2 | 1 | 0 | 1 / 0 |
| Same dimmer, effects on | 4 | 93 | 93 | 12 | 9 | 1 / 0 |
| Three eligible groups, one excluded, Full | 8 | 276 | 702 | 65 | 9 | 3 / 5 |
| Same, Compact | 8 | 161 | 422 | 65 | 4 | 3 / 5 |
| 24 groups, 288 fixtures, Full | 8 | 285 | 5,760 | 65 | 9 | 24 / 12 |
| Same, Compact | 8 | 170 | 3,520 | 65 | 4 | 24 / 12 |

Each plan assumes one implicit Part 0 per cue. The reader does not independently count parts. It creates no groups, executors, layouts or masters. It labels two existing speed masters even for static use. The separate full layout uses 20 macros, 23 appearances and 23 elements. Running Full then Compact on the mixed rig left 16 sequences, 130 presets, 13 MAtricks and four claimed masters. Preserving old objects is deliberate. The UI loses the earlier generation's active receipt.

My starting design would keep independent transport for state that can change separately. A base intensity can persist under different aim, colour, relative movement, dimmer rhythm and beam choices. High-priority hit and strobe need independent releases. Taking over ends tracked transient effects but can leave steady looks running. Blackout requests more Off commands. Confirm levels at the desk. On the mixed rig, combining colour and position into paired cues would save one sequence but increase 276 cues to an estimated 377, couple fades and complicate holds. Removing those roles in favor of desk control could yield six generated sequences and 221 cues with less automation. Turning off movement and pulse today measured five sequences and 68 cues in that fixture. Do not promise fewer objects by default. Allow omissions, expose growth and reuse unchanged verified receipts. [Sequence settings](https://help.malighting.com/grandMA3/2.5/HTML/cue_sequence_settings.html) make tracking and release part of the proof. Test pan-only after circle, reset, fades and priorities in a disposable show.

## 2 · What does recipe-only mean here?

[Trace with exact command, cue and source](research/R03.md) covers automatic, manual, layout, Lua, cleanup, legacy, overrides, transport and offline branches. My cross-check in rig.log uses a separate fixture from R03. Playback accepted Goto 904 Cue 1 and Hit On 909 in that plan. It refused a direct Pan change and Goto 942. Local checks can establish the intended command. Authority to run the destination needs additional evidence.

| Phase | Intended behavior | Limit or disposition |
|---|---|---|
| Provision | Use Preview programmer values to create presets and MAtricks, with no overwrite | Authoring exception. Loss of Preview before the next poll can expose selection and attribute commands. Guard each mutation or withhold it. |
| Store and cook | Reset selection, enter EditRecipe, use group and preset, store cue and assign MAtricks to Part 0 lines | Compare every line, settings, direct data, commands and cooked coverage. Existing checks accept certain surplus and same-count edits. |
| Verify / play | Compare setup script and ownership record, select known cues, use bounded faders and BPM | Master transport is intentional. Shared masters, changes after Verify, same-name copies and unknown DataPool break the chain of evidence. |
| Desk / app manual | A tile requests an engine action. White and Flash share Hit, overrides may change timing or scope | Require a current layout session and distinguish a palette hit from actual white. An older protocol can lack acknowledgement. |
| Release | Prioritize Off and preserve recovery on known failure | Deliberately losing a locally successful Off left the simulated hit active. Require confirmed state and an independent time limit for momentary effects. |
| Local-only | Test text in rehearsal, A/B, timeline and stage drawing | These create no independent desk programming. Audition can coexist with ongoing output. Old direct actions are stripped on normal load. |

MA’s [Edit Recipe Mode](https://help.malighting.com/grandMA3/2.5/HTML/edit-recipe-mode.html) describes preset-based entry. The [Recipes overview](https://help.malighting.com/grandMA3/2.5/HTML/recipes.html) returned a 2.4 body during this check. Treat its description of direct values taking precedence as adjacent-version evidence until confirmed. The [2.5.1.1 fixes](https://help.malighting.com/grandMA3/2.5/HTML/rn_bug_fix_version-2-5-1-1.html) do not establish that the generated show cooked correctly.

## 3 · Where will each group point?

Separate the map pin (where the light is drawn), position preset (where it aims), movement (relative offsets), MAtricks (distribution), speed master (clock) and sequence (playback). A role on the map only governs programming when that map is deliberately saved and selected for Build. An artist key that must remain desk-controlled should be excluded from every overlapping selection.

**Proposed routing review using actual generated numbers.** This fixture is independent of the count table. I assembled a synthetic import in reverse chunk order. A pre-existing DP Colour at 901 caused a conflict. The allocator chose the next free block beginning at 902. Operator Sequence 942 was left alone. All destinations below are generated intent. Runtime includes shared cue changes across groups.

| Group / proposed role | Allowed attributes and aim | Source and modifier | Destination | Owner and conflict | Verification and preview |
|---|---|---|---|---|---|
| Front #1 / support wash | Intensity, RGB. No pan or tilt | DP Full 1.901, RGB 4.901 | 903/1, 902/1 | App. Currently also included in dimmer 906, strobe 908, hit 909 | Highlight those extra effects before approval. Block any attribute outside the allowed set. |
| A #2 / spot | Centre, movement, colour, dimmer, optics | Operator Centre 2.11, generated 2.901 + MAtricks 901, Move master 2, 4.902, 21.901 | 903/1 + 904/1 for aim, 905/101, 902/1, 907/1 | Operator owns aim. App owns new destinations | Group 2 reaches 2.11 in the fixture. Show source name, number, coverage and unresolved angles. |
| B #3 / wash | Floor, movement, colour, dimmer, optics | Operator Floor 2.12, same motion modifier, 4.903, 21.901 | Same shared cues as A, separate recipe lines | Swapping A and B references still passed initial checks | Reject crossed selective sources. Preview each contribution, then inspect cook on desk. |
| Fog #4 / excluded | None | Hazard detected at import | No line or preset | Desk only. A shared member elsewhere remains a risk | Show exclusion and require membership proof before accepting related groups. |

In this rig, position cue 1 is Group A → At Preset 2.11 and Group B → At Preset 2.12. Store at Sequence 904 Cue 1 with Base 903 duplicating initial aim. Later Goto 904 Cue 1 selects both. Swapping the two selective sources passed recipeProblem, groupProblem and checkTargets even though import metadata said each reached only the opposite group. A change to the saved dependency metadata after Build was detected. These are different failure cases.

The [Data Pools manual](https://help.malighting.com/grandMA3/2.5/HTML/datapool.html) also warns that copying objects can retain dependencies in the source pool. Scope every route to its pool. Start with explicit compatible preset mapping. An optional existing-sequence inspector could trace a chosen cue/part/line to an unambiguous original preset, show dependencies and require acceptance. Skip direct, mixed, tracked or opaque values. No documented arbitrary sequence-as-attribute binding was established. Do not silently flatten or run the existing sequence. A separate verified existing *playback* binding would require its own contract for permissions, priority, masters and Off. Omission leaves that role at the desk. Rehearse without sends, inspect the diff, undo before Build or restore a previous receipt offline and re-verify. A changed destination or binding invalidates permission.

## 4 · What did the connection and layout prove?

[Connection state and timeouts](research/R02.md) and [tile-by-tile plan](research/R04.md) give the full two-way flow. A route is local. A send is local. A ping proves a reply to that request. Show and pool proof, inventory, installed layout, working tile feedback and armed output must each have separate indicators. [MA OSC](https://help.malighting.com/grandMA3/2.5/HTML/remote_inputs_osc.html) distinguishes command reception from ordinary OSC reception.

At t0 check address, numeric peer, selected adapter, prefix, return address and port. Show the actual socket and destination on all reads. Verify and ARM each repeat the read. A heartbeat starts every 3 s, normally times out after 2 s and loses the console after two misses. The 9 s freshness check must use receipt time. The delayed completion experiment sent at t+13 s after the last real response at t+3 s. Expire by monotonic deadline, discard older completions, stop requests and queued output on identity change, never resume automatically.

An install acknowledgement identifies a claimed layout. A test reply concerns its 23 tiles. During armed sync, check both session and frame, show pending until that frame is acknowledged, retry after 2 s and periodically refresh the full picture. Use a separate increasing press number. In the IPC simulation an obsolete reply did not make the display Synced. An error reported Missing appearance and a later frame recovered. Treat stale tiles as read-only. App owns requested playback, console owns actual values, both can request changes through the same gate. A visible Take Over must always have a local path even if feedback disappears.

## 5 · Why can 3D look broken?

I saw a grid and a disabled Play button with two named groups at unknown positions. Open Tools → Stage → Open 3D rehearsal before placing them. The placement controls can sit below the drawing. Place one group, capture A, place and separate the second, select Stage proposal, scrub and press Play. Two visible beams appear, including in software rendering. A shared cycle advancing is insufficient evidence of animated beam movement. An aim swap produced exactly the same computed points in my fixture.

[Stage evidence and images](research/R07.md) and [lead log](JOURNEYS.md). The SVG uses projected group points, estimated heights and an illustrative cycle. There is no physical focus guarantee. The [MA 3D Viewer](https://help.malighting.com/grandMA3/2.5/HTML/patch_3d_viewer.html) describes patch positions, rotations, stages and cameras. It does not establish an embedding API.

| Approach | What it would take | Observable acceptance |
|---|---|---|
| Repair schematic, S–M | Inline placement, missing-group list, explicit draft vs current, useful motion states | Empty setup offers next step. One point stays visible after save/reopen. Distinct targets or unknown aim are labelled. Play, scrub, pause and reduced motion work. |
| Geometry-backed simulator, XL | Fixture IDs, patch transforms, units, modes, calibrated axes, focus/zoom and timing, validated import | Reproject known stage coordinates and compare named targets against an independent fixture reference. Unknowns stay unknown. Measure beam movement over time on both renderer paths. |
| Console-assisted review, M for guided handoff, integration unknown | Match identities and provide a cue/recipe inspection list for an isolated MA 3D view | Operator confirms matched show, group, preset, orientation and cue in the viewer. Retain safe offline drawing when unavailable. Never send live test cues implicitly. |

Web checks above performed 17 December 2026. Other release-specific caveats and direct sources appear in the linked reports. Hardware and artist acceptance remain open.
