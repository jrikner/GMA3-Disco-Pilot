# Glossary

## Music

**Beat**: one pulse of the tempo.

**Downbeat**: the first beat of a bar, "the one".

**Bar**: four beats, starting on a downbeat.

**Phrase**: a run of 8, 16 or 32 bars. Look changes land on phrase boundaries.

**Section**: the part of a song the music is in right now. Exactly one of verse, build, drop, breakdown. There is no intro or outro: in a DJ mix they are not distinct from the others.

**Verse**: the steady groove. The default section when none of the others apply.

**Build**: the riser that leads into a drop. Tension grows; the kick often thins out or rolls.
_Avoid_: riser, build-up.

**Drop**: the moment the full groove returns after a build or breakdown, and the bars that follow it.

**Breakdown**: energy and kick fall away. What the operator calls a "break".
_Avoid_: break (ambiguous with breakbeat), bridge.

**Energy**: how intense the music is right now, independent of section.

**Genre**: the style of the music, from the app's fixed list. All genres matter equally (open format); none is second class.

## Lighting

**Look**: what the rig is doing right now. A combination of one choice from each layer, not a single stored cue.

**Layer**: one independent aspect of a look: colour, position, movement, dimmer effect, or beam.

**Beam**: the layer covering gobo, zoom, focus, iris, shutter/strobe and texture (prism, frost, animation wheel).

**Pool**: the set of choices available for one layer.

**Hit**: the short full-intensity flash fired on a drop.

## Console

**Console link**: this app's own connection to grandMA3: sending commands, reading the show back, and exporting Lua. Not the JR bridge, which is a separate tool outside this repo.
_Avoid_: bridge.

**Build** (verb, of a show): writing the app's objects onto the console. Distinct from the musical section; say "build the show" for this one.

**Clobber check**: the check that the console numbers Build will write to are free. Build does not run until it passes.

**Operator**: the person whose show is open on the console. Their programmer and existing objects are never overwritten.
