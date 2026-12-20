# Glossary

## Music

**Beat**: one pulse of the tempo.

**Downbeat**: the first beat of a bar, "the one".

**Bar**: four beats, starting on a downbeat.

**Phrase** means a run of 8, 16 or 32 bars. A trusted audio phrase boundary can trigger a look variation.

**Analysed phrase** means a labelled passage in a track’s rekordbox analysis. Reading those labels is planned for a later phase.

**DJ link** is the optional, listen-only input for deck tempo and beat position. The audio input continues to supply genre, sections and song changes.

**Live deck** is the one player selected to provide DJ timing. A fresh mixer report excludes off-air channels. Without that report the app cannot tell which decks the audience hears.

**Section**: the part of a song the music is in right now. Exactly one of verse, build, drop, breakdown. There is no intro or outro: in a DJ mix they are not distinct from the others.

**Verse**: the steady groove. The default section when none of the others apply.

**Build**: the riser that leads into a drop. Tension grows; the kick often thins out or rolls.
_Avoid_: riser, build-up.

**Drop**: the moment the full groove returns after a build or breakdown, and the bars that follow it.

**Breakdown**: energy and kick fall away. What the operator calls a "break". Music that goes quiet for more than a few seconds is a breakdown too.
_Avoid_: break (ambiguous with breakbeat), bridge.

**Energy**: how intense the music is right now, independent of section.

**Genre**: the style of the music, from the app's fixed list. All genres matter equally (open format); none is second class.

**Song**: one track in the mix, from where it starts to where the next one takes over. A new song is told by a tempo that jumps and stays, a long silence, or a change of genre.

## Lighting

**Look**: what the rig is doing right now. A combination of one choice from each layer, not a single stored cue.

**Layer**: one independent aspect of a look: colour, position, movement, dimmer effect, or beam.

**Beam**: the layer covering gobo, zoom, focus, iris, shutter/strobe and texture (prism, frost, animation wheel).

**Pool**: the set of choices available for one layer.

**Form**: the position and movement family of a look: where the fixtures point and how they move.

**Song identity**: the colour palette and form a song keeps from start to end. No two songs in a row share either.

**Section table**: per genre, what each section does inside the song identity: which layers run and how hard. Data, not code.

**MAtricks variant**: one way of spreading the running movement and dimmer effects over the fixtures (wings, blocks, groups, phase spread, direction, shuffle). The variation inside a song: it changes on a new section or phrase, never to the one before, and never changes colour or form.

**Hit**: the short full-intensity flash fired on a drop.

**Recipe**: how a layered cue is stored: lines that each name a group, a preset and (for effects) a MAtricks variant, cooked into the cue. The cue holds no values of its own.
_Avoid_: template.

## Console

**Console link**: this app's own connection to grandMA3: sending commands, reading the show back, and exporting Lua. Not the JR bridge, which is a separate tool outside this repo.
_Avoid_: bridge.

**Build** (verb, of a show): writing the app's objects onto the console. Distinct from the musical section; say "build the show" for this one.

**Clobber check**: the check that the console numbers Build will write to are free. Build does not run until it passes.

**Operator**: the person whose show is open on the console. Their programmer and existing objects are never overwritten.
