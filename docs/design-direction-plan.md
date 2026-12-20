# Disco Pilot · Design direction and performance plan

**Product goal** — Let a lighting designer define the character of a night, trust the show to hold a beautiful picture and take over in one action. A repeated chorus should feel familiar. A peak should feel earned. A quiet passage can stay still.

**Status** — Roadmap for the next implementation. The [execution handoff](design-execution-handoff.md) separates existing features from proposed work. These are ten ordered rounds. The design examples and suggested defaults are starting points for rehearsal, subject to artistic review.

## The design test

Play the same passage twice. On the first pass, make it intimate and cinematic. On the second, make it expansive and architectural. Keep tempo, genre, rig and section boundaries identical. The audience should be able to tell the two directions apart through composition, colour and timing, even with flash and strobe disabled.

Use this reference journey throughout development.

| Musical moment | Intended picture | What to avoid |
|---|---|---|
| Opening | One family of colours, a clear subject and unused space | Activating every available fixture |
| Verse | Hold the motif. Let a supporting layer breathe | Changing looks because a timer elapsed |
| Rising tension | Narrow the picture or remove light before adding energy | Raising every layer together |
| False drop | Hold or use a small local accent | Full white, strobe or a new palette |
| First chorus | Reveal width or depth. Keep something in reserve | Spending the biggest look immediately |
| Breakdown | Park movement gracefully and preserve the artist | Unplanned darkness or a sudden colour reset |
| Returning chorus | Recall the motif with one deliberate variation | An unrelated random look |
| Main peak | Reveal the reserved element, then allow recovery | Repeated maximum output |
| Transition | Carry one visual element into the next track | Abrupt reset at a genre boundary |

## 1 · Restraint and musical judgement

- Give the designer one **Restraint** control. Higher restraint means fewer automatic accents, longer holds and more reserved peaks. Keep individual effect limits accessible in Design.
- Track peak use, strobe duration and recovery, white exposure, movement cooldown and time since a dominant change. Treat a full-white look separately from a momentary hit. Let the designer exclude effects entirely.
- Distinguish an uncertain onset, false drop, small drop, confirmed drop and headline peak. Repeated detection of one event must not spend multiple allowances. Use hysteresis when energy hovers near a boundary.
- Prefer one dominant moving, rhythmic or colour idea. Keep the others supportive. Let a good picture stand still. When confidence falls, hold a coherent picture and allow existing effect timers to finish.
- Preserve explicit manual intent, protected layers, mutes and emergency controls. Explain a held or suppressed decision in ordinary language.

**Acceptance** — A repeated false-drop trace cannot restart a flash indefinitely. Increasing restraint on the same recorded inputs cannot increase automatic flash count or cumulative strobe time. A sustained groove includes intentional holds. Every temporary effect has a tested end.

## 2 · Design DNA and creative directions

Store the night's visual identity independently of genre. Define a palette family, focal area, symmetry, preferred movement vocabulary, intensity envelope, hold behaviour and exclusions. Carry those choices across songs. Recall a motif only when the evidence supports recurrence. Offer a manual recall when it does not.

| Direction | Signature |
|---|---|
| Architectural | Strong geometry, clean lines, deliberate movement |
| Cinematic | Depth, atmosphere, long reveals, dramatic contrast |
| Minimal | Few colours, sparse fixtures, long holds |
| Underground | Darkness, monochrome texture, selective aggression |
| Luxury | Warm whites, rich colours, smooth transitions |
| Festival | Large shapes, broad movement, controlled peaks |
| Industrial | Hard edges, mechanical movement, cold palettes |
| Organic | Flowing movement, asymmetry, natural transitions |
| Disco | Playful colour, rhythmic movement, mirrorball accents |
| Custom | Editable, named and reusable designer choices |

**Acceptance** — Compare two directions over one track and one direction over two genres. Each retains its identity. Save, reopen, duplicate and reset a custom direction without changing another setup. Unsupported features degrade visibly and predictably.

## 3 · Five performance controls

| Control | Low → high | Main effect |
|---|---|---|
| Energy | Calm → explosive | How strongly the design responds to the music |
| Density | Sparse → full rig | How many eligible groups participate |
| Movement | Static → animated | Movement amount, range and pace |
| Contrast | Soft → dramatic | Separation between focal light and background |
| Variation | Consistent → adventurous | How far the next look may depart from the motif |

Smooth continuous values. Schedule structural changes at suitable musical boundaries. Show the effective value when a lock, venue constraint or restraint limit caps a request. Provide a one-action return to the saved direction. Map the existing three energy settings into the new control without applying the gain twice.

**Acceptance** — A single control sweep changes its intended dimension without a command flood, unmuting a layer or rerolling the whole look. Cancel a draft without affecting playback.

## 4 · Fixture roles and spatial composition

Allow multiple tags per group. Include front, midstage, backlight, left, centre, right, high, medium, floor, audience, scenic, artist key, decorative, practical and special effects. Offer an optional draggable stage map with keyboard alternatives. Treat unassigned positions as unknown.

Compose with a hero group, supporting light and negative space. Offer silhouettes, horizontal reveals, tunnels, floor-to-air builds, alternating foreground and background, DJ framing and protected artist visibility. Resolve contradictory requests explicitly. A protected key light takes precedence over an automatic silhouette. Never infer audience permissions from a drawing.

**Acceptance** — Rehearse on a colour-only rig, a mixed rig and a large rig. Missing capabilities produce a named alternative or a hold. Artist protection survives ordinary changes. Blackout remains available. Demonstrate which existing recipes can express group selection and which require a rebuild.

## 5 · Colour direction

Use dominant, supporting and accent colours. Offer an approximate 60/30/10 composition, weighted by visible contribution where known. Adapt it to small rigs. Add complementary and analogous families, saturation ceilings, curated palettes, warm-to-cool progression, independent audience and stage palettes, protected skin tones, fixture-aware substitutions and a no-rainbow setting. Preserve palette continuity across transitions and respect excluded colours.

**Acceptance** — Preview the same palette on RGB, fixed-wheel and mixed groups. Surface substitutions, honour exclusions and avoid extra white flashes during changes. Test fewer than three eligible groups and a palette with no legal accent.

## 6 · Design, Perform and System

**Design** contains the rig, roles, stage map, palette, direction, movement libraries, A/B audition, Build and validation. Clearly mark edits requiring a rebuild.

**Perform** is the default working surface during a show. Keep output mode, actual destination, tempo source, beat, phrase confidence and recovery visible. Show current look, current palette and the next intention when known. Use large controls, restrained colour, generous spacing, readable labels and minimal motion. Keep the critical controls reachable at minimum window size and over drawers.

| Area | Suggested contents |
|---|---|
| Header | Show, rehearsal/disarmed/armed, connection, BPM and source |
| Picture | Genre, section, phrase, palette, current look and next intention |
| Controls | Energy, Density, Movement, Contrast, Variation and accessible Restraint |
| Musical actions | Hold, Next, Accent, Lift, Drop, Reset |
| Fixed controls | White, Freeze, Blackout, Disarm and takeover |

Define Hold as retaining the composition while the music clock advances. Freeze retains its existing behaviour. Reset returns creative trims to the saved direction. Neither Reset nor leaving a drawer may release blackout or re-arm.

**System** contains connection setup, audio diagnostics, DJ Link, console verification, command history, recovery, performance monitoring and release information.

**Acceptance** — An operator can identify the current mode, explain a hold and reach blackout or disarm without changing workspace. Test keyboard, pointer, focus, reduced motion, narrow windows, long names and large type. Review readability at actual operating distance.

## 7 · Show readiness and recovery

Build one preflight view with pass, warning, blocked and unknown states. Cover show identity, socket and reply age, Preview, object ownership, fixture capabilities, audio availability, DJ timing, queue age, unresolved effects and recovery storage. Include a show lock, a deliberate operator takeover, performance watchdog, command-rate display, snapshots, setup comparison, touring remap, rollback and extended endurance.

Audio loss defaults to a controlled hold or quiet breakdown. An explicitly configured fallback look requires valid output permission. Backup inputs must be approved and tested. Connection loss never initiates a fallback send. Distinguish retaining ordinary looks on disarm from the separately designed takeover of owned playbacks.

**Acceptance** — Simulate permission loss, an unavailable microphone, a changed show, a stuck send, sleep, renderer restart, disk failure and a saturated queue. Restore a known-good setup without automatically sending. Run an 8–12 hour wall-clock soak before claiming touring readiness.

## 8 · Phrasing, DJ transitions and the night

Use 4, 8, 16 and 32-bar boundaries when reliable. Show uncertainty when bar one or phrase position is unknown. Blend the visual handover between decks while preserving a common colour, direction or group. Track night progression through Doors → Warm-up → Main act → Peak → Closing → Walkout. Give each phase editable intensity, density and effects ceilings, with manual advance and return. Reserve signature moments for selected peaks.

**Acceptance** — Test a tempo ramp, long mix, half-time switch, missing DJ packets, silent input, false drop and repeated chorus. A source change cannot create a duplicate downbeat, drop or unintended jump to Peak.

## 9 · Director cues, signature moments and learning

Offer More intimate, Bigger, Darker, More elegant, More rhythmic, Less busy, More dramatic and Hold this feeling. Translate each into a reversible set of creative adjustments with a visible duration and return path. Allow named signature moments with explicit eligibility, cooldown and cancellation. Extend feedback with positive markers. Make local preferences opt-in, explainable, reviewable, exportable and resettable. Learn from explicit ratings, never from mere playback duration.

**Acceptance** — Compare a suggestion with its unmodified version, reject or undo it and reset learned preferences. No suggestion can bypass exclusions, change permissions, alter a protected group or edit a live show unattended.

## 10 · Lightweight 3D rehearsal

Build on the stage map and existing A/B audition. Render known fixture positions, colours, angles, movement and beam envelopes from the same decisions used by rehearsal. Label approximate geometry, unknown optics and symbolic substitutes. Provide pause, phase scrub, A/B, reduced motion, low-detail mode and a 2D fallback. Keep rendering optional and isolated from command timing.

**Acceptance** — Compare the preview against recorded decisions. Disconnect the renderer or exhaust its frame budget without affecting audio, command timing or emergency controls. Validate representative fixtures physically before claiming visual accuracy.

## How to judge the result

Review a whole musical passage, not a highlight montage. Record the direction, rig, settings, source confidence, decision trace, time spent holding, simultaneous dominant effects, peak count and recovery. Ask the designer which moment felt earned, which looked busy and which picture should have lasted longer. Keep subjective approval separate from automated correctness. A successful performance can include long stretches with no new command.
