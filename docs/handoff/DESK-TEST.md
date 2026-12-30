# Desk test plan · Disco Pilot Audit Test

For the build in `release/pilot-1218/stage-Sutf7sF6`, made from `c4b2e00d`. Jonathan runs every step. This plan does not lift the console restriction for anyone else, and nothing in it has been run yet.

**This build cannot strobe on a desk** with restraint off, the default (fixed on 30 December in `claude/drops-and-tests`). Steps 4.7 and 4.9 will flash without a strobe. Build a new test app with the fix before the desk session and update the path below.

Do the parts in order. Parts 1 to 3 decide whether the rest is worth doing. Parts 8 and 9 are separate sessions.

## Stop and make it dark

- **In the app:** `B` is Blackout, **Take Over** releases everything over one second.
- **On the desk:** `Off Sequence 911 + 912 + 915`, with the app's **exact** numbers from step 2.5. Don't use `Thru`: Build skips occupied numbers, so a range can hold your own sequences.
- **If the app is gone:** wait 8 seconds. The desk releases by itself, unless step 6.4 has turned on "keep Base, Colour and Position on".

**End the session** if lights stay on after Take Over, if a sequence that isn't Disco Pilot's changes, or if grandMA3 freezes or quits. Note the time and keep the log (last section).

## Before you start

- [ ] A **copy of a show**, saved under a test name, on a spare desk or onPC. Not a show you need: onPC also saves by itself when it quits.
- [ ] That desk or onPC runs **standalone**, not in a session with any other station.
- [ ] No audience. Outputs off, or only fixtures you can safely flash. Parts 4 and 5 use **white flashes and strobe**, so warn anyone in the room.
- [ ] A separate MA user, profile and programmer for the app.
- [ ] Two spare speed masters with nothing linked to them. The app changes the BPM of everything linked to the ones it uses.
- [ ] Quit the installed Disco Pilot and the GrandPA app. Both Disco Pilots use UDP 9124.
- [ ] Music on an input of this Mac.
- [ ] For part 6: the Mac and the desk on a network cable with a switch between them. With onPC on the same Mac, see the note in part 6.

Open the test app from its folder; there is no need to install it:

```bash
open "/Users/JonathanRikner/Desktop/Projects/GMA3-Disco-Pilot/release/pilot-1218/stage-Sutf7sF6/mac-arm64/Disco Pilot Audit Test.app"
```

macOS asks for Local Network and Microphone access again, because this is a new app. Allow both. It starts with no setups.

## 1. Connection

Stores nothing in the show. It does run small Lua checks on the desk and prints one line in the command history.

| # | Do | Pass when |
|---|---|---|
| 1.1 | **New Setup** → **Console**. Enter the IP address, port and prefix. Press **Check Network**. | It names the right network port of this Mac. |
| 1.2 | Press **Test Connection**. | "grandMA3 … answered", and "Disco Pilot connected" is in the desk's command history. |
| 1.3 | **Lights** → **Import from console**. Keep a few groups on the desk screen open while it reads. | All groups arrive with the right fixtures. The desk stays usable during the read. |
| 1.4 | Import again straight away. | Same result. |

## 2. Build · writes to the show

| # | Do | Pass when |
|---|---|---|
| 2.1 | Pick your colour and position presets. In **Build the show** → **Show options**, choose **Compact**. Open **Build notes** if it is there. | No red message, and no "All White unavailable". Parts 4 to 6 need All White: every group must allow flash and have a white source. |
| 2.2 | Press **Check Console**. Choose the two spare speed masters, then check again. | "Console checked: the numbers Build writes are free", or "Free slots selected automatically". |
| 2.3 | Compare the user and profile in the "I confirmed a separate programming station" line with the desk. Tick it only if they are right. | They match. **Write down the user:** part 5 needs it. |
| 2.4 | Press **Send to Console**. Don't touch that user's programmer. | "Sent … commands", no red lines in the desk history, and the desk is out of Preview. |
| 2.5 | Look at the sequence, preset and MAtricks pools. | Only the planned numbers are new. **Write down every sequence number.** |
| 2.6 | Press **Check Console** again. | "Verified … objects. No recipe writes needed." |
| 2.7 | Save the show. Quit and reopen grandMA3, load the show, press **Test Connection**, then **Check Console**. | Same message as 2.6. If it reports conflicts with its own objects, BUG-020 has failed. |

Save the setup with ⌘S.

## 3. Go or no-go

| # | Do | Pass when |
|---|---|---|
| 3.1 | **Open Dashboard**. Choose the input, **Start Listening**. | The level moves and a BPM appears. |
| 3.2 | Press **Verify Console**. Press it again when it finishes. | Both end in "Verified · Output disarmed". The desk stays usable. |
| 3.3 | **Tools** → **System** → **Run 60 s self-test**. Keep music playing the whole minute. | **GO**. Write down replies and slowest reply. |

On **NO GO**, stop here and fix what it lists.

## 4. Live basics

| # | Do | Pass when |
|---|---|---|
| 4.1 | Read the "ARM sends" line, then press **ARM**. | That look comes on. The header says "Desk confirmed …" with a time in ms. |
| 4.2 | Let it run for five minutes. Cover the window with another app for one minute, then minimise it for one. | Lights keep following. The header shows no growing "missed" count. |
| 4.3 | Press `B`. Press `B` again. | Everything of Disco Pilot goes dark at once, then the look returns. |
| 4.4 | Press `W`. Press `W` again. | White comes on and goes off. |
| 4.5 | Press **Take Over**. | All Disco Pilot playback fades out in about one second. The app says "Listen Only". Other desk playback stays. |
| 4.6 | **Resume Preview**, **Verify Console**, **ARM**, then **DISARM**. | Same release as 4.5. No "Release unconfirmed". |
| 4.7 | ARM again. Tap about 128 BPM. In **Tools** → **Design** set **Strobe limit** to 5 and press **Apply live**, then **Close**. Press `D`. Watch the beat speed master. | If it was near 128, it drops to about 64 during the strobe and comes back afterwards. The strobe is never faster than 5 flashes per second; film it to count. |
| 4.8 | Press **Use Auto Tempo**. Wait until a dimmer or movement effect runs. Film the lights and press `G` exactly on a "1". | On the next "1" the effect starts again from its first step. **If it just carries on, Goto doesn't restart it** and FEAT-001 needs another method. |
| 4.9 | Before a drop you know, press `A`. | One flash and strobe when the bass returns. None after that until you press again. |
| 4.10 | While armed, quit the app and choose **Take Over and Quit**. | Playback releases before the app closes. Reopen the app and your setup. |

## 5. Preview on the desk while armed

Switch Preview on **as the user from step 2.3**. Another user's Preview doesn't test this.

| # | Do | Pass when |
|---|---|---|
| 5.1 | **Verify Console**, **ARM**, press `W` so white is on. Switch Preview on. | The app says "Blocked by Preview on the desk". White stays on. |
| 5.2 | Press `W` to end white. | **White goes off on stage right away**, still in Preview. This is the main unknown in BUG-004. If white stays, leave Preview at once and note it. |
| 5.3 | Press `N` twice. | Nothing changes on stage. |
| 5.4 | Press `B`. | The stage goes dark, still in Preview. |
| 5.5 | Press `B`, then leave Preview. | The look comes back by itself. |
| 5.6 | Press `W` twice. | White reaches full and goes off. Its fader isn't stuck at 0. |

## 6. Lost connection, lost app

**Resume show** should appear after every dropout here, also when the Mac's own cable is out and the app says "Release unconfirmed". That case is fixed in this build and tested only with a simulated desk. If the button is missing, use **I checked the console**, **Verify Console**, **ARM**, and note it.

**onPC on the same Mac:** there is no cable to pull. For 6.1 to 6.4, switch off the OSC input line on the desk instead, and switch it on again to reconnect. I haven't tried this stand-in. Skip 6.5.

| # | Do | Pass when |
|---|---|---|
| 6.1 | Armed, with the look running, pull the **desk's** cable at the switch. Start a stopwatch. | All Disco Pilot playback is off within about 8 seconds. The app says "Output interrupted". Write down the seconds. |
| 6.2 | Plug it in and wait for the link. | **Nothing** comes on by itself. |
| 6.3 | Press **Resume show**. | The show is checked and the look returns within seconds. |
| 6.4 | DISARM. In **Tools** → **System** tick "If this app or its connection is lost, keep Base, Colour and Position on", then **Close**. Verify, ARM, press `W`, repeat 6.1. | White, movement, dimmer effects and beams stop within about 8 seconds. Base, colour and position stay, without movers swinging. |
| 6.5 | Reconnect and get the look back. Then repeat 6.1 with the **Mac's** cable, plug it in and press **Resume show**. | The desk behaves as in 6.4, and the look returns. |
| 6.6 | DISARM, or press **I checked the console** if output is still interrupted. Untick the option, Verify, ARM. In Activity Monitor force quit **Disco Pilot Audit Test**, by that exact name. | Everything is off within about 8 seconds. |
| 6.7 | Reopen the app. | It says output was interrupted and doesn't go live. **I checked the console**, Verify and ARM work. |
| 6.8 | While armed with white on, save the show on the desk under a new name. | The app releases everything, white included, and says the show name changed. |

## 7. Clean up

| # | Do | Pass when |
|---|---|---|
| 7.1 | DISARM. Load the test show under its **original** name. | No Disco Pilot sequence is running. |
| 7.2 | **Build the show** → **Remove installation** → **Uninstall Disco Pilot**. Read the list on the app and in the desk history. | Only numbers from step 2.5 are listed. |
| 7.3 | Press **Recheck and remove unused objects from …**. | They are gone. Your own presets, groups and speed masters are unchanged. |
| 7.4 | Quit the test app before opening the installed one. | |

The console layout and the exported Lua plugin are not covered here. Test each in its own copy of the show.

## 8. Dante · separate session

This opens temporary subscriptions on real transmitters. Use a network that isn't carrying a show. Keep Dante Controller open and note the transmitter's flow count first.

| # | Do | Pass when |
|---|---|---|
| 8.1 | **Dante…** → choose the source → **Listen to Dante**. Then stop and start listening five times. | Audio arrives each time. After the last stop the flow count is back where it began. |
| 8.2 | Listening, unplug the source for 20 seconds, then plug it in. | The app reports the loss and reconnects by itself. |
| 8.3 | DISARM. Choose a **Backup audio input** in **Tools** → **System**, start listening, unplug the source. | After one failed reconnect: "Main input lost. Backup in use". Write down the seconds. |
| 8.4 | Watch the transmitter for one minute after plugging it in. | It returns to Dante after two clean checks. While the backup runs, a short muted subscription about every 9 seconds is **expected**. |
| 8.5 | Stop listening. | No flow left behind. |

## 9. Pro DJ Link · separate session

Passive listening only. Leave **Start Track Data** off, because it joins the DJ network as a player.

| # | Do | Pass when |
|---|---|---|
| 9.1 | **DJ Link** → **Scan for Devices**, with two decks playing. | Players and BPM are right. |
| 9.2 | Play both decks for a minute without a lock. | Tempo stays with one deck and doesn't jump between them. |
| 9.3 | Press `L`, then play both for another minute. | Tempo stays with the locked deck. |
| 9.4 | Press `K`. | Tempo moves to the next deck that is on air. |
| 9.5 | Unplug the DJ network for 15 seconds, then plug it in. | Audio takes over the tempo, then DJ Link returns by itself. |

## Results

Write one line per step that fails or surprises you: step, what you saw, clock time. Also keep:

- the numbers from 3.3, 6.1 and 8.3, and the films from 4.7 and 4.8
- the grandMA3 version, and whether it was a desk or onPC
- the app log: **Tools** → **Timeline** → **Show log file**. It contains the show name and every command, so keep it local.
