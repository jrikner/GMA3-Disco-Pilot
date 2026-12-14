# 2. Merge DJ timing into audio frames

## Status

Accepted for the passive listener. Equipment validation remains open.

## Context

A deck can report the tempo at its current pitch and the beat within its bar. A deck can also be playing in headphones, have an incorrect beat grid, or disappear mid-song. The audio input remains useful throughout a mix. In particular, the room can go quiet while a deck keeps sending beats.

## Decision

Use the audio callback as the only clock that feeds the lighting engine. The Electron main process listens on UDP 50000 and 50001 only when an operator selects an interface. It checks packet lengths and headers, filters sender addresses to the selected subnet, and publishes device and mixer state over IPC. The listener sends no packets. It never claims a device number.

The live deck selector accepts fresh beats from players 1–6. When mixer flags are available it excludes channels marked off air. The most recent eligible player wins. Hold the choice for eight more beats from that player unless it loses eligibility. Without mixer flags, a cued player can win. The operator can disable DJ input to return to audio.

On each audio callback, `mergeFrame` checks freshness again. A beat expires after two beat periods at the effective tempo. With no fresh live deck it returns the original audio object. With a fresh deck it attaches the original as `audioFrame` and supplies pitch-adjusted tempo, beat timing and a stable beat identifier. Only `source === 'link'` identifies a linked frame. Audio analysis can also supply `beatInBar`.

Manual tempo takes precedence over DJ timing, then audio. The engine counts each linked beat once and waits for beat one after the genre's look hold for periodic variations. Genre, song changes, sections and the quiet rule continue to use audio. A section change can still change a look between periodic variations. All lighting commands continue through the existing output path.

## Consequences

The listener requires no additional runtime package. Packet parsing, deck selection, merging and engine decisions can be tested independently with synthetic data. Look timing is limited by the audio callback and the paced output queue. DJ packets alone cannot run a show. Neither deck identity nor on-air flags establish track identity or musical sections. Virtual-player announcements, track metadata and analysed phrases need separate decisions after real equipment checks.

See the [protocol notes and validation plan](../pro-dj-link-handoff.md).
