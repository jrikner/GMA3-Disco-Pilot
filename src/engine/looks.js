/**
 * Layered looks — the pools a look is combined from, and the two pure choices
 * the engine makes with them (docs/adr/0001-looks-are-combined-from-layers.md).
 *
 * A song keeps its identity: colour palette and form (position + movement
 * family) are chosen once per song and held. Sections change intensity inside
 * it (SECTION_TABLE). MAtricks variants re-distribute the running effects.
 *
 * Every pool entry is plain data: `id` (stable, used in action names), `label`,
 * `genres` (genre ids, or ['*'] for any), `energy` (any of 'calm' | 'medium' |
 * 'wild'), and what the console needs to build it. Cue numbers on the console
 * follow pool order, so append new entries at the end of a pool.
 */

import { GENRES } from '../ma3/commands.js'

const ANY = ['*']
const PEAK_AT = 0.9 // buildProgress from which a ramped rate is at its peak
const INTENSITY_STEP = 10 // a rising intensity moves in steps this big, so a build sends a handful of levels, not one a frame

/**
 * Colour: per-group colours. `colors` is a list of { h, s, l }; or
 * `from: { genre, rotate }` takes the genre's palette (session colour wishes
 * applied) rotated by `rotate`. `layout` spreads them over the colour groups:
 * 'alternate' (default, group i gets colours[i % n]), 'blocks' (neighbouring
 * groups share a colour), 'centre' (colours[0] in the middle, the next ones
 * outward). One colour is all groups the same.
 * The first 24 are the old 24 look cues (genre × 3 variants).
 */
// Corporate's palette is two near-whites, so its rotations were one look (all white in presets mode).
const CORPORATE_FIX = {
  'corporate-2': { id: 'corporate-2', label: 'corporate 2', genres: ['corporate'], energy: ['calm', 'medium', 'wild'], colors: [{ h: 230, s: 100, l: 50 }, { h: 210, s: 15, l: 75 }], layout: 'centre' },
  'corporate-3': { id: 'corporate-3', label: 'corporate 3', genres: ['corporate'], energy: ['calm', 'medium', 'wild'], colors: [{ h: 40, s: 20, l: 80 }, { h: 30, s: 100, l: 50 }], layout: 'centre' },
}

export const COLOUR_POOL = [
  ...GENRES.flatMap((genre) => [0, 1, 2].map((rotate) => ({
    id: `${genre}-${rotate + 1}`,
    label: `${genre} ${rotate + 1}`,
    genres: [genre],
    energy: ['calm', 'medium', 'wild'],
    from: { genre, rotate },
    // a two-colour palette rotated twice is the first entry again: the third one is laid out in blocks
    ...(rotate === 2 ? { layout: 'blocks' } : {}),
  }))).map((entry) => CORPORATE_FIX[entry.id] ?? entry),
  { id: 'warm-split', label: 'Warm split', genres: ['hiphop', 'latin', 'rock', 'eighties', 'pop'], energy: ['medium', 'wild'], colors: [{ h: 0, s: 100, l: 50 }, { h: 30, s: 100, l: 50 }] },
  { id: 'cold-split', label: 'Cold split', genres: ['techno', 'edm', 'pop', 'corporate'], energy: ['calm', 'medium', 'wild'], colors: [{ h: 230, s: 100, l: 50 }, { h: 185, s: 100, l: 50 }] },
  { id: 'magenta-cyan', label: 'Magenta and cyan', genres: ['edm', 'pop', 'eighties', 'techno'], energy: ['medium', 'wild'], colors: [{ h: 315, s: 100, l: 55 }, { h: 185, s: 100, l: 50 }] },
  { id: 'deep-blue', label: 'Deep blue', genres: ['techno', 'rock', 'corporate', 'hiphop'], energy: ['calm', 'medium'], colors: [{ h: 230, s: 100, l: 50 }] },
  { id: 'blue-white-centre', label: 'Blue, white centre', genres: ['techno', 'edm'], energy: ['medium', 'wild'], colors: [{ h: 0, s: 0, l: 100 }, { h: 230, s: 100, l: 50 }], layout: 'centre' },
  { id: 'red-white', label: 'Red and white', genres: ['techno', 'rock'], energy: ['wild'], colors: [{ h: 0, s: 100, l: 50 }, { h: 0, s: 0, l: 100 }], layout: 'blocks' },
  { id: 'uv', label: 'UV purple', genres: ['techno', 'edm', 'hiphop', 'eighties'], energy: ['calm', 'medium', 'wild'], colors: [{ h: 275, s: 100, l: 50 }] },
  { id: 'triad-cmy', label: 'Triad magenta, yellow, cyan', genres: ['edm', 'pop', 'eighties'], energy: ['medium', 'wild'], colors: [{ h: 315, s: 100, l: 55 }, { h: 55, s: 100, l: 50 }, { h: 185, s: 100, l: 50 }] },
  { id: 'acid', label: 'Acid green and magenta', genres: ['edm', 'techno'], energy: ['medium', 'wild'], colors: [{ h: 120, s: 100, l: 45 }, { h: 315, s: 100, l: 55 }] },
  { id: 'sunset', label: 'Sunset run', genres: ['edm', 'pop', 'latin', 'hiphop'], energy: ['calm', 'medium', 'wild'], colors: [{ h: 30, s: 100, l: 50 }, { h: 315, s: 100, l: 55 }, { h: 275, s: 100, l: 50 }], layout: 'blocks' },
  { id: 'gold-purple', label: 'Gold and purple', genres: ['hiphop', 'rock'], energy: ['calm', 'medium'], colors: [{ h: 275, s: 100, l: 50 }, { h: 30, s: 100, l: 50 }], layout: 'centre' },
  { id: 'red-purple', label: 'Red into purple', genres: ['hiphop', 'rock', 'eighties'], energy: ['calm', 'medium', 'wild'], colors: [{ h: 0, s: 100, l: 50 }, { h: 275, s: 100, l: 50 }], layout: 'centre' },
  { id: 'amber', label: 'Amber', genres: ['hiphop', 'latin', 'corporate', 'rock'], energy: ['calm', 'medium'], colors: [{ h: 30, s: 100, l: 50 }] },
  { id: 'candy', label: 'Candy pink, cyan, white', genres: ['pop', 'eighties'], energy: ['calm', 'medium', 'wild'], colors: [{ h: 315, s: 100, l: 55 }, { h: 185, s: 100, l: 50 }, { h: 0, s: 0, l: 100 }] },
  { id: 'rainbow', label: 'Rainbow run', genres: ['pop', 'latin'], energy: ['wild'], colors: [{ h: 0, s: 100, l: 50 }, { h: 55, s: 100, l: 50 }, { h: 120, s: 100, l: 45 }, { h: 185, s: 100, l: 50 }, { h: 230, s: 100, l: 50 }, { h: 315, s: 100, l: 55 }] },
  { id: 'mint-pink', label: 'Mint and pink', genres: ['pop', 'latin'], energy: ['calm', 'medium'], colors: [{ h: 120, s: 100, l: 45 }, { h: 315, s: 100, l: 55 }], layout: 'centre' },
  { id: 'miami', label: 'Miami magenta, cyan centre', genres: ['eighties', 'pop'], energy: ['calm', 'medium', 'wild'], colors: [{ h: 185, s: 100, l: 50 }, { h: 315, s: 100, l: 55 }], layout: 'centre' },
  { id: 'synthwave', label: 'Synthwave purple, magenta, orange', genres: ['eighties', 'edm'], energy: ['calm', 'medium', 'wild'], colors: [{ h: 275, s: 100, l: 50 }, { h: 315, s: 100, l: 55 }, { h: 30, s: 100, l: 50 }] },
  { id: 'neon-grid', label: 'Neon grid blue and magenta', genres: ['eighties', 'edm', 'techno'], energy: ['medium', 'wild'], colors: [{ h: 230, s: 100, l: 50 }, { h: 315, s: 100, l: 55 }], layout: 'blocks' },
  { id: 'tropical', label: 'Tropical green, yellow, orange', genres: ['latin'], energy: ['calm', 'medium', 'wild'], colors: [{ h: 120, s: 100, l: 45 }, { h: 55, s: 100, l: 50 }, { h: 30, s: 100, l: 50 }], layout: 'blocks' },
  { id: 'fiesta', label: 'Fiesta red and yellow', genres: ['latin', 'pop', 'rock'], energy: ['medium', 'wild'], colors: [{ h: 0, s: 100, l: 50 }, { h: 55, s: 100, l: 50 }] },
  { id: 'caribbean', label: 'Caribbean cyan and orange', genres: ['latin', 'pop', 'corporate'], energy: ['calm', 'medium'], colors: [{ h: 185, s: 100, l: 50 }, { h: 30, s: 100, l: 50 }] },
  { id: 'red-white-centre', label: 'Red, white centre', genres: ['rock'], energy: ['medium', 'wild'], colors: [{ h: 0, s: 0, l: 100 }, { h: 0, s: 100, l: 50 }], layout: 'centre' },
  { id: 'blue-amber', label: 'Blue and amber', genres: ['rock', 'corporate', 'hiphop'], energy: ['calm', 'medium', 'wild'], colors: [{ h: 230, s: 100, l: 50 }, { h: 30, s: 100, l: 50 }] },
  { id: 'lava', label: 'Lava red and orange', genres: ['rock', 'hiphop'], energy: ['medium', 'wild'], colors: [{ h: 0, s: 100, l: 50 }, { h: 30, s: 100, l: 50 }], layout: 'blocks' },
  { id: 'brand-blue', label: 'Blue and white', genres: ['corporate', 'techno'], energy: ['calm', 'medium', 'wild'], colors: [{ h: 230, s: 100, l: 50 }, { h: 0, s: 0, l: 100 }] },
  { id: 'teal-white', label: 'Teal and white', genres: ['corporate', 'techno'], energy: ['calm', 'medium', 'wild'], colors: [{ h: 185, s: 100, l: 50 }, { h: 0, s: 0, l: 100 }] },
  { id: 'purple-white', label: 'Purple, white centre', genres: ['corporate', 'eighties'], energy: ['calm', 'medium'], colors: [{ h: 0, s: 0, l: 100 }, { h: 275, s: 100, l: 50 }], layout: 'centre' },
]

/**
 * Movement forms: relative pan/tilt phasers, so any position still applies.
 * `steps`: values per phaser step (relative degrees); `phase`: a fixed phase
 * offset per attribute (added to the MAtricks variant's spread); `measure`:
 * master beats per cycle (a 2-step form without one takes 2).
 * New forms set Pan and Tilt in every step: a cue in the sequence tracks into
 * the next, so an axis a form leaves out would keep the previous form's phaser.
 * Amplitudes stay inside SAFE_MOVE; wide forms are tagged 'wild' only.
 */
export const SAFE_MOVE = { Pan: 45, Tilt: 25 }
export const MOVEMENT_POOL = [
  { id: 'circle', label: 'Circle', genres: ANY, energy: ['medium', 'wild'], steps: [{ Pan: -20, Tilt: -12 }, { Pan: 20, Tilt: 12 }], phase: { Tilt: 90 } },
  { id: 'pan', label: 'Pan sweep', genres: ANY, energy: ['medium', 'wild'], steps: [{ Pan: -30 }, { Pan: 30 }] },
  { id: 'tilt', label: 'Tilt sweep', genres: ANY, energy: ['calm', 'medium'], steps: [{ Tilt: -18 }, { Tilt: 18 }] },
  { id: 'ballyhoo', label: 'Ballyhoo', genres: ['techno', 'edm', 'rock', 'latin'], energy: ['wild'], steps: [{ Pan: -35, Tilt: -20 }, { Pan: 35, Tilt: 20 }], phase: { Tilt: 90 } },
  { id: 'drift', label: 'Slow drift', genres: ANY, energy: ['calm'], steps: [{ Pan: -8, Tilt: -5 }, { Pan: 8, Tilt: 5 }], phase: { Tilt: 90 } },
  { id: 'figure8', label: 'Figure of eight', genres: ANY, energy: ['medium', 'wild'], steps: [{ Pan: -20, Tilt: -10 }, { Pan: 0, Tilt: 10 }, { Pan: 20, Tilt: -10 }, { Pan: 0, Tilt: 10 }], measure: 2 },
  { id: 'figure8-up', label: 'Upright figure of eight', genres: ANY, energy: ['calm', 'medium'], steps: [{ Pan: -12, Tilt: -12 }, { Pan: 12, Tilt: 0 }, { Pan: -12, Tilt: 12 }, { Pan: 12, Tilt: 0 }], measure: 2 },
  { id: 'cross', label: 'Diagonal cross', genres: ANY, energy: ['medium', 'wild'], steps: [{ Pan: -20, Tilt: -12 }, { Pan: 20, Tilt: 12 }] },
  { id: 'nod', label: 'Tilt nod', genres: ANY, energy: ['calm', 'medium'], steps: [{ Pan: 0, Tilt: -6 }, { Pan: 0, Tilt: 6 }] },
  { id: 'snap', label: 'Pan snap', genres: ['techno', 'edm', 'rock', 'latin', 'pop', 'eighties'], energy: ['medium', 'wild'], steps: [{ Pan: -20, Tilt: 0 }, { Pan: -20, Tilt: 0 }, { Pan: 20, Tilt: 0 }, { Pan: 20, Tilt: 0 }], measure: 2 },
  { id: 'square', label: 'Square', genres: ['techno', 'edm', 'eighties', 'pop', 'rock'], energy: ['medium', 'wild'], steps: [{ Pan: -15, Tilt: -10 }, { Pan: 15, Tilt: -10 }, { Pan: 15, Tilt: 10 }, { Pan: -15, Tilt: 10 }], measure: 2 },
  { id: 'swing', label: 'Pendulum swing', genres: ANY, energy: ['calm', 'medium'], steps: [{ Pan: -25, Tilt: 0 }, { Pan: 0, Tilt: 8 }, { Pan: 25, Tilt: 0 }, { Pan: 0, Tilt: 8 }], measure: 2 },
  { id: 'sway', label: 'Slow sway', genres: ANY, energy: ['calm'], steps: [{ Pan: -12, Tilt: -3 }, { Pan: 12, Tilt: 3 }], phase: { Tilt: 90 }, measure: 4 },
]

/**
 * Dimmer effects: absolute dimmer phasers on the beat speed master.
 * `measure`: beats per cycle (1 = one bright/dim cycle per beat, measured on onPC).
 * Direction (left/right, centre out) is the MAtricks variant's job: reverse, wings.
 * A build tightens any of them: the section table doubles the rate toward the drop.
 */
export const DIMMER_POOL = [
  { id: 'pulse', label: 'Beat pulse', genres: ANY, energy: ['medium', 'wild'], steps: [{ Dimmer: 100 }, { Dimmer: 25 }], measure: 1 },
  { id: 'chase', label: 'Chase', genres: ['techno', 'edm', 'rock', 'eighties', 'latin', 'pop'], energy: ['medium', 'wild'], steps: [{ Dimmer: 100 }, { Dimmer: 0 }], measure: 1 },
  { id: 'breathe', label: 'Slow breathe', genres: ANY, energy: ['calm'], steps: [{ Dimmer: 100 }, { Dimmer: 30 }], measure: 4 },
  // ponytail: nothing aligns a speed master's phase to the downbeat, so an effect cannot be placed on the
  // off-beat or on 2 and 4; these differ by shape and length. Phase-align the master to place them.
  { id: 'gate', label: 'Gate', genres: ANY, energy: ['medium', 'wild'], steps: [{ Dimmer: 100 }, { Dimmer: 100 }, { Dimmer: 0 }], measure: 1 },
  { id: 'accent2', label: 'Accent every 2 beats', genres: ANY, energy: ['calm', 'medium', 'wild'], steps: [{ Dimmer: 20 }, { Dimmer: 100 }], measure: 2 },
  { id: 'bar-accent', label: 'Bar accent', genres: ANY, energy: ['calm', 'medium', 'wild'], steps: [{ Dimmer: 100 }, { Dimmer: 20 }, { Dimmer: 20 }, { Dimmer: 20 }], measure: 4 },
  { id: 'saw', label: 'Sawtooth ramp', genres: ['techno', 'edm', 'rock', 'eighties', 'pop', 'latin'], energy: ['medium', 'wild'], steps: [{ Dimmer: 10 }, { Dimmer: 55 }, { Dimmer: 100 }], measure: 1 },
  { id: 'sparkle', label: 'Sparkle', genres: ['techno', 'edm', 'pop', 'latin', 'rock'], energy: ['wild'], steps: [{ Dimmer: 100 }, { Dimmer: 0 }, { Dimmer: 40 }, { Dimmer: 0 }, { Dimmer: 0 }], measure: 1 },
  { id: 'swell', label: 'Bar swell', genres: ANY, energy: ['calm', 'medium'], steps: [{ Dimmer: 10 }, { Dimmer: 40 }, { Dimmer: 100 }], measure: 4 },
  { id: 'double', label: 'Double-time chase', genres: ['techno', 'edm', 'rock'], energy: ['wild'], steps: [{ Dimmer: 100 }, { Dimmer: 0 }], measure: 0.5 },
]

/**
 * Beam: `values` are absolute attribute values. The first two (`needs`) go to the
 * groups with that flag. The rest set every beam attribute in BEAM_DEFAULTS (a cue
 * tracks into the next, so one left out would keep the previous entry's), each only on
 * groups whose flag (BEAM_FLAGS) says the fixture type has it. A value is a number, or
 * { set: n } for the attribute's channel set n (a gobo or prism slot: `At ChannelSet n`).
 * `steps` + `measure` make a phaser on the beat master (zoom pulse).
 * Zoom is in degrees: onPC 2.5.1.1 stored `Zoom At 10` as 10° and `At 60` as each type's widest
 * (35.3° and 55°). `ChannelSet n` stored the middle of slot n on both gobo wheels tried, and on a prism
 * channel split over several functions it counted the sets across them (set 2 = the first prism).
 * Strobe is its own entry, a fast dimmer phaser above every other layer but the hit.
 */
export const BEAM_FLAGS = { Zoom: 'zoom', Iris: 'iris', Gobo1: 'gobo', Prism1: 'prism', Frost1: 'frost' }
// ponytail: channel set 1 is taken as "open" on gobo and prism wheels (the usual GDTF order); read the
// fixture type's channel sets if a rig shows otherwise.
// Iris is a percent of the aperture, smallest to largest, whichever way the DMX runs: on onPC 2.5.1.1 a
// spot whose iris is open at DMX 0 stored `Iris At 100` as DMX 0 (its "open" set), `At 10` as 67%
// and `At 0` as 75% (the start of its "close" set). So 100 is open.
// Frost1 0 means "open" here; Build sends the type's own open channel set instead, and no frost where it is unknown (showPlan.js).
export const BEAM_DEFAULTS = { Zoom: 25, Iris: 100, Gobo1: { set: 1 }, Prism1: { set: 1 }, Frost1: 0 }
export const BEAM_POOL = [
  { id: 'tight', label: 'Tight beam', genres: ANY, energy: ['medium', 'wild'], needs: 'zoom', values: { Zoom: 10 } },
  { id: 'wide', label: 'Wide beam', genres: ANY, energy: ['calm', 'medium'], needs: 'zoom', values: { Zoom: 60 } },
  { id: 'mid', label: 'Mid beam', genres: ANY, energy: ['calm', 'medium', 'wild'], values: { Zoom: 25 } },
  { id: 'zoom-pulse', label: 'Zoom pulse', genres: ANY, energy: ['medium', 'wild'], values: {}, steps: [{ Zoom: 10 }, { Zoom: 40 }], measure: 1 },
  { id: 'gobo', label: 'Gobo', genres: ANY, energy: ['calm', 'medium'], values: { Gobo1: { set: 2 }, Zoom: 20 } },
  { id: 'gobo-alt', label: 'Second gobo', genres: ['techno', 'edm', 'rock', 'hiphop', 'eighties'], energy: ['medium', 'wild'], values: { Gobo1: { set: 3 }, Zoom: 30 } },
  { id: 'prism', label: 'Prism', genres: ['edm', 'pop', 'eighties', 'latin', 'hiphop', 'rock'], energy: ['medium', 'wild'], values: { Prism1: { set: 2 }, Zoom: 15 } },
  { id: 'pin', label: 'Iris pinspot', genres: ['techno', 'edm', 'rock', 'corporate'], energy: ['calm', 'medium', 'wild'], values: { Iris: 10, Zoom: 10 } },
  { id: 'frost-wash', label: 'Frosted wash', genres: ANY, energy: ['calm', 'medium'], values: { Frost1: 100, Zoom: 60 } },
  { id: 'gobo-frost', label: 'Soft gobo texture', genres: ['hiphop', 'corporate', 'latin', 'pop', 'eighties'], energy: ['calm', 'medium'], values: { Gobo1: { set: 2 }, Frost1: 40, Zoom: 40 } },
  { id: 'prism-gobo', label: 'Prism through a gobo', genres: ['techno', 'edm', 'rock'], energy: ['wild'], values: { Prism1: { set: 2 }, Gobo1: { set: 3 }, Zoom: 25 } },
]
export const STROBE = { id: 'strobe', label: 'Strobe', steps: [{ Dimmer: 100 }, { Dimmer: 0 }], measure: 0.25 }

/**
 * MAtricks variants: how the running movement and dimmer effects are spread
 * over the fixtures. `matricks`: MAtricks properties set on the selection
 * (manual: keyword_matricks); `phase`: [from, to] degrees spread over the
 * selection, written as the effect's phase range.
 * A label never ends in a digit: it names a MAtricks pool object, and grandMA3 renames a taken
 * name ending in a number by counting it up ("Wings 2" became "Wings 3", onPC 2.5.1.1), so the
 * copy would no longer read as the app's own.
 */
export const MATRICKS_POOL = [
  { id: 'spread', label: 'Phase spread', matricks: {}, phase: [0, 360] },
  { id: 'unison', label: 'Unison', matricks: {}, phase: [0, 0] },
  { id: 'half', label: 'Half spread', matricks: {}, phase: [0, 180] },
  { id: 'reverse', label: 'Reverse spread', matricks: {}, phase: [360, 0] },
  { id: 'wings2', label: 'Two wings', matricks: { XWings: 2 }, phase: [0, 360] },
  { id: 'blocks2', label: 'Two blocks', matricks: { XBlock: 2 }, phase: [0, 360] },
  { id: 'groups2', label: 'Two groups', matricks: { XGroup: 2 }, phase: [0, 180] },
  { id: 'shuffle', label: 'Shuffle', matricks: { XShuffle: 7 }, phase: [0, 360] },
  { id: 'wings4', label: 'Four wings', matricks: { XWings: 4 }, phase: [0, 360] },
]

/**
 * The "compact" library size builds only these variants (each effect cue keeps its full-pool cue number,
 * each MAtricks object its number): spread both ways, unison and two wings. About half the effect cues.
 */
export const COMPACT_MATRICKS = ['spread', 'unison', 'reverse', 'wings2']

/** The variants a show was built with: `ids` (the plan's MAtricks), or the whole pool. */
const variantsOf = (ids) => (ids?.length ? MATRICKS_POOL.filter((m) => ids.includes(m.id)) : MATRICKS_POOL)

/**
 * What each section does inside a song's identity, per genre. Data, not code:
 *   movement   null = off, or { rate, size }  the movement speed master runs at a quarter of the tempo
 *              (one master beat per bar) × rate, and a form's cycle is 2 master beats, so
 *              rate 1 = one cycle per 2 bars, 0.5 = 4 bars, 2 = 1 bar. A verse stays at 1 or below.
 *              size: the movement sequence's temp fader in percent (the owner: at temp 50 a relative
 *              pan/tilt phaser swings half as far); a drop row's unsureSize is for a drop not out of a build.
 *   dimmer     null = off, or { rate, intensity, effect? }   rate × the beat; intensity 0–100
 *              (`effect` overrides the song's dimmer effect, e.g. a slow one in a breakdown)
 *   strobeBars strobe for this many bars from the start of the section
 *   beam       a BEAM_POOL id, 'song' for the song's own beam, or null for none
 * `verse` is a list indexed by the drops the song has had so far (the last entry
 * for every drop after): verses start nearly still and step up after the first drop.
 * A [from, to] pair ramps with buildProgress: rates double in musical steps, intensities rise linearly.
 * A rate that would put a speed master above 225 BPM is halved until it fits (the engine's fitRate),
 * so fast-tempo builds start their dimmer ramp at half time to leave room to rise.
 */
const BREAKDOWN = { movement: null, dimmer: { rate: 0.5, intensity: 40, effect: 'breathe' }, strobeBars: 0, beam: 'wide' }
const STILL_BREAKDOWN = { movement: null, dimmer: null, strobeBars: 0, beam: 'wide' }

export const SECTION_TABLE = {
  edm: {
    verse: [
      { movement: { rate: 0.5, size: 40 }, dimmer: { rate: 0.5, intensity: 40 }, strobeBars: 0, beam: null },
      { movement: { rate: 1, size: 60 }, dimmer: { rate: 0.5, intensity: 60 }, strobeBars: 0, beam: 'song' },
    ],
    build: { movement: { rate: [1, 2], size: [60, 100] }, dimmer: { rate: [0.5, 2], intensity: [60, 100] }, strobeBars: 0, beam: 'tight' },
    drop: { movement: { rate: 2, size: 100, unsureSize: 70 }, dimmer: { rate: 1, intensity: 100 }, strobeBars: 4, beam: 'song' },
    breakdown: BREAKDOWN,
  },
  techno: {
    verse: [
      { movement: { rate: 0.5, size: 40 }, dimmer: { rate: 0.5, intensity: 40 }, strobeBars: 0, beam: 'tight' },
      { movement: { rate: 1, size: 60 }, dimmer: { rate: 0.5, intensity: 70 }, strobeBars: 0, beam: 'song' },
    ],
    build: { movement: { rate: [1, 2], size: [60, 100] }, dimmer: { rate: [0.5, 2], intensity: [70, 100] }, strobeBars: 0, beam: 'tight' },
    drop: { movement: { rate: 2, size: 100, unsureSize: 70 }, dimmer: { rate: 1, intensity: 100 }, strobeBars: 2, beam: 'song' },
    breakdown: BREAKDOWN,
  },
  rock: {
    verse: [
      { movement: { rate: 0.5, size: 40 }, dimmer: null, strobeBars: 0, beam: null },
      { movement: { rate: 1, size: 60 }, dimmer: { rate: 0.5, intensity: 50 }, strobeBars: 0, beam: 'song' },
    ],
    build: { movement: { rate: [1, 2], size: [60, 100] }, dimmer: { rate: [1, 2], intensity: [50, 100] }, strobeBars: 0, beam: 'tight' },
    drop: { movement: { rate: 2, size: 100, unsureSize: 70 }, dimmer: { rate: 1, intensity: 100 }, strobeBars: 1, beam: 'song' },
    breakdown: STILL_BREAKDOWN,
  },
  pop: {
    verse: [
      { movement: null, dimmer: null, strobeBars: 0, beam: null },
      { movement: { rate: 1, size: 60 }, dimmer: { rate: 1, intensity: 50 }, strobeBars: 0, beam: 'song' },
    ],
    build: { movement: { rate: [1, 2], size: [60, 100] }, dimmer: { rate: [1, 2], intensity: [40, 90] }, strobeBars: 0, beam: null },
    drop: { movement: { rate: 2, size: 100, unsureSize: 70 }, dimmer: { rate: 1, intensity: 90 }, strobeBars: 0, beam: 'song' },
    breakdown: STILL_BREAKDOWN,
  },
  hiphop: {
    verse: [
      { movement: { rate: 0.25, size: 40 }, dimmer: null, strobeBars: 0, beam: null },
      { movement: { rate: 0.5, size: 60 }, dimmer: { rate: 1, intensity: 50 }, strobeBars: 0, beam: 'song' },
    ],
    build: { movement: { rate: [0.5, 1], size: [60, 100] }, dimmer: { rate: [1, 2], intensity: [40, 80] }, strobeBars: 0, beam: null },
    drop: { movement: { rate: 1, size: 100, unsureSize: 70 }, dimmer: { rate: 1, intensity: 80 }, strobeBars: 0, beam: 'song' },
    breakdown: STILL_BREAKDOWN,
  },
  eighties: {
    verse: [
      { movement: null, dimmer: { rate: 0.5, intensity: 30 }, strobeBars: 0, beam: null },
      { movement: { rate: 1, size: 60 }, dimmer: { rate: 1, intensity: 50 }, strobeBars: 0, beam: 'song' },
    ],
    build: { movement: { rate: [1, 2], size: [60, 100] }, dimmer: { rate: [1, 2], intensity: [50, 90] }, strobeBars: 0, beam: null },
    drop: { movement: { rate: 2, size: 100, unsureSize: 70 }, dimmer: { rate: 1, intensity: 90 }, strobeBars: 0, beam: 'song' },
    breakdown: BREAKDOWN,
  },
  latin: {
    verse: [
      { movement: { rate: 0.5, size: 40 }, dimmer: null, strobeBars: 0, beam: null },
      { movement: { rate: 1, size: 60 }, dimmer: { rate: 1, intensity: 40 }, strobeBars: 0, beam: 'song' },
    ],
    build: { movement: { rate: [1, 2], size: [60, 100] }, dimmer: { rate: [1, 2], intensity: [40, 80] }, strobeBars: 0, beam: null },
    drop: { movement: { rate: 2, size: 100, unsureSize: 70 }, dimmer: { rate: 1, intensity: 80 }, strobeBars: 0, beam: 'song' },
    breakdown: STILL_BREAKDOWN,
  },
  corporate: {
    verse: [
      { movement: null, dimmer: null, strobeBars: 0, beam: null },
      { movement: { rate: 0.25, size: 60 }, dimmer: null, strobeBars: 0, beam: 'song' },
    ],
    build: { movement: null, dimmer: { rate: 0.5, intensity: [30, 60], effect: 'breathe' }, strobeBars: 0, beam: null },
    drop: { movement: { rate: 0.5, size: 100, unsureSize: 70 }, dimmer: { rate: 0.5, intensity: 60, effect: 'breathe' }, strobeBars: 0, beam: 'song' },
    breakdown: STILL_BREAKDOWN,
  },
}
/**
 * Fade times between looks, in beats (the engine converts with the tempo). A change
 * onto a drop snaps; everything else fades. `FaderMaster Sequence n At x Fade t` fades on the
 * console (sequenceLevel), and at 0 switches the sequence off; `Off Sequence n` has no fade that
 * shows (the playback is off at once). The master scales intensity, so a dimmer layer fades out by its
 * master; movement fades in, out and between sizes on its temp fader (`FaderTemp`, sequenceTemp). Raise
 * a master again only with or after its next Goto (raising it alone restarts the sequence at cue 1).
 */
export const FADE_BEATS = { effect: 1.5, colour: 8, breakdown: 4, drop: 0 }

/** A genre missing from the table: calm, no strobe. */
export const DEFAULT_SECTION_ROW = SECTION_TABLE.pop

function suits(entry, genre) {
  return entry.genres.includes('*') || entry.genres.includes(genre)
}

/** 0–1 → 'calm' | 'medium' | 'wild' */
export function energyBand(energy) {
  if (!(energy >= 0.34)) return 'calm'
  return energy >= 0.67 ? 'wild' : 'medium'
}

/** 0–1: how big a movement form is against SAFE_MOVE. */
export function moveSize(entry) {
  return Math.max(...entry.steps.flatMap((step) => Object.entries(step).map(([attr, v]) => Math.abs(v) / SAFE_MOVE[attr])))
}
const MIN_MOVE_SIZE = 0.3 // a genre with a tiny effect size still gets a few gentle forms

/** One entry from the pool: genre, energy (and `fits`) first, never `avoid` while anything else is left. */
function pick(pool, { genre, band, avoid, recent = [], signature = (id) => id, fits = () => true }, rng) {
  const alternatives = pool.filter((e) => e.id !== avoid)
  const distinct = alternatives.filter((e) => signature(e.id) !== signature(avoid))
  const fresh = distinct.length ? distinct : alternatives
  const tiers = [
    fresh.filter((e) => suits(e, genre) && e.energy.includes(band) && fits(e)),
    fresh.filter((e) => suits(e, genre) && e.energy.includes(band)),
    fresh.filter((e) => suits(e, genre)),
    fresh,
    pool,
  ]
  let list = tiers.find((t) => t.length) || []
  for (const id of recent) {
    const remaining = list.filter((entry) => signature(entry.id) !== signature(id))
    if (remaining.length) list = remaining
  }
  return list.length ? list[Math.min(list.length - 1, Math.floor(rng() * list.length))].id : null
}

function pickIndex(count, avoid, rng) {
  if (!(count > 0)) return null
  const options = Array.from({ length: count }, (_, i) => i).filter((i) => count === 1 || i !== avoid)
  return options[Math.min(options.length - 1, Math.floor(rng() * options.length))]
}

/**
 * A new song's identity: palette, form (position index + movement), its dimmer effect and beam.
 * Palette, movement and position each differ from `previous` whenever the pool allows.
 * `positions` is how many position cues the console has (0 = no position layer).
 * `size` (the genre's effectSize, 0–1) prefers movement forms no bigger than it.
 */
export function chooseSongIdentity(genre, energy, previous = null, rng = Math.random, { positions = 0, size = 1, beams = null, recent = [], colourSignatures = {} } = {}) {
  const band = energyBand(energy)
  return {
    genre,
    colour: pick(COLOUR_POOL, { genre, band, avoid: previous?.colour, recent: recent.map(x => x.colour), signature: id => colourSignatures[id] ?? id }, rng),
    position: pickIndex(positions, previous?.position, rng),
    movement: pick(MOVEMENT_POOL, { genre, band, avoid: previous?.movement, recent: recent.map(x => x.movement), fits: (e) => moveSize(e) <= Math.max(size, MIN_MOVE_SIZE) }, rng),
    dimmer: pick(DIMMER_POOL.filter((e) => e.id !== 'breathe' || band === 'calm'), { genre, band, avoid: previous?.dimmer, recent: recent.map(x => x.dimmer) }, rng),
    beam: pick(beams ? BEAM_POOL.filter((e) => beams.includes(e.id)) : BEAM_POOL, { genre, band, avoid: previous?.beam }, rng),
  }
}

/**
 * A different MAtricks variant from `current`, and from what the running effects last showed (`shown`) when it can,
 * among the variants the show was built with (`built`: ids; left out, the whole pool).
 */
export function nextMatricks(current, rng = Math.random, shown = [], built = null) {
  const pool = variantsOf(built)
  const fresh = pool.filter((m) => m.id !== current && !shown.includes(m.id))
  const options = fresh.length ? fresh : pool.filter((m) => m.id !== current)
  return options[Math.min(options.length - 1, Math.floor(rng() * options.length))].id
}

/** [from, to] ramps with progress: rates in doubling steps (so they stay musical), the rest linearly. */
function ramp(value, progress, { musical = false } = {}) {
  if (!Array.isArray(value)) return value
  const [from, to] = value
  const p = Math.max(0, Math.min(1, progress || 0))
  if (!musical) return Math.round((from + (to - from) * p) / INTENSITY_STEP) * INTENSITY_STEP
  const steps = [from]
  while (steps[steps.length - 1] * 2 <= to) steps.push(steps[steps.length - 1] * 2)
  // the top step is held back for the end of the build (its last bar or so), the rest spread before it
  const top = steps.length - 1
  return steps[p >= PEAK_AT ? top : Math.floor((p / PEAK_AT) * top)]
}

/** The row for a section; a verse list is indexed by the drops so far (default: the last verse). */
export function sectionRow(genre, section, dropsSoFar = Infinity) {
  const table = SECTION_TABLE[genre] ?? DEFAULT_SECTION_ROW
  const row = table[section ?? 'verse'] ?? table.verse
  return Array.isArray(row) ? row[Math.min(Math.max(0, dropsSoFar), row.length - 1)] : row
}

/**
 * Which layers are on and how hard, for a section of the song.
 * section null (silence, not yet known) is a verse. `dropsSoFar` picks the verse
 * (left out: the verse after a drop).
 * `unsure`: an unconfirmed drop played as the strongest verse takes the drop row's unsureSize.
 * @returns {{ colour, position, movement: null | { form, rate, size },
 *   dimmer: null | { effect, rate, intensity }, beam: string | null, strobe: boolean }}
 */
export function sectionState(identity, genre, section, buildProgress = 0, barsIntoSection = 0, dropsSoFar = Infinity, { unsure = false } = {}) {
  const row = sectionRow(genre, section, dropsSoFar)
  const p = section === 'build' ? buildProgress : 0
  const size = (unsure && sectionRow(genre, 'drop').movement?.unsureSize) || ramp(row.movement?.size ?? 100, p)
  return {
    colour: identity.colour,
    position: identity.position,
    movement: row.movement ? { form: identity.movement, rate: ramp(row.movement.rate, p, { musical: true }), size } : null,
    dimmer: row.dimmer ? {
      effect: row.dimmer.effect ?? identity.dimmer,
      rate: ramp(row.dimmer.rate, p, { musical: true }),
      intensity: ramp(row.dimmer.intensity, p),
    } : null,
    beam: (row.beam === 'song' ? identity.beam : row.beam) ?? null,
    strobe: barsIntoSection < (row.strobeBars || 0),
  }
}

/** Cue number of an effect entry in a MAtricks variant: entry 3, variant 4 → cue 304. */
export function effectCue(pool, id, matricksId) {
  const entry = pool.findIndex((e) => e.id === id)
  const variant = MATRICKS_POOL.findIndex((m) => m.id === matricksId)
  if (entry < 0 || variant < 0) return null
  return (entry + 1) * 100 + variant + 1
}

/** Cue number of a pool entry that has no MAtricks variants (colour, beam). */
export function poolCue(pool, id) {
  const i = pool.findIndex((e) => e.id === id)
  return i < 0 ? null : i + 1
}
