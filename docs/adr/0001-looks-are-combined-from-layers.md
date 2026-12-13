# 1. Looks are combined from layers, not stored as whole cues

Date: 2026-12-13

## Context

The app built 24 look cues on the console (8 genres × 3 variants) plus four phasers, and stepped through a genre's three variants in order. Section and energy played no part in the choice. After a few minutes on one genre the rig visibly repeats, and adding variety meant hand-writing more whole cues.

## Decision

A look is a combination of one choice from each of five independent layers: colour, position, movement, dimmer effect and beam. Each layer has its own pool on the console. The engine picks one entry per layer from genre, section and energy, avoids recent repeats, and changes layers independently on phrase boundaries.

## Alternative considered

Keep whole-look cues and grow the list to a few hundred. It is simpler on the console (one sequence, one cue fired at a time) and easier to preview. We rejected it because variety grows only linearly with the work: every new position or movement has to be multiplied by hand into every colour and genre, and a build cannot keep the colour while changing only the movement.

## Consequences

- Fifty building blocks give thousands of looks; adding one entry to a pool multiplies the rest.
- The console holds several sequences running at once instead of one. Their priorities and what overrides what (dimmer effects against the hit and strobe in particular) have to be designed, not left to chance.
- A layer is only applied to groups that have the attribute.
- Shows built with the old 24-cue model are not compatible; the build must remove or replace them.
- Random choices are seeded so a test can reproduce a night.

## Amendment: a song keeps its identity

Owner direction on issue 111 changed how the layers are chosen. The pools and the five layers stand; the choice does not happen per phrase:

- Colour palette and form (position and movement family) are chosen once per song and held. Variety comes between songs, and the next song never repeats either.
- Sections change intensity inside that identity, from a per-genre section table: which layers run, at what rate and level, and how many bars of strobe.
- The variation inside a song is the MAtricks variant of the running effects. On the console each effect is stored once per variant, with the variant's MAtricks pool object applied, so a switch is one cue change. Referencing the MAtricks live from a cue recipe was considered and set aside: a change there has to be re-cooked into the cue, which is an edit to the show rather than playback.
- Positions stay the operator's presets; the position layer is absent when there are none.
- The 24-cue layout stays available behind one setting as a fallback.
