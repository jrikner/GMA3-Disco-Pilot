# Pro DJ Link input: roadmap and handoff

Audience: an agent (or person) picking this up cold. Read sections 1 to 4 before writing code.
Status: nothing is built. This document is the plan and the brief.

Every protocol fact below is tagged:

- **[doc]** read from the Deep Symmetry "DJ Link Ecosystem Analysis" or "rekordbox export analysis" pages while writing this.
- **[memory]** written from recall, not re-read. Verify against the source in section 12 before relying on it.
- **[open]** not known. Find out; do not guess.

Offsets are hexadecimal unless marked decimal.

---

## 1. Why

GMA3 Disco Pilot listens to a room microphone or line input and guesses tempo, bars, sections (verse, build, drop, breakdown) and song changes. Measured on real music, that guessing is the weakest part of the app:

| What the app needs | From audio today | From the DJ network |
|---|---|---|
| Tempo | Right on most tracks, late by seconds, half/double mistakes | Exact, per deck, including pitch fader, updated every beat |
| Beat and downbeat | Bar tracking is at chance on real music | Beat-within-bar (1 to 4) on every beat packet |
| Position in the track | Unknown | Beat number since track start (status packet); milliseconds on CDJ-3000 |
| Sections | About 60% of time correct; most drops only "unsure" | rekordbox phrase analysis per track: intro, up, down, chorus, outro, verse, bridge |
| What comes next | Unknown; the app reacts after the fact | Known bars ahead: a drop can be prepared before it lands |
| Song change | Inferred from silence or a tempo jump | Track id changes; which deck is on air and tempo master |

The network is called PRO DJ LINK (Pioneer DJ / AlphaTheta). There is no public specification or SDK. Everything known comes from community packet analysis. Treat it as unofficial and able to change with firmware.

## 2. What exists in the app today

Read these before designing anything.

- `GLOSSARY.md`: the vocabulary. A **section** is exactly one of verse, build, drop, breakdown. There is no intro or outro. Use these words in code and UI.
- `docs/adr/0001-looks-are-combined-from-layers.md`: how a look is made.
- `src/audio/bpmDetector.js`: produces one **frame** about every 93 ms from the audio input.
- `src/dashboard/useAudioPipeline.js` and `src/dashboard/frameStep.js`: take each frame, update meters, feed the genre pipeline, call `engine.onFrame(frame)`.
- `src/engine/lightingEngine.js`: `onFrame(frame)` is the single entry for everything the engine learns about the music. It reads `frame.bpm`, `frame.tempoConfidence`, `frame.isSilent`, `frame.rms`, `frame.isOnset`, `frame.phraseStartMs`, `frame.downbeatConfidence`. It owns a section detector, made by an injectable factory (`createSections`, default `createSectionDetector` from `src/audio/sectionDetector.js`), and a song-change detector (`src/engine/songChange.js`).
- `src/engine/looks.js`: `SECTION_TABLE` (per genre: what each section does), `sectionState(...)` (takes `buildProgress`, `barsIntoSection`, `dropsSoFar`, and whether a drop is confirmed or unsure).
- `electron/main.cjs`, `electron/preload.cjs`, `electron/oscReceive.cjs`: the main process owns all sockets. The renderer talks to it only through `window.electronAPI` (IPC). `tests/oscReceive.test.mjs` shows how a `.cjs` main-process module is tested from `node --test`.
- `src/osc/`, `src/dashboard/sendGate.js`: everything sent to the console passes a send gate and a rate-limited queue. Pro DJ Link work must not add a second path to the console.

Behaviour that must survive unchanged when no DJ network is present: the app works exactly as it does now, from audio alone.

## 3. Architecture decision

**The DJ network becomes a second source of the same facts the engine already consumes. The engine keeps one entry point.**

```
audio input ──► bpmDetector ──► frame ─┐
                                        ├─► merge (pure function) ──► engine.onFrame(frame)
DJ network ──► main process ──► link ──┘
               (sockets, parsing)   state (IPC, ~10/s and on every beat)
```

- A new main-process module owns the UDP and TCP sockets and parses packets. It emits a small, plain **link state** object over IPC.
- A new pure function merges the latest link state into each audio frame before `engine.onFrame`. With no link state the frame passes through untouched.
- The engine gains optional frame fields. When present and trusted, they replace the audio-derived value; when absent, today's behaviour applies. No new engine entry point, no second timer loop.
- Audio stays on. It still supplies loudness (`rms`, `isSilent`) for the quiet-goes-to-breakdown rule, and it is the fallback the moment the link data goes stale or a deck plays an unanalysed track.

Proposed frame additions (all optional):

| Field | Meaning |
|---|---|
| `bpm`, `tempoConfidence` | From the link when a live deck is known: effective tempo, confidence 1 |
| `beatInBar` | 1 to 4, from the live deck |
| `beatNumber` | Beats since the start of the track, when the status packet carries it |
| `nextBeatMs` | Milliseconds until the next beat, at current pitch |
| `trackKey` | Stable identity of the track on the live deck (source player, slot, rekordbox id). A change is a song change |
| `linkSection` | `{ section, confirmed, barsIntoSection, barsToNext, next, buildProgress, phrase }` when phrase analysis is loaded for the track |
| `source` | `'audio'` or `'link'`, for the dashboard |

Why not let the engine subscribe to the link directly: the engine is pure and tested by feeding frames. Keeping that property is worth more than the indirection costs.

### The "live deck"

With two to four decks, one question decides everything: which deck is the audience hearing? Rule to implement and test as a pure function:

1. Candidates: decks that are **playing** and **on air**.
2. One candidate: that deck.
3. Several: the **tempo master**; if none of them is master, the one that has been on air and playing longest.
4. None: no live deck. Fall back to audio.
5. Hold a decision for at least 2 bars before switching, unless the current live deck stops or goes off air. During a blend the lights follow one deck, not both.

On-air state needs a DJM mixer that reports it. Without one, treat every playing deck as on air (rule 3 then decides). **[open]** how reliable on-air is on each mixer model; test on the owner's gear.

## 4. Roadmap

Each phase ships on its own and leaves the app better. Do them in order. Do not start a phase until the one before it has its tests and, where marked, a check on real equipment.

| Phase | Delivers | Network footprint | Needs real gear to accept |
|---|---|---|---|
| 0 | Decisions, packet fixtures, a fake-player test tool, a capture tool | None | No |
| 1 | Exact tempo and beat-in-bar from beat packets; device list | Listen only | Yes, one session |
| 2 | Per-deck play state, track identity, beat number, master and on-air; the live-deck rule; exact song changes | Joins the network as a virtual player | Yes |
| 3 | Sections from rekordbox phrase analysis; look-ahead (build ramps of true length, drop on the beat) | Reads analysis files from the players | Yes |
| 4 | Dashboard and setup screens, source switching, fallback, packaging | n/a | Yes |
| 5 | Hardening for awkward rigs and failure cases | n/a | Yes |

### Phase 0: groundwork

1. Put the open questions in section 11 to the owner. Phases 2 and 3 depend on the answers.
2. Decide build or borrow (section 9). Recommendation: write the listener and parsers in this repository with no new dependency for phases 1 and 2.
3. Write packet builders and parsers as a pair for each packet type, from the layouts in section 6, and test them against each other and against hand-written byte fixtures.
4. Write `scripts/fake-djlink.mjs`: broadcasts keep-alives, beat packets and status packets for two scripted decks on a chosen interface (loopback by default), following a small scenario file (deck 1 plays at 128, deck 2 comes in, master hands over, deck 1 stops). This is the equivalent of the fake console the end-to-end tests already use.
5. Write `scripts/capture-djlink.mjs`: records every UDP packet on ports 50000 to 50002 with a timestamp to a local file, and a replay mode for the fake tool. The owner runs it once on real gear. **Captures stay out of the repository** (device names and network addresses are in them); only small, hand-anonymised excerpts may become fixtures.

Done when: parsers round-trip, the fake tool drives a listener in a test, and the capture tool has been run once on real equipment or the owner has said when that will happen.

### Phase 1: listen only

- Bind UDP 50000 and 50001 (with address reuse, see section 8) on the chosen interface. Send nothing.
- From keep-alives: the list of devices (name, device number, address). From beat packets: per device BPM, pitch, effective BPM, beat-in-bar, time to next beat. From the mixer's on-air packet (same port): which channels are on air.
- Live deck without status packets: the device whose beat packets arrived most recently among on-air channels; with no mixer, the most recent sender. **[open]** whether this is good enough to be useful; it is still strictly better than audio for tempo and downbeat.
- Engine: when a live deck exists, `bpm` and `beatInBar` come from it; bar and phrase counting use real downbeats. Song-change and sections stay on audio.
- Dashboard: a "DJ link" indicator (not found / listening / n devices) and the tempo source.

Why first: it cannot disturb the DJ's network, it needs no device number, and by itself it fixes tempo and makes look changes land on the one.

Done when: unit tests on parsers and the live-deck function; an end-to-end test with the fake tool shows the dashboard tempo following a scripted deck and a pitch change within one beat; on real gear, the tempo matches the players' displays.

### Phase 2: virtual player

- Opt-in setting, off by default, with a plain warning (section 7).
- Claim a device number and send keep-alives so players send status packets to UDP 50002.
- From status packets per deck: play state, tempo master, sync, on air, track source (player, slot, type), rekordbox track id, beat number, beat-in-bar, effective tempo.
- Implement the live-deck rule in full. `trackKey` changes drive `newSong` in the engine in place of the audio song-change detector while the link is healthy.
- On CDJ-3000, absolute position packets give the playhead in milliseconds every 30 ms; use them when present for a tighter `nextBeatMs`.

Done when: tests for the claim sequence against the fake tool including a number conflict; tests for every row of the live-deck rule; on real gear with two decks, a mix from A to B changes the song identity once, at the right moment, and nothing on the players' screens shows an error or a lost link.

### Phase 3: sections from phrase analysis

- For the track on each deck, fetch its analysis (beat grid and song structure) from the player that holds the media (section 6.6), cache by `trackKey`, parse.
- Map beat number to phrase, and phrase to the app's four sections (section 5).
- Feed `linkSection` to the engine. When present it replaces the audio section detector for that track: inject through the existing `createSections` seam, or branch where the engine calls `sectionDetector.update`. A drop from phrase data is always **confirmed**.
- Look-ahead: `barsToNext` and `next` let the engine start a build ramp of the true length and land the drop's strobe and hit on the exact beat. Console latency can be compensated by sending early by a measured, configurable number of milliseconds.
- Tracks without phrase analysis (not analysed, analysis off, streaming, CD): keep link tempo and beats, sections fall back to the audio detector for that track only.

Done when: parser tests on fixture files including the masked form; mapping tests for all three moods; engine tests showing build, drop and breakdown change on the phrase boundary beat with no audio section input; on real gear, three known tracks show section changes on the dashboard on the bar they happen.

### Phase 4: screens and packaging

- Setup: choose the network interface (list with addresses, mark the one where DJ devices were seen), listen-only or virtual player, device number.
- Dashboard: per deck a compact row (number, playing, on air, master, tempo, section when known), the live deck marked, and the source of tempo and sections (audio or link). When the link goes stale, say so and say that audio has taken over.
- Persist settings with the existing profile mechanism.
- Packaging: see section 8.

### Phase 5: hardening

- Four real players on the network (no free number in 1 to 4).
- Link lost mid-song, cable pulled, player rebooted, interface changed.
- rekordbox running on the same Mac.
- Two apps on the Mac both wanting the ports.
- All-in-one units and controllers (section 7).
- A deck playing while off air for cueing must never drive the lights.
- Long-run soak: six hours of the fake tool with scripted chaos, no memory growth, no stuck state.

## 5. Mapping rekordbox phrases to sections

rekordbox labels phrases by mood. **[doc]** Mood 1 is high, 2 mid, 3 low. High mood uses Intro, Up, Down, Chorus, Outro. Mid and low use Intro, Verse 1 to 6, Bridge, Chorus, Outro.

Proposed mapping. It is a judgement about lighting, not a fact; the owner must confirm it (section 11) and it must live in one data table, per genre where it differs, next to `SECTION_TABLE`.

| Mood | rekordbox phrase | App section | Note |
|---|---|---|---|
| High | Intro | verse | Calm: use the "before the first drop" verse row |
| High | Up | build | `buildProgress` runs 0 to 1 across the phrase, or across consecutive Up phrases |
| High | Down | breakdown | |
| High | Chorus | drop | Confirmed |
| High | Outro | verse | |
| Mid, low | Intro | verse | Calm |
| Mid, low | Verse 1 to 6 | verse | Verse number can step intensity up |
| Mid, low | Bridge | breakdown | |
| Mid, low | Chorus | drop | Confirmed; whether it strobes is already decided per genre by `SECTION_TABLE` |
| Mid, low | Outro | verse | |

Other inputs worth using:

- **Fill-in** **[doc]**: an entry can flag a fill at the end of a phrase, with the beat where it starts. A fill before a Chorus is a natural place for the last bar of a build ramp or a single hit.
- **Up before Chorus**: an Up that does not lead into a Chorus is rising energy without a drop. Treat it as a build only when the next phrase is a Chorus; otherwise as a later verse. Test this choice with the owner's tracks.
- The owner's existing rule still applies on top: music quiet for more than about 3 seconds is a breakdown whatever the phrase says (the DJ may have cut the track).
- The DJ may loop, jump to a cue or scratch. Section always follows the **current beat number**, never elapsed time.

## 6. Protocol reference

Sources are listed in section 12. Re-read the source page for a packet before implementing it; this is a summary, not a specification.

### 6.1 Ports and header

- Every UDP packet starts with the 10 bytes `51 73 70 74 31 57 6d 4a 4f 4c` at 00 to 09. The packet type is the byte at 0a. **[doc]**
- The meaning of a type byte depends on the port it arrived on. **[doc]**
- Port 50000: announcements, number claims, keep-alives. Port 50001: beats, mixer on-air, fader start, tempo master handoff, CDJ-3000 absolute position. Port 50002: device status, media queries. Port 50004: touch audio. **[doc]**
- Most packets are broadcast; some are sent to one device. Track metadata uses TCP. **[doc]**
- Multi-byte fields are believed to be big-endian. **[memory]** The beat page does not say. Settle it with a fixture: 120.00 BPM must read as 0x2ee0 at 5a to 5b.

### 6.2 Announcement and keep-alive (port 50000)

- Types: 0a initial announce, 00 first-stage claim, 02 second-stage claim, 04 final claim, 06 keep-alive, 08 number conflict, 05 assignment finished, 01 and 03 mixer-assigned numbers. **[doc]**
- Device name: ASCII padded with 00, starting at 0b. **[doc]** Field length believed 20 bytes. **[memory]**
- Keep-alive (06): device number at 24. Mixer keep-alives are 0x36 bytes about every 1.5 s; CDJs about every 2 s. Then MAC and IP follow the number and a flag byte; exact offsets **[open]** (believed MAC at 26 to 2b, IP at 2c to 2f **[memory]**).
- A device is gone when its keep-alives stop. Use a timeout of several intervals (for example 7 s).

### 6.3 Claiming a number (phase 2 only)

Sequence **[doc]**: three initial announcements (0a) about 300 ms apart; three first-stage claims (00) with a counter; three second-stage claims (02) carrying IP, MAC, the wanted number at 2e, the counter at 2f and at 31 the value 01 for "assign me one" or 02 for "I want this one"; three final claims (04); then keep-alives (06). A device defending its number answers with a conflict packet (08, 0x29 bytes) and the newcomer must give that number up.

- The analysis suggests a number such as 07 for a virtual player. **[doc]** A widely used library recommends 5 and warns that 1 to 6 can take a real player's place. **[doc]** On CDJ-3000 networks 5 and 6 are real player numbers. **Default to 7; never claim a number a real device is announcing.**
- CDJ-3000s expect slightly different announcement and keep-alive bytes (byte 21 and byte 35 differ), and a wrong byte 35 "can knock CDJ-3000s off the network". **[doc]** Read the startup page in full and copy the exact bytes for the device type being imitated. This is the one place where a mistake hurts the DJ.
- A simpler path many tools use: skip the claim stages and only send keep-alives for a number nobody uses. **[memory]** Whether every player accepts that is **[open]**; decide after reading the page, and prefer the full sequence if there is doubt.

### 6.4 Beat packet (port 50001, type 28)

**[doc]** unless marked.

- Length 0x60. Device number at 21 (repeated at 5f).
- Sent on every beat. Players send them only while playing a rekordbox-analysed track; the mixer always sends them.
- Milliseconds, as if at normal pitch, until: next beat 24 to 27, second beat 28 to 2b, next bar 2c to 2f, fourth beat 30 to 33, second bar 34 to 37, eighth beat 38 to 3b. 0xffffffff means the track ends first.
- Pitch 54 to 57: 0x00100000 is normal speed, 0 is stopped, 0x00200000 is double. So `multiplier = pitch / 0x100000`. **[derived from the stated anchor values]**
- BPM 5a to 5b, times 100, at normal pitch. Effective tempo = BPM × multiplier.
- Beat within bar at 5c: 1, 2, 3, 4. This is the rekordbox grid's idea of the bar, so it is only as good as the track's analysis.
- Real time to the next beat = the packet's value ÷ multiplier.

Also on 50001:

- Mixer channels on air, type 03: one flag byte per channel, 00 off, 01 on; a longer form carries six channels. **[doc]**
- CDJ-3000 absolute position, type 0b, every 30 ms while a track is loaded: track length in seconds, playhead in ms, pitch as percent × 64 (signed), effective BPM × 10. Field offsets are only in a figure on the page: **[open]**, read the figure.
- Master handoff request 26 and response 27, sync control 2a: only needed if the app ever wants to become tempo master. It does not. Never send these.

### 6.5 Status packets (port 50002; phase 2)

Sent to a device that has announced itself, about every 200 ms. **[doc]**

Player status, type 0a **[doc]**:

- Device number at 21 and 24. Length varies by model: older players 0xd0 (no beat number), nexus 0xd4, nexus2 0x11c or 0x124, CDJ-3000 0x200. **Parse by offset and check the length before reading a field.**
- Track loaded from: player at 28, slot at 29 (01 CD, 02 SD, 03 USB, 04 rekordbox on a computer, 06 streaming), type at 2a (01 rekordbox-analysed, 02 unanalysed, 05 CD, 06 streaming). rekordbox track id at 2c to 2f. `trackKey` = player + slot + id.
- Play mode at 7b: 03 playing, 04 looping, 05 paused, 06 paused at cue, 09 searching, 11 end of track.
- Flags at 89: bit 6 playing, bit 5 tempo master, bit 4 sync, bit 3 on air. Older players send 00 here; then use play mode and treat on air as unknown.
- Pitch in effect at 8c to 8f, same scale as the beat packet. BPM at 92 to 93, times 100; 0xffff when no track.
- Beat number at a0 to a3: beats since the start of the track, 0xffffffff when unknown. Beat within bar at a6. Both absent on older players.

Mixer status, type 29: length 0x38; flag at 27 is f0 when the mixer is tempo master, d0 otherwise. **[doc]**

### 6.6 Getting a track's analysis (phase 3)

Two routes. Both need phase 2's track identity.

**Route A, the players' database server (TCP).** **[doc]** for the outline:

- Ask the player on TCP 12523 with the text query `RemoteDBServer`; it answers with a two-byte port (often 1051). Connect there.
- Messages start with `87 23 49 ae`, a transaction id, a two-byte type and typed arguments. A setup message names the asking device number.
- That number must be a **player number 1 to 4 that is present on the network**, not the target (1 to 6 on CDJ-3000s). With four real players there is no free number, and the analysis itself says to use the other route.
- Requests exist for metadata (2002), beat grid (2204) and for a named tag from an analysis file. **[memory]** the tag request is type 2c04, taking the file extension and the four-letter tag, which is how other tools fetch the song structure tag; confirm on the track metadata page.
- Beat grids from this route use a different entry layout from the file format (16-byte little-endian entries against 8-byte big-endian). **[doc]** Do not share a parser between them.

**Route B, reading the media over NFS.** The players export their USB and SD media read-only over NFS version 2. **[doc]** (stated by the Crate Digger project; the analysis page for NFS could not be loaded while writing this).

- Mount paths: SD is `/B/`, USB is `/C/`. **[doc]**
- Believed details **[memory]**: ONC RPC over UDP; ask the portmapper on port 111 for the mount and NFS services; the database is `PIONEER/rekordbox/export.pdb`; each track row gives the path of its analysis files, `…/ANLZ0000.DAT`, `.EXT` and on newer exports `.2EX`.
- Works whatever device number the app holds, and with four players. Cost: a small RPC/NFS client and a reader for `export.pdb` (a paged binary database; needed only to turn a track id into an analysis path).
- Newer all-in-one units write a second, encrypted database format alongside ("Device Library Plus"). **[memory]** Whether the old `export.pdb` is always present is **[open]**.

Recommendation: implement Route A first (far less code), make the fetch an interface with one function (`fetchAnalysis(deck) → { beatGrid, songStructure }`), and add Route B behind it when a four-player rig or a refusal on real gear demands it.

### 6.7 Analysis files (ANLZ)

**[doc]** unless marked.

- Big-endian throughout. File starts with `PMAI`, header length at 04, file length at 08. Then tagged sections: four-letter tag at 00, header length at 04, total length at 08.
- `.DAT` holds the basic sections, `.EXT` the extended ones, `.2EX` those added for CDJ-3000.
- **Beat grid `PQTZ`**: header length 0x18, entry count at 14 to 17, then 8-byte entries: beat within bar (2 bytes), tempo × 100 (2 bytes), time in ms at normal pitch (4 bytes). Entry n is beat n+1 of the track, which lines up with the status packet's beat number.
- **Song structure `PSSI`** (in the `.EXT` file; the format page does not say which file, another page does):
  - Header length 0x20. Entry size at 0c (always 0x18). Entry count at 10 to 11. Mood at 12 to 13 (1 high, 2 mid, 3 low). Last beat at 1a to 1b. Lighting bank at 1e.
  - Entries from 20, 24 bytes each: index at 00, **first beat of the phrase at 02 to 03**, kind at 04 to 05, flags k1 at 07, k2 at 09, k3 at 13, further beat markers at 0c, 0e, 10, fill flag at 15, beat where the fill starts at 16 to 17.
  - Kind to name. High mood: 1 Intro, 2 Up, 3 Down, 5 Chorus, 6 Outro (variants by the k flags). Mid mood: 1 Intro, 2 to 7 Verse 1 to 6, 8 Bridge, 9 Chorus, 10 Outro. Low mood: 1 Intro, 2 to 4 Verse 1, 5 to 7 Verse 2, 8 Bridge, 9 Chorus, 10 Outro.
  - A phrase ends where the next begins; the last ends at the header's last beat.
  - **Masking.** Files exported by newer rekordbox versions have everything after the entry count XOR-masked. The mask is the 19 bytes `CB E1 EE FA E5 EE AD EE E9 D2 E9 EB E1 E9 F3 E8 E9 F4 E1`, each added to the entry count, modulo 256. How the mask is indexed along the body is not stated on the page: believed to repeat every 19 bytes starting at the first masked byte. **[memory]** Detect masking by reading the mood raw: a value outside 1 to 3 means masked. **[memory]** Write the test from a real masked file before trusting any of this.
- Cue lists `PCOB` and `PCO2`, waveforms `PWAV`, `PWV3` to `PWV7`: not needed. Do not parse them.

## 7. Risks and limits

| Risk | What to do |
|---|---|
| The app disturbs the DJ's players (wrong claim, wrong keep-alive byte, stolen number) | Phase 1 sends nothing. Phase 2 is opt-in with a warning, defaults to number 7, never claims a number in use, stops announcing at once on a conflict packet, and has a visible off switch |
| The venue or DJ will not allow a laptop on the DJ network | The app must remain fully usable on audio alone. Say this in setup |
| Unofficial protocol; firmware may change it | Parse defensively: check the header, type and length; ignore what is not understood; never throw on a packet. Log unknown lengths once |
| Trademark | "PRO DJ LINK" is AlphaTheta's mark. Describe compatibility in plain words in the UI ("DJ link (Pioneer/AlphaTheta players)"); do not brand a feature with the mark or imply endorsement. Not legal advice: the owner decides the wording |
| Borrowed code and licences | The analysis pages describe the formats and may be implemented from. Do not copy source from other projects without checking the licence: Crate Digger is EPL-2.0; prolink-connect is MIT |
| Devices that do not take part | Opus Quad cannot join the network; XDJ-XZ behaves differently in number assignment and exposes the network over its USB port; XDJ-AZ exposes only two of four decks. **[doc]** Controllers driven by rekordbox on a laptop are a different case: **[open]** |
| rekordbox on the same Mac | It uses the same ports. One library reports that going online fails while rekordbox runs locally. **[doc]** Detect a failed bind and say so plainly |
| Four real players | No free number in 1 to 4: Route A is unavailable; phases 1 and 2 still work; phase 3 needs Route B |
| Bad analysis | Beat grids and phrases are only as good as the DJ's analysis. Keep the audio quiet rule; let the operator switch sections back to audio from the dashboard |
| Link-local addresses | Players without a DHCP server use 169.254.x.x. The Mac must have an address on the same network; the interface must be chosen explicitly, never guessed from the default route |

## 8. Platform notes (Electron, macOS)

- Sockets live in the main process only. New module `electron/djLink.cjs`, pure parsers beside it, IPC channels named like the existing ones (`djlink:start`, `djlink:stop`, event `djlink:state`), exposed in `electron/preload.cjs` with a returned unsubscribe function as `onOscReceived` does.
- `dgram.createSocket({ type: 'udp4', reuseAddr: true })`, bind the port on `0.0.0.0` to receive broadcasts, and filter by the chosen interface's subnet. Sending broadcasts needs `setBroadcast(true)` and the interface's broadcast address.
- Throttle IPC: send state at most about 10 times a second plus one message per beat of the live deck. Do not forward raw packets to the renderer.
- macOS asks for Local Network permission the first time an app talks to the local network. Check whether the packaged app already declares a usage description (`build.mac.extendInfo` in `package.json` has only the microphone one today) and add `NSLocalNetworkUsageDescription` if needed. Confirm on a packaged build, not in dev.
- The renderer's content security policy (`electron/csp.cjs`) needs no change if all networking stays in the main process.
- **Packaging trap, learned the hard way:** installers built from a checkout whose `node_modules` was a symbolic link shipped without a transitive dependency and could not start. If a dependency is added: build from a real `node_modules`, list the packaged archive to confirm the dependency and everything it requires are inside, and start the packaged app once.
- Prefer no new dependency. `dgram` and `net` from Node cover phases 1 to 3 Route A. Avoid native modules entirely: they complicate signing and the arm64 build.

## 9. Build or borrow

| Option | For | Against |
|---|---|---|
| Write it here (recommended for phases 1 and 2, and Route A) | A few hundred lines; no dependency; fits the repository's rule of minimal code; full control over what is sent on the DJ's network | The claim sequence must be exactly right |
| `prolink-connect` (TypeScript, MIT) | Implements the virtual player, status events and a track database from media or from rekordbox link **[doc]** | Not confirmed while writing this: its dependencies (a native SQLite module is suspected **[memory]**), Node version, how recently it was maintained, and whether it parses song structure. Check all four before adopting. It recommends device number 5, which is a real player number on CDJ-3000 rigs |
| Crate Digger / Beat Link (Java) | The reference implementations; the best place to read how something is done | Wrong language to embed. EPL-2.0: read for understanding, do not paste |

If Route B (NFS and `export.pdb`) becomes necessary, re-evaluate `prolink-connect` for that part alone before writing an NFS client.

## 10. Working rules for this repository

- Branch from `claude/overnight-run` (pull request 127), not from `main`: the layered engine, the section detector and the seams named above live there until that pull request merges. Suggested branch: `feat/dj-link`. One pull request per phase. Never push to `main`; never force-push.
- Tests: `npm test` must exit 0 before every commit. New unit tests go in `tests/*.test.mjs` (Node's built-in test runner, no framework). End-to-end tests are in `tests/e2e/` and need `E2E_CHROMIUM` pointing at an installed Chromium headless shell; they pick a free port themselves.
- The repository is public. No local paths, real show or track names, device names, network addresses or dates in code, fixtures, commits or pull requests.
- Minimal code, no new dependencies without a stated reason. A deliberate shortcut gets a comment starting `ponytail:` that names the limit and when to lift it.
- Use the glossary's words. Add "live deck", "DJ link" and "phrase" (rekordbox's, as distinct from the glossary's bar-count phrase: pick a different word, for example "analysed phrase") to `GLOSSARY.md` when they first appear in code.
- This is a decision worth recording: add `docs/adr/0002-…md` for "the DJ network is a second source merged into the frame; audio remains the fallback".
- Never send anything to a lighting console from this work. The engine's existing path, gate and queue are the only route.
- Never play audio in tests. Never require real DJ hardware in a test that runs in `npm test`.
- `verify/` holds a ledger of properties that must keep holding (the Build's overwrite protection, the engine's tempo and section invariants). Changing `src/engine/lightingEngine.js` makes rows stale; re-run and re-sync them as the existing history shows, and never weaken a property to get a pass. New candidates for a property: "the live-deck function returns exactly one deck or none", "a deck that is off air never becomes the live deck", "with no link state the merged frame equals the audio frame".

### Suggested file layout

```
electron/djLink.cjs            sockets, timers, IPC; no parsing logic
electron/djLinkPackets.cjs     pure: parse and build each packet type
electron/djLinkAnlz.cjs        pure: PQTZ and PSSI parsers, unmasking        (phase 3)
electron/djLinkDb.cjs          Route A client                                (phase 3)
src/djlink/liveDeck.js         pure: the live-deck rule
src/djlink/phraseMap.js        pure: mood + kind → section table and lookup  (phase 3)
src/djlink/mergeFrame.js       pure: audio frame + link state → frame
src/dashboard/useDjLink.js     subscribes to djlink:state
scripts/fake-djlink.mjs        scripted fake players for tests and demos
scripts/capture-djlink.mjs     record and replay real traffic (output never committed)
tests/djLinkPackets.test.mjs, tests/liveDeck.test.mjs, tests/mergeFrame.test.mjs,
tests/djLinkAnlz.test.mjs, tests/phraseMap.test.mjs, tests/e2e/djlink.e2e.mjs
```

### First tasks, in order

1. Read sections 1 to 4, `GLOSSARY.md`, `src/dashboard/frameStep.js`, and `onFrame` in `src/engine/lightingEngine.js`.
2. Open the sources in section 12 and re-read the pages for beat packets and keep-alives. Correct this document where it is wrong; keep the tags honest.
3. `electron/djLinkPackets.cjs`: header check, keep-alive parse, beat parse, on-air parse, with builders, and `tests/djLinkPackets.test.mjs`. Settle the endianness question with a fixture.
4. `scripts/fake-djlink.mjs` with one scenario.
5. `electron/djLink.cjs` listen-only, IPC, preload entry.
6. `src/djlink/liveDeck.js` (phase 1 form), `src/djlink/mergeFrame.js`, wire into `frameStep`, engine reads `beatInBar`.
7. Dashboard indicator. End-to-end test with the fake tool.
8. Stop. Open the phase 1 pull request. Ask the owner for a session on real gear before phase 2.

## 11. Questions for the owner

Phase 1 can start without these. Phases 2 and 3 cannot be finished without them.

1. Which players and mixer do you play on most (models), and how many decks? Do you ever play from rekordbox on a laptop linked to the players, or from an all-in-one unit?
2. Will the lighting Mac be allowed on the DJ network at your gigs, by cable to the same switch or mixer?
3. May the app join as a virtual player (it takes a device number and announces itself), or must it stay listen-only at gigs?
4. Is phrase analysis switched on in your rekordbox, and are your tracks analysed with it? (Without it, phase 3 gives nothing for that track.)
5. Does the mapping in section 5 match how you would light those phrases? In particular: is every Chorus a drop worth a strobe in EDM, and should Intro and Outro look like a calm verse?
6. During a blend of two decks, should the lights follow the incoming deck as soon as it is on air, or stay with the outgoing one until it is taken out?
7. When can you record ten minutes of real traffic with the capture tool (two decks, a mix, a loop, a pitch move)?

## 12. Sources

Read these directly; they are the authority, this document is not.

- DJ Link Ecosystem Analysis (Deep Symmetry): `https://djl-analysis.deepsymmetry.org/djl-analysis/` with pages `packets.html`, `startup.html`, `beats.html`, `vcdj.html`, `mixer_integration.html`, `sync.html`, `track_metadata.html`, `missing.html`. The NFS page address has moved or gone; find it from the index.
- rekordbox export analysis, analysis files: `https://djl-analysis.deepsymmetry.org/rekordbox-export-analysis/anlz.html`. The database format (`export.pdb`) is described on the same site.
- Crate Digger (Java, EPL-2.0): `https://github.com/Deep-Symmetry/crate-digger`. Its Kaitai Struct file for analysis files is the most precise statement of the PSSI layout and masking.
- Beat Link (Java): `https://github.com/Deep-Symmetry/beat-link`. Reference behaviour for the virtual player, the live-deck problem and metadata requests.
- prolink-connect (TypeScript, MIT): `https://github.com/EvanPurkhiser/prolink-connect`.

Things this document could not confirm and that must be checked before the phase that needs them:

| Item | Needed by |
|---|---|
| Byte order of beat and status fields | Phase 1 |
| Exact name, MAC and IP offsets in keep-alives | Phase 1 (names), phase 2 (building them) |
| Whether players accept keep-alives alone without the claim stages | Phase 2 |
| The exact CDJ-3000 announcement and keep-alive bytes | Phase 2 |
| Field offsets in the CDJ-3000 absolute position packet | Phase 2 |
| Whether beat packets alone identify the live deck well enough | Phase 1 |
| The database server's request for an analysis tag (type and arguments) | Phase 3 |
| PSSI mask indexing and the masked/unmasked test | Phase 3 |
| NFS ports, procedure numbers and file paths | Phase 3, Route B |
| "Device Library Plus" and whether the old database is always exported | Phase 3, Route B |
| prolink-connect's dependencies, maintenance state and phrase support | Section 9 |
