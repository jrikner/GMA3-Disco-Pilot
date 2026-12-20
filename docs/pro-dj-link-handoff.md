# Pro DJ Link input: roadmap and handoff

The passive listener and offline tools cover phases 0 and 1. **Real equipment acceptance remains open.** Parts of phases 2 and 3 are implemented for operator guidance. **Start Track Data** runs the [optional Beat Link helper](../tools/beat-link/README.md) to read metadata, beat grids and song structure. In DJ mode [Follow phrases](phrase-lighting.md) shapes the lighting while audio confirms drops. Warnings only, Classic and Band retain audio section control. The remaining roadmap describes proposals.

Open **DJ Link** beside BPM or **Tools → DJ Link**. Follow the [scan, pair and unpair instructions](operator-guide.md#pro-dj-link). Scanning and pairing remain passive. Track Data joins as a virtual deck until stopped or disconnected. A paired player supplies tempo, a mixer supplies channel flags, and the audio callback still runs the engine.

See [ADR 0002](adr/0002-dj-network-is-a-second-source.md) for the timing decision. Section 6 distinguishes the packet formats used today from future research.

Every protocol fact below is tagged:

- **[doc]** read from the Deep Symmetry "DJ Link Ecosystem Analysis" or "rekordbox export analysis" pages while writing this.
- **[memory]** written from recall, not re-read. Verify against the source in section 12 before relying on it.
- **[open]** not known. Find out; do not guess.

Byte offsets, packet sizes, field values and packet types are hexadecimal unless marked decimal. UDP and TCP port numbers are decimal.

---

## 1. Why

GMA3 Disco Pilot listens to a room microphone or line input and guesses tempo, bars, sections (verse, build, drop, breakdown) and song changes. Measured on real music, that guessing is the weakest part of the app:

| What the app needs | From audio today | Potential DJ data across all phases |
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
- `src/osc/`, `src/ma3/sendGate.js`: everything sent to the console passes a send gate and a rate-limited queue. Pro DJ Link work must not add a second path to the console.

Behaviour that must survive unchanged when no DJ network is present: the app works exactly as it does now, from audio alone.

## 3. Architecture decision

**The DJ network becomes a second source of the same facts the engine already consumes. The engine keeps one entry point.**

```
audio input ──► bpmDetector ──► frame ─┐
                                        ├─► merge (pure function) ──► engine.onFrame(frame)
DJ network ──► main process ──► link ──┘
               (sockets, parsing)   state (IPC, ~10/s plus live beats)
```

The main process receives keep-alives, player beats and mixer flags. The renderer stores the latest state. Each audio callback passes through `mergeFrame` before `frameStep`. With no fresh deck, the exact audio frame passes through unchanged. Stale data is rejected even if the renderer has received no new IPC message.

| Linked frame field | Meaning |
|---|---|
| `source` | Explicitly `'link'` on merged frames. Audio can also include beat-in-bar data. |
| `audioFrame` | Original input for genre, section, song-change and silence logic |
| `bpm`, `tempoConfidence` | Effective deck tempo at current pitch, confidence 1 |
| `beatInBar` | Beat 1–4 reported by the deck |
| `linkBeatId` | Device, receipt time and serial, stable across audio callbacks for that beat |
| `nextBeatMs` | Pitch-adjusted interval from the packet, or null when unavailable. No latency compensation. |

Manual tempo wins over DJ timing. In DJ mode the engine bypasses the audio tempo median and octave guard for the lighting tempo. It still updates the audio estimate in parallel. Periodic variations wait for a fresh beat one after the look hold. Audio section changes can still affect the look immediately. The audio pipeline must keep running. Three seconds of quiet still cause a breakdown.

### Live deck selection today

A player numbered 1–6 needs a valid beat less than two effective beat periods old. If mixer flags are available its channel must also be on air. Choose the most recent eligible sender, breaking receipt-time ties by packet serial. Keep the chosen deck for eight further beats from that player unless it becomes stale or goes off air. With no candidate, fall back to audio. Mixer flags expire after seven seconds. Devices disappear after ten seconds without traffic. Identical near-simultaneous beats from the same endpoint count once.

An endpoint combines the sender IP and logical player number. Pairing uses the advertised hardware address and number when available, falling back to the endpoint for beat-only devices. With no hardware address, a replacement at the same endpoint is indistinguishable. Automatic timing skips duplicate player numbers. Multiple DJ networks require an explicit network choice, and multiple active mixers require a mixer choice. Unpairing a player clears linked timing even during Freeze and leaves discovery running. Without them, a player heard only in headphones can drive tempo.

### Proposed phase 2 selection

Use explicit playing and on-air status. Among multiple eligible players, prefer the tempo master, then the longest continuously playing on-air deck. Retain the two-bar hold while the current deck remains eligible. Phase 2 would add beat number and track identity. Phase 3 would add analysed sections and look-ahead.

## 4. Roadmap

Each phase ships on its own and leaves the app better. Do them in order. Do not start a phase until the one before it has its tests and, where marked, a check on real equipment.

| Phase | Delivers | Network footprint | Needs real gear to accept |
|---|---|---|---|
| 0 | Decisions, packet fixtures, a fake-player test tool, a capture tool | Offline fixtures, optional UDP test tools | No |
| 1 | Deck tempo and beat-in-bar from beat packets, device list | Listen only | Yes, one session |
| 2 | Per-deck play state, track identity, beat number, master and on-air; the live-deck rule; exact song changes | Joins the network as a virtual player | Yes |
| 3 | Sections from rekordbox phrase analysis; look-ahead (build ramps of true length, drop on the beat) | Reads analysis files from the players | Yes |
| 4 | Dashboard and setup screens, source switching, fallback, packaging | n/a | Yes |
| 5 | Hardening for awkward rigs and failure cases | n/a | Yes |

### Phase 0 and 1 implementation

- `electron/djLinkPackets.cjs` builds and parses the three passive formats. Handwritten fixtures exercise byte order, both mixer sizes and malformed input.
- `electron/djLink.cjs` owns the passive UDP sockets and emits plain state to `src/dashboard/useDjLink.js`. Selection and expiry live in `src/djlink/liveDeck.js`. The renderer merges in `src/djlink/mergeFrame.js`.
- `node scripts/fake-djlink.mjs` defaults to loopback. Its 16-beat scenario has two players, a mixer handover and a pitch change from 128 to 136 BPM. It sends keep-alives, on-air flags and beats. Supplying an external interface address enables broadcast, so use that mode only on an isolated test network.
- `node scripts/capture-djlink.mjs` records UDP 50000–50002 on all interfaces to a new private `djlink-capture.jsonl` in the current directory. Stop with Ctrl+C. The capture includes addresses and device data. Keep it private and outside version control. `node scripts/capture-djlink.mjs --replay [file]` sends the recorded payloads to loopback with their original spacing. Source addresses change on replay. The app itself listens only on 50000 and 50001.

Run the offline checks with `node --test tests/djDiscovery.test.mjs tests/djLinkPackets.test.mjs tests/liveDeck.test.mjs tests/mergeFrame.test.mjs tests/musicEngine.test.mjs`. The accelerated engine endurance test uses synthetic frames and a paced in-memory queue. A six-hour network soak and memory measurements remain separate work.

### Acceptance before phase 2

1. On loopback, select the internal interface and check the dashboard follows the scripted handover and pitch change. Check fallback when beats stop.
2. With permission on real gear, compare tempo and downbeats against the player displays during a pitch move, a loop and a mix. Verify cue-only playback with the actual mixer. Check audio fallback with the link disconnected.
3. Check Local Network permission, bind errors, interface changes and coexistence with rekordbox in a packaged build. Retain only anonymised fixtures. Resolve the phase 2 questions in section 11 before considering any active network role.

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
- Feed `linkSection` to the engine. When present it replaces the audio section detector for that track: inject through the existing `createSections` seam, or branch where the engine calls `sectionDetector.update`. An Up → Chorus transition is only a possible drop. Never confirm a drop from the transition alone.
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
- The passive parsers read multi-byte integers big-endian. The independent beat fixture in `tests/djLinkPackets.test.mjs` decodes `2e e0` at 5a–5b as 120.00 BPM. Validate future status fields separately.

### 6.2 Announcement and keep-alive (port 50000)

- Types: 0a initial announce, 00 first-stage claim, 02 second-stage claim, 04 final claim, 06 keep-alive, 08 number conflict, 05 assignment finished, 01 and 03 mixer-assigned numbers. **[doc]**
- [Startup diagrams](https://djl-analysis.deepsymmetry.org/djl-analysis/startup.html) **[doc]** show the 20-byte, zero-padded keep-alive name at 0c–1f. Beat and on-air packets place the name one byte earlier at 0b–1e.
- A keep-alive is 0x36 bytes. Its total length is at 22–23, device number at 24, MAC at 26–2b and IPv4 address at 2c–2f. On a CDJ, 25 records whether another device was present at startup (01 present, 02 first device). The flag stays latched and cannot identify the device type. **[doc]**
- The reader expires old device entries after seven seconds. Beat freshness for timing is checked independently.

### 6.3 Claiming a number (phase 2 only)

Sequence **[doc]**: three initial announcements (0a) about 300 ms apart; three first-stage claims (00) with a counter; three second-stage claims (02) carrying IP, MAC, the wanted number at 2e, the counter at 2f and at 31 the value 01 for "assign me one" or 02 for "I want this one"; up to three final claims (04), then keep-alives (06). An assignment-finished message can end the final stage early. A device defending its number answers with a conflict packet (08, 0x29 bytes) and the newcomer must give that number up.

- The analysis suggests a number such as 07 for a virtual player. **[doc]** A widely used library recommends 5 and warns that 1 to 6 can take a real player's place. **[doc]** On CDJ-3000 networks 5 and 6 are real player numbers. **Default to 7; never claim a number a real device is announcing.**
- CDJ-3000s expect slightly different announcement and keep-alive bytes (byte 21 and byte 35 differ), and a wrong byte 35 "can knock CDJ-3000s off the network". **[doc]** Read the startup page in full and copy the exact bytes for the device type being imitated. This is the one place where a mistake hurts the DJ.
- A simpler path many tools use: skip the claim stages and only send keep-alives for a number nobody uses. **[memory]** Whether every player accepts that is **[open]**; decide after reading the page, and prefer the full sequence if there is doubt.

### 6.4 Beat packet (port 50001, type 28)

[Beat packets](https://djl-analysis.deepsymmetry.org/djl-analysis/beats.html) **[doc]** unless marked.

- Length 0x60. Device number at 21 (repeated at 5f).
- Sent on every beat. Players send them only while playing a rekordbox-analysed track; the mixer always sends them.
- Milliseconds, as if at normal pitch, until: next beat 24 to 27, second beat 28 to 2b, next bar 2c to 2f, fourth beat 30 to 33, second bar 34 to 37, eighth beat 38 to 3b. 0xffffffff means the track ends first.
- Pitch 54 to 57: 0x00100000 is normal speed, 0 is stopped, 0x00200000 is double. So `multiplier = pitch / 0x100000`. **[derived from the stated anchor values]**
- BPM 5a to 5b, times 100, at normal pitch. Effective tempo = BPM × multiplier.
- Beat within bar at 5c: 1, 2, 3, 4. This is the rekordbox grid's idea of the bar, so it is only as good as the track's analysis.
- Real time to the next beat = the packet's value ÷ multiplier.

Also on 50001:

- [Mixer on-air flags](https://djl-analysis.deepsymmetry.org/djl-analysis/mixer_integration.html), type 03 **[doc]**. Both the 0x2d and 0x35 byte layouts use 24–27 for channels 1–4 (00 off, 01 on). The longer layout puts channels 5 and 6 at **2d and 2e**, leaving a gap after channel 4. Byte 20 is 00 for four channels and 03 for six.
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

- The main process exposes `djlink:interfaces`, `djlink:start`, `djlink:stop` and `djlink:state` through the preload bridge. The listener uses two IPv4 UDP sockets with address reuse, wildcard binding and a sender-subnet filter derived from the chosen address. Two adapters sharing a subnet cannot be distinguished by this filter.
- Device state updates are throttled to about 10 per second with an exception for each live beat. Raw packets stay in the main process.
- `package.json` includes the shared live-deck module in the packaged app and declares `NSLocalNetworkUsageDescription`. Test the permission flow in the signed build.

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

- Tests: `npm test` must exit 0 before every commit. New unit tests go in `tests/*.test.mjs` (Node's built-in test runner, no framework). End-to-end tests are in `tests/e2e/` and need `E2E_CHROMIUM` pointing at an installed Chromium headless shell; they pick a free port themselves.
- The repository is public. No local paths, real show or track names, device names, network addresses or dates in code, fixtures, commits or pull requests.
- Minimal code, no new dependencies without a stated reason. A deliberate shortcut gets a comment starting `ponytail:` that names the limit and when to lift it.
- Never send anything to a lighting console from this work. The engine's existing path, gate and queue are the only route.
- Never play audio in tests. Never require real DJ hardware in a test that runs in `npm test`.
- `verify/` holds a ledger of properties that must keep holding (the Build's overwrite protection, the engine's tempo and section invariants). Changing `src/engine/lightingEngine.js` makes rows stale; re-run and re-sync them as the existing history shows, and never weaken a property to get a pass. New candidates for a property: "the live-deck function returns exactly one deck or none", "a deck that is off air never becomes the live deck", "with no link state the merged frame equals the audio frame".

## 11. Questions for the owner

These questions affect the real equipment check and phases 2 and 3.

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
| Byte order and layout of status fields on the target players | Phase 2 |
| Whether players accept keep-alives alone without the claim stages | Phase 2 |
| The exact CDJ-3000 announcement and keep-alive bytes | Phase 2 |
| Field offsets in the CDJ-3000 absolute position packet | Phase 2 |
| Whether beat packets alone identify the live deck well enough | Phase 1 |
| The database server's request for an analysis tag (type and arguments) | Phase 3 |
| PSSI mask indexing and the masked/unmasked test | Phase 3 |
| NFS ports, procedure numbers and file paths | Phase 3, Route B |
| "Device Library Plus" and whether the old database is always exported | Phase 3, Route B |
| prolink-connect's dependencies, maintenance state and phrase support | Section 9 |

### Scan and pair regression checks

After a renderer build, run `node tests/e2e/pairing.e2e.mjs` with fake audio and an in-memory receiver. Run `node tests/e2e/dj-native.e2e.mjs "<packaged executable>"` for the packaged loopback check. Avoid competing listeners on UDP 50000/50001.

Reference checks used the [Deep Symmetry startup notes](https://djl-analysis.deepsymmetry.org/djl-analysis/startup.html), [beat packet analysis](https://djl-analysis.deepsymmetry.org/djl-analysis/beats.html), and the [public CDJ-3000X and DJM-A9 recording](https://github.com/key2/libdjlink/blob/main/captures/reference-20260826-234257.pcap). Replay verification used in-memory windows from 172–180 and 214–222 seconds with eight seconds of preceding data for on-air state. Hardware validation remains open.
