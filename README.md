# GMA3 Disco Pilot

**After Dinner rehearsal build** · Read the [current operator guide](docs/operator-guide.md) first. Use **Try Band Example** to try Band and DJ without a console. Take Over before dinner and speeches. Check any remaining looks at the desk. Resume Preview stays offline until you verify and arm again.

An Electron app that listens to the room, follows the tempo and genre of the music, and runs a grandMA3 show to it over OSC — looks per genre, beat-synced dimmer pulse, mover patterns, and a flash on drops.

## Pro DJ Link

Follow the [operator guide](docs/operator-guide.md#pro-dj-link) to scan and pair players and mixers. For track metadata, beat grids, phrase analysis and possible drop warnings, choose one DJ network and select **Start Track Data**. See the [Beat Link helper](tools/beat-link/README.md) for Java requirements and offline checks.

## How it works

- Everything is sent to the console as **command-line text** on one OSC address (`/cmd`), e.g. `Goto Sequence 901 Cue 22 Fade 1`, `Master 3.1 At BPM 125`.
- The default layered plan reserves **eight sequences** (901–908). The actual targets depend on the selected fixtures and offsets. Check the entire generated list.
- The setup builds those sequences for you by sending a build script over OSC (you can inspect every line first, or export it as a Lua plugin).
- **Recipe playback only.** Every cue line references a group and a preset. Commands are read-only. After verifying the build, ARM starts automatic cue selection from the music.

| Layered sequence | Purpose |
|---|---|
| start+0 | Colour |
| start+1 | Base |
| start+2 | Position |
| start+3 | Movement |
| start+4 | Dimmer FX |
| start+5 | Beam |
| start+6 | Strobe |
| start+7 | Hit |

Use the generated plan for the exact sequence and MAtricks ranges, preset pools and beat and movement speed masters. The movement rate varies with the design and musical section.

## Gig-day quick start

1. **Console** — *Menu → In & Out → OSC*: add a line with *Receive* and *Receive Command* = Yes, port `8000`, empty prefix, and enable *Enable Input*. Set *Send* = No on that line if its destination is this same machine (otherwise the console echoes its own playback messages back in). If the console requires a prefix, enter it under Advanced in the app. Make sure the laptop and console are on the same network.
2. `npm install`, then `npm run dev`.
3. **Set Up Console** (or **New Setup**) → enter the console IP → **Test Connection** (a line appears in the console's Command Line History / System Monitor).
4. Enter your fixture groups (group number or name, and whether they are movers / colour / dimmer-only), colour preferences and tonight's genres.
5. **Build the show** → **Check Console**. Review every proposed sequence, preset, MAtricks and both speed masters. The app reads back target metadata. It cannot verify the artistic content or uncover every use elsewhere in your show. Choose unused slots and inspect the script before sending it. Stop if anything is ambiguous.
6. **Open Dashboard**, pick the audio input, and let it listen (**Start Listening** if it is not already).

**Do a dry run before the gig.** The After Dinner bench run exercised ordinary layers on an isolated grandMA3 onPC 2.5.1.1 show. Hit and strobe activation were tested using simulated transport. The historical notes below do not establish acceptance of this revision. Use Setup to regenerate the recipe script after edits.

#### Verified on a console (onPC 2.5.1.1, plain OSC)

- Build script: every line accepted, sent at 80 ms per line (392 lines, 32 s), on a rig of 16 + 34 moving lights. Stored data read back from the console: 24 look cues, two-step relative pan/tilt phasers with phase spread across the fixtures, dimmer pulse, both speed-master links.
- `Goto Sequence S Cue N Fade T` changes the look from off and from running. The cue-first form (`Goto Cue N Sequence S Fade T`) is accepted but does nothing when `Fade` is given.
- Dimmer pulse rate measured on the console: exactly one bright/dim cycle per beat at 90, 120 and 174 BPM (the build sets `At Measure 1`; without it MA runs one step per beat, so half as fast). Mover phasers are left at one step per movement beat: a full sweep or circle takes 8 beats of the music.
- `On` / `Off Sequence`, `Master 3.x At BPM n`, the removal commands and the connection test message.
- Layering: Base → pulse → drop flash each take the dimmer, the flash releases back to the pulse, and `Off` on everything leaves nothing on stage. This needs *Off when Overridden* = No on the app's sequences, which the build script now sets (some shows default it to Yes, and then the first drop ends in a blackout).
- Not checked: light on a real rig (onPC without output hardware), colour-wheel groups in preset mode, a position preset.

### Import from the console

In setup, **Lights → Import from console** reads the open show (groups, fixture types, colour and position presets, used sequences and speed masters) and suggests a setup to review before applying. It is read-only on the console and needs no OSC output line: the console answers by UDP to this computer on port 9124. Flame, CO2 and fog devices are never pre-ticked. Verified on onPC 2.5.1.1 on the same Mac (`npm run test:e2e:import`); a console on the network is untested.

### During the show

| Key | Action |
|---|---|
| `1`–`8` | Lock a genre · `0` back to auto |
| `Space` | Tap tempo (BPM button returns to auto) |
| `N` | Next look |
| `D` | Drop / flash now |
| `B` | Blackout (sends `Off` to all app sequences) |
| `F` | Freeze — stop sending changes, keep what is on stage |
| `R` | Resync — re-send the full current state |

Without the genre model the app still runs: tempo, drops and looks work, and genre is guessed from tempo or set with the number keys. Full genre detection needs the model files below.

---

### Live layout on the console

1. In **Setup → Console**, use **Test Connection** and confirm the intended grandMA3 show. Leave Preview and clear the fixture selection.
2. In **Build the show**, choose **Install Layout on Console**. This changes the open show. It uses free slots for the **Disco Pilot Dinner** layout, the `DiscoPilotDinner` plugin, 23 appearances and up to 20 macros. Installing again reconnects to a matching layout. The app leaves a conflicting plugin in place and reports the conflict.
3. On the desk, open a Layout window and select **Disco Pilot Dinner** at the number the app reports.
4. Choose **Test Layout Sync** in the app. Look for **DISARMED** and **SYNC TEST OK** on the desk. The app waits for the plugin to confirm all 23 tiles. This check leaves playback disarmed and the console buttons inactive.

For live operation, leave **Sync display and accept presses while armed** enabled. Once the show is verified and armed, **Synced** means the plugin has confirmed a display update. Press a genre tile to lock it or **Auto** to release it. **Resend to Console** (`R`) resends both the show state and layout. Disarming stops updates and button handling.

If the live connection drops, the app retries and the App tile turns red with **APP LOST** after about 25 seconds. Allow incoming UDP on port 9124 on the computer running Disco Pilot. The plugin sends replies directly, so the desk needs no OSC output line. If you change shows or destinations, check the connection and pair the layout there.

Under **Advanced**, **Export Plugin Files to Downloads** saves a matching `.lua` and `.xml` pair. For manual installation, put both in `gma3_library/datapools/plugins`, import the XML into the Plugins pool and run the build command shown in the app. Once connected, use **Install Layout on Console** to pair it. **Remove from Console** checks the saved objects before deleting the layout, macros and appearances. It leaves the plugin and its library files in place.

### Building the DMG

`npm run build` writes `release/GMA3 Disco Pilot-<version>-arm64.dmg` (Apple Silicon), signed with your Developer ID certificate if one is in the keychain. To have it notarised as well, store credentials once with `xcrun notarytool store-credentials <profile>` and build with `APPLE_KEYCHAIN_PROFILE=<profile> npm run build`. The model files in `public/models/` must be in place first (`npm run check:models`), because they are packed into the app.

## 1. What you need

- **Node.js 20+**, a microphone or line input carrying the music
- **grandMA3** console or onPC, reachable over the network
- Optional, for automatic genre detection: Essentia runtime + a TensorFlow.js export of `discogs-maest-30s-pw-519l` (sections 3–6)

---

## 2. Fast install

### Download project files (first time)

Pick a root working directory first (example: Desktop):

```bash
mkdir -p ~/Desktop/Projects
cd ~/Desktop/Projects
```

Clone from GitHub:

```bash
git clone https://github.com/jrikner/GMA3-Disco-Pilot.git
cd GMA3-Disco-Pilot
```

Alternative:

- Download ZIP from GitHub (`Code -> Download ZIP`), extract it, then open a terminal in the extracted project folder.

### Update project files (if already cloned)

From your local repo folder:

```bash
git pull --ff-only
```

### Install and prepare runtime assets

From the repo root:

```bash
npm install
npm run setup:models
npm run check:models
```

What this does:

- Installs Node dependencies.
- Copies Essentia browser runtime files into `public/models/`.
- Downloads MAEST metadata (and labels when available), then validates model asset status.

At this stage, `check:models` may still report the TF.js graph as missing. That is expected until Section 6 is complete.

---

## 3. macOS setup

If you are on macOS and want the full MAEST conversion pipeline, do this once.

### Install Node

Using Homebrew:

```bash
brew install node
```

### Install a compatible Python

The conversion stack in this repo supports Python **3.9-3.12**.

```bash
brew install python@3.12
```

If `python3.12` is not found in your shell afterwards, add it to PATH:

```bash
echo 'export PATH="$(brew --prefix python@3.12)/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
```

### Create the converter virtual environment

```bash
npm run setup:python-ml
```

This creates `.venv-maest` and installs pinned dependencies used by this repo:

- `tensorflow==2.19.0`
- `tf-keras==2.19.0`
- `tensorflowjs==4.22.0`
- `tensorflow-decision-forests==1.12.0`

Notes:

- The script prefers `python3.12`, `python3.11`, `python3.10`, then `python3.9`.
- If `.venv-maest` already exists with the wrong Python release, it is recreated automatically.
- You do not need to manually activate `.venv-maest` before running `npm run convert:maest`.

---

## 4. Get the Essentia browser runtime ready

Run:

```bash
npm run setup:models
```

After this, you should have:

```text
public/models/essentia-wasm.es.js
public/models/essentia-wasm.module.wasm
public/models/essentia.js-core.es.js
public/models/discogs_519labels.txt
public/models/maest-30s-pw/metadata.json
```

If direct label download fails, the setup script automatically derives `discogs_519labels.txt` from `metadata.json` when possible.

---

## 5. Get the MAEST model

This project is built around:

- **Model:** `discogs-maest-30s-pw-519l`
- **Input:** mono audio at **16 kHz**
- **Taxonomy:** **519 Discogs styles**

Download the official frozen graph (`.pb`) and metadata (`.json`) from Essentia:

- Model index: [https://essentia.upf.edu/models/feature-extractors/maest/](https://essentia.upf.edu/models/feature-extractors/maest/)
- `.pb`: [https://essentia.upf.edu/models/feature-extractors/maest/discogs-maest-30s-pw-519l-2.pb](https://essentia.upf.edu/models/feature-extractors/maest/discogs-maest-30s-pw-519l-2.pb)
- `.json`: [https://essentia.upf.edu/models/feature-extractors/maest/discogs-maest-30s-pw-519l-2.json](https://essentia.upf.edu/models/feature-extractors/maest/discogs-maest-30s-pw-519l-2.json)

Example download commands:

```bash
curl -L -o ~/Downloads/discogs-maest-30s-pw-519l-2.pb \
  https://essentia.upf.edu/models/feature-extractors/maest/discogs-maest-30s-pw-519l-2.pb
curl -L -o ~/Downloads/discogs-maest-30s-pw-519l-2.json \
  https://essentia.upf.edu/models/feature-extractors/maest/discogs-maest-30s-pw-519l-2.json
```

---

## 6. Convert the MAEST graph to TensorFlow.js format

From the repo root:

```bash
npm run convert:maest -- \
  ~/Downloads/discogs-maest-30s-pw-519l-2.pb \
  ~/Downloads/discogs-maest-30s-pw-519l-2.json
```

This writes:

```text
public/models/discogs_519labels.txt
public/models/maest-30s-pw/metadata.json
public/models/maest-30s-pw/model.json
public/models/maest-30s-pw/group*.bin
```

Verify again:

```bash
npm run check:models
```

Expected status:

- Essentia runtime: ready
- Discogs labels: ready
- MAEST metadata: ready
- MAEST TF.js graph: ready

---

### Why the app allows eval

The packaged window's content security policy (`electron/csp.cjs`) has `script-src 'self' 'unsafe-eval'`. The Essentia runtime needs it. Its WebAssembly glue (`essentia-wasm.es.js`, Emscripten embind) builds functions with `new Function` while it loads. Under `'wasm-unsafe-eval'` alone it stops with an EvalError, and the genre model never loads. The app's own bundle, TensorFlow.js included, builds no code from strings.

This is accepted because the window loads only the app's own files. Remote, inline and `data:` scripts stay blocked; `tests/csp.test.mjs` checks that. The relaxed policy could be confined to the genre model by running it in a worker with its own policy.

---

## 10. Troubleshooting

### `npm run check:models` says TF.js graph is missing

Run conversion first:

```bash
npm run convert:maest -- /path/to/model.pb /path/to/model.json
```

### `git pull` fails because of local changes

Commit or stash your local changes first, then pull again:

```bash
git add -A
git commit -m "save local changes"
git pull --ff-only
```

### `npm run convert:maest` fails with `python: command not found` on macOS

Install compatible Python and set up repo venv:

```bash
brew install python@3.12
npm run setup:python-ml
```

### `npm run convert:maest` says `tensorflowjs` converter is missing

Run:

```bash
npm run setup:python-ml
```

or install the same packages into your own interpreter:

```bash
python3 -m pip install tensorflow==2.19.0 tf-keras==2.19.0 tensorflowjs==4.22.0 tensorflow-decision-forests==1.12.0
```

### `npm run setup:python-ml` fails with `No matching distribution found for tensorflow`

You are likely using an unsupported Python version (common case: Python `3.14`). Use Python `3.9-3.12`.

### `npm run setup:python-ml` fails with `ResolutionImpossible`

Rerun `npm run setup:python-ml`. The script pins a known-good dependency set and repairs old `.venv-maest` environments.

### `npm run convert:maest` fails with protobuf errors from `tensorflow_decision_forests` or `ydf`

Pull latest repo changes and rerun conversion. The repo uses a dedicated frozen-graph helper to avoid the problematic converter import path.

### I only have an `.onnx` file

That is not enough for this app. You need a TensorFlow.js graph export:

- `model.json`
- all referenced `group*.bin` shards

### The app opens but genre detection is unavailable

One or more of these files is still missing:

- `public/models/essentia-wasm.es.js`
- `public/models/essentia-wasm.module.wasm`
- `public/models/essentia.js-core.es.js`
- `public/models/discogs_519labels.txt`
- `public/models/maest-30s-pw/metadata.json`
- `public/models/maest-30s-pw/model.json`
- required `group*.bin` shards

Run:

```bash
npm run setup:models
npm run check:models
```

### No audio input or microphone error in app

- Check macOS permission: **System Settings -> Privacy & Security -> Microphone**.
- Make sure the correct input device is selected in the dashboard.
- Restart the app after granting permission.

---


---

## 11. Commands

```bash
npm run dev            # run the app (Vite + Electron)
npm run build          # package with the track reader (JDK 17+ needed, DMG on macOS)
npm test               # unit tests + tempo and drop detection benchmarks
npm run test:e2e       # full app run in Chromium with a fake microphone (needs `npx vite build` first)
npm run test:e2e:genre # load the real genre model in Chromium and classify the test track (needs the model files)
npm run setup:models   # fetch Essentia runtime + labels
npm run check:models
npm run convert:maest -- /path/to/model.pb
```

`DISCO_DEVTOOLS=1 npm run dev` opens DevTools.

## 12. Project structure

```text
electron/main.cjs              window, OSC over UDP, profile files
src/ma3/commands.js            MA3 command-line strings
src/ma3/showPlan.js            sequence layout + build script
src/ma3/luaExport.js           build script as a Lua plugin
src/engine/lightingEngine.js   what to send and when (pure, tested)
src/osc/client.js              /cmd sender, script runner, log
src/audio/                     capture, tempo, drop and genre detection
src/dashboard/                 live view, console panel, audio pipeline
src/wizard/                    setup steps
tests/                         unit tests and the end-to-end run
```

## License

MIT
