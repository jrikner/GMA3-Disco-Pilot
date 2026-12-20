# Disco Pilot track bridge

This optional helper reads rekordbox track data over Pro DJ Link using [Deep Symmetry Beat Link 8.0.0](https://github.com/Deep-Symmetry/beat-link) and its crate-digger parser. The app can still use the ordinary beat feed when the helper is unavailable.

## Build and check offline

From the repository root with a JDK 17 or later on PATH, run

```sh
sh tools/beat-link/build.sh
java -jar release/track-intel/bridge/bridge.jar --self-test
```

The build uses Maven Central. If Maven is unavailable, the script downloads Maven 3.9.9 into a temporary directory, verifies its SHA-512 digest, and removes it afterward. The default local Maven repository is `tools/beat-link/.m2/`. Set `BRIDGE_M2` to an absolute path for another cache. Keep `bridge.jar` alongside the entire `lib/` directory in Electron resources outside the app archive. Both the build and offline test avoid starting DJ Link. The helper requires Java 17+ at runtime.

The offline check exercises a synthetic 1,024-beat grid, repeated status suppression, a heartbeat, full refresh and a clear event. The optional argument accepts a recorded dbserver PSSI reply payload including its four-byte length. To reproduce the [XDJ-AZ sample from autoblink](https://github.com/strikeout/autoblink/blob/73a0294dcb760c434e7e32f62c979fb046d31ec6/crates/autoblink-core-dbserver/testdata/xdj_az_pssi.bin), run

```sh
sample=$(mktemp)
curl -fsSL https://raw.githubusercontent.com/strikeout/autoblink/73a0294dcb760c434e7e32f62c979fb046d31ec6/crates/autoblink-core-dbserver/testdata/xdj_az_pssi.bin -o "$sample"
java -jar release/track-intel/bridge/bridge.jar --self-test "$sample" |
  node tools/beat-link/check-phrases.cjs
rm -f "$sample"
```

The sample contains 20 phrases ending at beat 1008. Transitions from Up to Chorus occur on beats 227 and 627. Chorus starts may predict a drop. The recording establishes decoding only.

## Joining a DJ network

Run only after an operator explicitly enables track data. Launch `java -jar <absolute-path-to-bridge.jar> --live` with an open stdin pipe. Optionally append `--interface <local-IPv4>` to require a specific matching address. Beat Link selects its own interface. The helper checks the discovered routes before joining and refuses conflicting routes or a different selection. Close stdin or terminate the process to leave.

- Release UDP 50000 from Electron before starting. Beat Link binds that port exclusively for announcements. Keep Electron on 50001 for beats. Restore the ordinary discovery listener after the helper exits.
- The helper advertises a virtual CDJ and listens for status on UDP 50002. It exchanges discovery, media and database requests. It sends no transport, sync, beat, mixer or lighting commands.
- Discovery waits up to 15 seconds, with a 25-second overall startup limit. The helper exits after 15 seconds without any player status once connected. The helper observes announcements for four seconds and requires a free player number from 1 through 4. A number above 4 can cause Beat Link to borrow an existing player's identity for database requests, so the helper exits before starting metadata services if assigned one.
- Supports rekordbox tracks on players 1–6. Opus Quad compatibility mode is excluded. Device firmware, inaccessible dbserver ports, an unanalysed track or missing phrase analysis can limit the available fields.
- Two workers handle explicit per-load requests with an eight-job queue, 2.5-second socket timeout and at most one retry after five seconds. Beat Link manages its own discovery and media traffic and can also query rekordbox collections. Results from a previous track cannot update a new load. The helper skips grids exceeding 16,384 beats and analyses exceeding 1,024 phrases.

## Output

Each stdout line is one UTF-8 JSON object. Diagnostics use stderr. Handle these events by type before processing tracks.

| Type | Meaning |
| --- | --- |
| `device` | Announcement with number, address, name and colon-separated MAC in `mac` |
| `ready` | Virtual CDJ number and local address |
| `error` | Startup or runtime failure with `message`. Watch for process exit as well |
| No type | Player status, metadata changes or unload |

Track events are keyed by player number and address. Replace prior data when `trackId` changes. A null ID clears the player on unload or two seconds of missing status. The ID combines source player, source slot, track type and rekordbox ID and is scoped to the current media. Missing fields on an unchanged track preserve the previous metadata. Status carries `playing`, `looping`, `reverse`, `onAir`, `master` and the one-based `beat` if known. Playing is suppressed when the beat is unknown. Status repeats at least once per second while received. Available details repeat every 15 seconds.

Grid array index zero means track beat 1. Each entry contains absolute track milliseconds in `ms`, the beat within the bar in `beat`, and decimal `bpm` when valid. Phrase start beats and `endBeat` are one-based track beat numbers. Phrase labels normalize the low, mid and high mood vocabularies into intro, up, down, chorus, verse, bridge, outro and other.
