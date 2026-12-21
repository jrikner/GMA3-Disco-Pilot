# Disco Pilot Operator

## First run

Start in **Rehearsal**. The Compact build shares its identifier and setup location with Layout Sync. Keep your previous app and a separate copy of the setup folder. Staging a second bundle alone does not isolate your data. Select **Save Setup…** or press **⌘S** in Overview or any setup step. Name the copy and choose **Save**. Selecting a saved setup opens a comparison before replacing the current one. Console and input settings stay on the computer. Manual tempo, locks from the live controls, DJ interface and recorder history reset when opening a different setup.

Rehearsal records what the engine would send. Console tests, Verify Console, import, Build and layout installation are separate operations that contact the desk. Use the dashboard without those actions for offline work.

## Dante input on Mac

1. Connect the Mac to the Dante network and allow **Local Network** access. Open **Overview → Dante input** or **Audio & tempo → Dante…** during playback. Choose the Ethernet interface by its IP address. Choose **Receiver outputs** to follow a patched RX, or **Transmitters** for a direct TX. **Refresh patch** reads the current network assignments. The app checks the selected RX again before opening its source. A receiver number, mixer channel and analog socket can all carry different audio.
2. **Live dBFS** shows device meter readings while the window is open. Silent indicates mute or silence, a dash means unavailable. Where live metering is unavailable, **Scan levels** samples the visible source channels in pairs, muted. Hover for the sample time. Select a row to listen. On a transmitter, **Mix B** adds a second channel from the same device, averaged to mono.
3. **Check level** measures the decoded feed briefly and releases it automatically. **Preview audio** plays the selected source on the Mac. Check the playback device first. Start with boost off. The input and playback meters show peak and RMS before and after the local monitor controls. Trim, boost and peak limiting affect only preview. Digital silence means packets arrived with zero samples. Very low readings can be noise. The preview stops when you select another channel or close the window.
4. Choose **Use Dante** in Overview, then **Start Listening** in playback. From the playback dialog, **Listen to Dante** applies the input immediately. A unicast input requests a temporary flow from that transmitter. Stop Listening releases it. If the device changes or the scan expires, open the window and scan again. The app does not edit other devices’ subscriptions.
5. For an existing multicast flow, select the advertised stream and choose channels by position in the flow. **Enter manually** accepts the multicast address (`239.255.x.x`, UDP 4321), channel count, sample rate and bit depth. AES67 streams are unsupported.

The selection stays on this Mac. Input loss never opens the microphone. To leave Dante, select a local input in Playback or choose **Use system input** in the Overview dialog.

### Monitoring during playback

Under **Audio & tempo**, open **Monitor mix**, choose the output device and click **Monitor on**. Click **Done** to return to the controls. The output meter and **Mute** stay on the playback screen. The monitor follows the selected feed, including the mono average of Input A and Mix B. Its gain runs from −60 to +42 dB and starts at −12 dB. Start low, especially with a microphone. Use headphones to avoid feedback. **Mute** leaves the lighting analysis running. Stopping listening, changing the source or opening Dante setup turns the monitor off.

The separate **Input gain** control changes lighting analysis only. Dante supports up to 64× manually and 32× on Auto. The dBFS value above the meter is the raw incoming peak. Open **Analysis details** for the full receiver path and network address. Auto checks unamplified audio in three-second windows and holds through silence or low noise. Monitor gain has no effect on the detected tempo.

## Rehearsal and live output

Playback opens offline. To go live after building the show, choose **Verify Console**, check the show and destination, then **ARM**. ARM sends the current look. To go back, choose **DISARM**, then **Rehearsal**. Desk looks may remain active. **Take Over** hands control to the desk. **Resume Preview** returns to offline rehearsal.

## Live layout

Clear the fixture selection, leave Preview and choose **Build the show → Install Layout on Console**. Open the numbered layout shown in the confirmation. The suffix identifies the layer buttons (D for dimmer, M for movement, B for beam, S for strobe). **Test Layout Sync** checks all 23 tiles without arming playback. If a rebuilt show has different layer buttons, install again. The installer uses free slots for the new combination and preserves the previous layout. Repeating an install for the same combination reconnects to its verified layout.

## Hands-free recipe playback

Select Band or DJ, the intended input and a direction. The dashboard starts listening when it opens. Confirm the level and tempo. After a successful build, Verify Console and ARM once. The engine follows the music, selects recipe cues, varies movement, times dimmer changes, and settles through breaks. It resumes on returning music while still armed. No cue-by-cue GO is required. Take Over before dinner or speech. Speech can look like music. A lost connection, interrupted session or Take Over requires operator action before returning to automatic playback.

The generated program defines presets in Preview and stores each cue as recipe lines. Every line names a group and a preset. Effect variants can also reference MAtricks. Change the preset on the desk to retune its dependent recipes. Protect the artist key with a separate group. Check movement around the actual position presets.

Older direct-cue setups require a new Build. The app drops custom playback commands when loading a setup and retains the old inventory for cleanup. Review the generated commands and referenced objects. Before accepting a receipt, check the exact cue numbers, parts, ordered recipe lines, groups, sources, modifiers, values and commands. Changed, extra or unreadable content can block verification even when counts match. Inspect the affected cue and recipe grid. Resolve the discrepancy before verifying again.

## Prepare a show

1. In Console, use **Check Network** to inspect the local route. **Test Connection** sends a diagnostic. Check the actual socket destination, command prefix, last reply and elapsed time. The Operator revision is the renderer asset identifier.
2. Select the existing beat and movement speed masters by name and number. A shared master drives every linked object when the app sends BPM. Check all affected links before arming. Reconcile a missing choice explicitly. Removal leaves the shared masters and their values intact. Review the Build range, commands, parts and time estimate. Large indivisible sequences can exceed the target part size. Allow extra time for reads and console processing.
3. Prefer another station with its own MA user, profile and programmer. Verify that editing on the operator station stays separate. Check Console and review conflicts. A partial read, unknown counts, changed show or uncertain Preview state requires another check. Stop interrupts the script between commands. Check Preview and unfinished objects on the desk before continuing.
4. Save the setup again after building. Build ownership uses local records plus fresh show evidence. Another computer or a legacy setup may need a new verified build. Review replacements carefully. Uncertain and shared objects can be retained during removal. Review the layout number after changing the fixture groups.
5. On the dashboard choose **Verify Console**. Verify the show and destination, then **ARM** sends the current look. A failed or timed-out read keeps playback disarmed. Resolve the cause and verify again.

### Remove an installation

Stop app playback. Verify the destination, show and data pool. In Build, open **Remove installation** and choose **Uninstall Disco Pilot**. With the app closed you can use the standalone **Uninstall Disco Pilot** macro on the desk. Inspect the proposed removals and retained objects before confirming either action.

Both paths recheck ownership and references across tracked generations in the current pool. They cover sequences, presets, MAtricks, macros, appearances, layout, plugin and uninstaller. Active, edited, reused, referenced or unprovable objects may stay. Read the console history, resolve the reason and repeat review. The macro stays while work remains. Check other pools separately. Older builds without reliable receipts require manual review.

### Keep shared presets safe

Map colours and positions to presets you maintain independently. If another setup uses a generated Disco Pilot preset, preserve the original until you have moved that dependency and checked the result. If the reader cannot identify the users of a preset, keep the occupied range intact. Choose a free range or inspect the references on the desk before continuing.

After **Stop**, check the original console for Preview and EditRecipe mode. If Preview Off failed, resolve both states there before trying the build again. Check for partially stored objects even if the app sent the final command.

### Export the two plugins

In the Mac app, each export creates a new folder in Downloads. Check the folder shown beside the button you used. Keep each Lua file together with its matching XML file.

| Action in Build | Files | Purpose |
| --- | --- | --- |
| **Export Lua Plugin to Downloads** | `DiscoPilotBuild.lua` and `DiscoPilotBuild.xml` | Build the recipe program |
| **Export Plugin Files to Downloads** in the layout settings | Paired `DiscoPilotDinner` Lua and XML files with a four-digit layer suffix | Create the matching **Disco Pilot** layout |

Export only saves files. If installation times out, check console history and the Plugins pool for `DiscoPilotDinner` before retrying. Leave an existing `DiscoPilot` installation in place until you have checked which setup uses it.

## Run and recover

Check the bottom strip before you trigger a look. It shows the destination, output state and any step required before arming. **Rehearsal** simulates playback. **Live output** sends to the displayed destination. The preview shows the requested look. Check actual fixture levels on the desk.

- Tap **Tap Tempo** at least three times to set BPM. **Use Auto Tempo** returns timing to DJ Link or audio. A genre pad locks the genre independently. Choose **Automatic** to release it.
- **Hold Look** keeps the composition while the beat runs. **Freeze Input** pauses automatic frame updates. Manual controls remain available. Release each control separately.
- **Flash Accent** requests a timed white hit. **All White** stays on until released or superseded. Use **End All White** to release it.
- **Take Over** hands control to the desk. Use the desk for blackout in Listen Only. **Resume Preview** returns to offline rehearsal.
- **Blackout** prioritises shutdown of the programmed look. Press B once. Use **End Blackout** to restore. In rehearsal this affects the preview only.

| Shortcut | Action |
| --- | --- |
| Space | Tap tempo |
| 1–8 / 0 | Lock the numbered genre / return to automatic |
| N / D | Next look / drop |
| A | Arm the next drop: the next bass return within 16 bars fires flash and strobe once, like a press on Drop. Press again to cancel |
| G | Downbeat: press on the 1, running dimmer and movement effects restart on the next 1 |
| F / B | Freeze or resume input / toggle blackout |
| R | Replay the preview or resend to the console when armed |
| W | All White: tap to latch, hold to flash |
| H | Hold or release the look |
| E | Flash Accent |
| L / K | Lock tempo to the current deck or release it / move tempo to the next on-air deck |

Shortcuts ignore repeated keys and text entry. Space activates a keyboard-focused button. Close an inspector with Escape or Done before using the playback shortcuts. Blackout can still be engaged with B outside an input field.

- **DISARM** stops new live output and releases tracked hit and strobe effects. Other looks may stay on stage. For darkness, use Blackout first. A successful UDP send cannot confirm the fixtures went dark.
- ARM saves the original show name, destination and arm time locally. If the record cannot be saved, rehearsal remains available and ARM is blocked. Older records can trigger recovery without those details.
- A pause of nine seconds or more since the last verification or matching heartbeat, or a clock reading earlier than that check, expires live permission when the app next checks it. Pending playback is discarded. A late reply cannot restore permission. Check the original desk for effects that may still be running.
- After a dropout, **Resume show** checks the show name and every Disco Pilot object on the desk, then sends the current look again. It takes a few seconds, never happens by itself, and refuses when the show or its objects changed. **I checked the console** clears the warning without sending anything.
- **Tools → System** has a choice for a lost app or connection. By default everything is released within about 8 seconds. The other choice keeps Base, Colour and Position on while flash, strobe, movement, dimmer effects and beams stop. A held look stays until you ARM again or turn it off on the desk.
- After an interrupted show or failed shutdown, check the original console and clear remaining effects there before acknowledging. Recheck the show before arming again. A matching show name alone cannot identify a copied show or detect every edit.
- The compact dashboard keeps warnings and critical controls visible. Panels scroll when space is limited.

## Tools

**Design** changes energy, repeat avoidance, layer holds and fade lengths. Apply affects this run. Save to setup while disarmed to remember settings. Breakdown can park held effects. Save a named copy again from Overview to update its file.

**Audition** compares two combinations at the same phase without sending commands. Position and beam drawings are illustrative. Console presets and actual fixture optics determine the result on stage.

**Strobe limit** in Design caps the flashes per second. Above it the shared beat master runs at half or a quarter speed while the strobe is on, so dimmer effects and zoom pulses slow down with it. It covers Disco Pilot's strobe only. Check the rate at the desk against the venue's rule.

**Timeline** snapshots up to 1,200 recent events and 1,200 meter samples. Refresh for new events. Filter by Decisions to hide commands, Output to review mode changes and failures, or Feedback to see marked moments. Export includes the full snapshot regardless of the filter. Select an event before marking an incorrect drop or unwanted look. Replay advances a visual cursor through the snapshot. It never issues commands or pauses a running show. Feedback stays local and does not train a model. The desktop app also writes a text file per day with every command, decision, disarm reason and slow or missing desk reply. **Show log file** opens its folder. A day stops at 20 MB and the last 60 files are kept. Export JSON before leaving if you need the record. The export can include operator command text. It contains no audio.

### Pro DJ Link

Open **DJ Link** beside BPM, or choose **Tools → DJ Link**. Start in rehearsal.

1. Click **Scan for Devices**. Starting from Off, this listens for broadcasts on local networks and leaves audio in charge. The initial scan lasts six seconds. New arrivals continue to appear. If more than one DJ network is present, choose one under **Network**. Selecting a specific adapter directly from Off starts automatic timing.
2. Check the player numbers, model names, IP addresses, effective BPM and beat within the bar. **Pair** one player to use only that deck, or choose **Automatic** to follow the mix. A paired mixer supplies on-air channels. If two mixers report channels, pair the one feeding the room.
3. Press **Start Listening** on playback to use deck timing. Audio remains responsible for genre, section changes and silence. After a restart, **Resume DJ Link** listens on the last network with the same pairs. It never starts by itself. A manual tempo (Tap Tempo, **½** or **2×**) has priority. **Use Auto Tempo** releases it.
4. **Unpair** a player to return to audio. Unpairing a mixer restores automatic mixer selection. **Audio only** keeps discovery active. Set **Network** to **Off · audio only** to close the listener and clear pairings.

Pairs belong to this session on this Mac. The app never sends a pairing request to a player. A missing paired deck stays selected and audio takes over after two missed beats. Reconnection requires fresh beats. If the mixer reports off-air, the player remains visible but cannot supply timing. Without mixer data a player in headphones can supply tempo. Validate the choice in rehearsal.

#### Track data and advance warnings

Choose a specific Ethernet interface, then select **Start Track Data**. This optional step joins the DJ network as a virtual player. It needs Java 17 or later, a free player number from 1 through 4 and compatible rekordbox media. If the reader cannot join, passive discovery and tempo remain available. **Stop Track Data** leaves the virtual player session and clears the track display.

The DJ Link panel shows the loaded title and artist, absolute beat, beat within the bar, phrase timeline and playback position when available. Start Listening and choose Automatic or pair a playing deck to see its track on playback. Without mixer data, check which deck is actually audible.

**Possible drop** appears up to 32 beats before an analysed build leads directly into a chorus. Read the beat count first. The seconds estimate uses grid timestamps and current pitch, rounded from the current beat. A chorus can arrive without a drop. Missing analysis, reverse playback, loops, pauses and stale positions suppress the warning. In **DJ** mode, **Follow phrases** shapes the look at 32, 16, 8, 4 and 1 beats before the chorus. Audio confirms automatic drops. Choose **Warnings only** to keep section control with audio.

**Remember Look** saves your preferred colour, movement and chase for this track and setup. See [DJ phrase lighting](phrase-lighting.md) for recall, overrides and musical decisions.

## Offline verification

Run npm test and npx vite build. With E2E_CHROMIUM pointing to a Chromium headless shell, run npm run test:e2e:output and npm run test:e2e:operator. The latter uses synthetic loopback traffic and a silent input with real model assets but WebGL disabled. The six-hour test in tests/musicEngine.test.mjs advances a simulated clock. Use node --expose-gc --test tests/musicEngine.test.mjs for memory samples after garbage collection.

Live console commissioning, real deck timing, network interruptions and a wall-clock soak remain separate checks.

When WebGL is unavailable, the dashboard uses tempo-based genre selection and displays a warning. CPU inference on the renderer can block manual controls. Choose a genre manually when the tempo alone is ambiguous.

## Design rehearsal candidate

Start in Rehearsal. Open **Tools → Design → Compare synthetic passage** for a repeatable, silent comparison of three restraint settings. It runs a separate seeded layered rig for 64 simulated seconds. The selected show, the live audio and Timeline are independent of this comparison. The comparison uses your current design settings, including both automatic exclusions. It omits manual Drop. Changing a setting clears the comparison. The last exposure counters refer to engine intent. The comparison measures simulated dispatch. Neither measures light from the fixtures.

**Apply** changes this run. **Save to setup** remembers the draft while disarmed. Save a named setup again from Overview to update its file. Changing tabs retains the draft. Closing Tools discards unapplied changes. Reset draft clears staged choices, including the draft motif list and map. Reset trims in Playback restores the saved trims, energy and direction without changing blackout, Freeze, effect mutes or output permission.

### Choosing a picture

- Off is the compatibility default. Moderate and High require confidence of 0.4 and 0.7 respectively, with a strength threshold of 0.6. A confirmed automatic strobe also needs confidence of 0.85. Peak recovery is 12 or 24 seconds, phrase hold is doubled or quadrupled and the strobe deadline is 2 or 1 seconds. These are rehearsal choices. Keep venue limits and fixture protections in place.
- An automatic exclusion blocks new automatic starts. Manual Drop can replace White, and White can take over a timed hit. Replay restores latched White. Blackout suspends it until release. Muting the hit, stopping or taking over clears it. Use the effect switches to mute manual starts too. **Flash and White** mutes the flash, Flash Accent and All White together, because one sequence plays them.
- Pick a preset, edit the name and select **Keep named motif**. Duplicate, edit, then keep the copy. Recall changes the draft and Apply makes it current. Up to 32 motifs travel with a setup. Layered shows use existing colour and movement cue IDs and available symmetry variants. Cue shows retain the programmed looks.
- Energy replaces the three-position gain when adjusted. Movement changes size. Contrast changes dimmer effect depth. Density can remove beam and dimmer layers. Variation uses the selected symmetry, available unison or a changing variant. Density and variation wait for a section or variant change. Held layers can retain their captured levels. The effect ceiling applies to automatic shaping of unlocked effects.
- **Tools → Stage** starts as a rehearsal draft. Assign roles, place groups and adjust palette exclusions. Check the capability notes and confirm that a group does not share fixtures with held groups. A drawing position never authorizes audience use.
- **Open 3D rehearsal** while disarmed. Map groups first. In Stage, compare A and B, review the draft, pause or scrub motion, adjust the camera or choose the 2D plan. Enter measured positions, aim, zoom and beam angle. Unknown calibration remains flagged. Compare floor intersections with an isolated grandMA3 3D view before trusting the prediction. Optical effects, motion and fixture-specific limits need a physical check.
- **Place every fixture from grandMA3.** In **Console**, test the connection. In **Lights → Import from console**, review the selected groups and expand **Other groups** to include additional arrangements. **Apply to setup** refreshes the 2D stage map for all selected fixtures and cells. It keeps existing roles and stores the previous draft. Recheck routing if a changed selection grid causes a patch review.
- In **Rehearsal → Tools → Stage**, select a marker to see its fixture ID, subfixture index and coordinates. **MA patch** uses X and Y from the fixture patch. When all the positions in a group are zero or unavailable, **MA grid** preserves that group’s selection pattern in its own row. **Selection order** is an illustrative fallback. A fixture in two groups appears in both. Use the stack selector for coincident markers. Drag a marker to move its group, or choose **Restore imported positions**. These edits stay in the app.
- **Calibrate 3D** uses separate measured optics, position, mounting angles and approved preset aims. Selection grid coordinates never supply physical distances or aim. Building from the map still requires explicitly choosing the saved map and checking the console.

### Running the night

**Next Look** and **Drop** can be triggered manually. **Lift energy** sets energy to 75% until another edit or reset. Choose the night phase with its six buttons; press the lit one again to turn it off. Each phase has editable effect level and density ceilings and a switch for automatic accents. Phase selection resets with the engine session. **Changes** beside Take Over lists everything that differs from the saved setup, such as trims, mutes, locks and phase. Press an entry to put that one thing back. Explicit phrase lengths use trusted audio bar evidence, including during DJ timing. An unknown phrase does not establish a boundary.

**Director cues** run for 16 seconds and offer Undo. A named signature uses the selected cue, requires Peak and has a two-minute cooldown. A later performance edit takes precedence over automatic restoration. Like and Dislike record explicit feedback. Enable local learning to count votes per cue. Review the highest positive score before selecting a suggestion. Export ratings separately. Reset ratings clears local scores and disables learning.

**Tools → System** shows preflight and queue activity, including simulated dispatches in rehearsal. **Backup audio input** names one ordinary input per setup. If the main input drops out while listening and one reconnect fails, the backup takes over, about 6 seconds after the loss. The app goes back when the main input has stayed good for two checks in a row, and needs more checks after each further loss. Monitoring stops and stays off while the backup runs. A first start that fails never uses the backup. **Run 60 s self-test** sends 120 harmless pings, then says GO or NO GO with every reason: lost or slow replies, Preview, audio, build and ownership checks. Verify the console and start audio first. Lock setup disables the dashboard setup and console entry points and saving to setup. It permits performance changes. Take over at console disarms output. Ordinary looks can remain. Verify the original console separately. A healthy local queue or a saved recovery marker does not establish physical output.

## Perform candidate · dinner, speeches and music

**Take Over** hands playback back to the desk in one action. It cancels pending permission checks and queued playback, disarms, and requests release of tracked White, flash and strobe effects on the original connection when possible. It does not issue a new blackout. A shutdown already requested can finish. Other looks and ordinary playbacks, including movement, may remain on stage. Check the desk and set the dinner or speech look yourself. Dispatched commands cannot be recalled.

**Listen Only** keeps the music analysis and a proposed return look on screen while the engine sends no playback. No applause, song change, deck switch, timer or late verification can return the app to live control. A read already in flight can finish. Freeze Input suspends frame updates. Hold Look keeps the composition. Stopping capture stops the input. The preview describes the app’s proposal and cannot see your manual desk edits. Use the desk for actual blackout during manual control.

**Resume Preview** is offline. If cleanup failed, first check and release effects on the original desk, then acknowledge recovery. Choose the next performance type and review the current look, phase, mutes, holds and blackout. The proposed look follows the music as it changes. Check the destination and show. Use **Verify Console** and then **ARM** only when ready for the current picture to go live. Restart always requires new authorization.

| Type | When to use it | Response |
|---|---|---|
| Classic | Existing shows | Original behavior and default for older setups |
| Band | Dinner band, vocalist or concert | Longer holds, gentler layered movement and dimmer effects, lift on confirmed peaks, no automatic hit or strobe |
| DJ | Dance floor | Rhythmic builds that keep part of the permitted movement and dimmer range for the drop |

Choose a type in the performance bar for the current run. To retain it, open Tools → Design, select the type, and Save to setup while disarmed. Update a named setup separately from Overview. Genre and direction are independent choices. DJ does not enable networking or override an effect exclusion. Band does not add a protected artist key to fixed recipes. Manual accents still use the generated playback controls. Keep an artist key under independent control at the desk when needed.

### Offline reproducibility

Run `npm test` and `npx vite build`. With E2E_CHROMIUM pointing to the local Chromium headless shell, run `node tests/e2e/handover.e2e.mjs`. It uses a fake console, muted fake audio and a 1024 × 700 viewport. It checks takeover during authorization, a late reply, White release, quiet playback, offline resume, failed release and recovery. No real console setup is required.

### Program a saved picture

1. Keep vocals lit independently from the desk. Use a fresh show import so effects devices can be identified. Audit group membership for shared fixtures, especially on older setups. An exclusion on one group cannot keep another group from controlling the same fixture.
2. In **Tools → Stage**, assign the artist key, audience and special effects roles. Map the groups you want to use, choose a picture and palette, then **Save to setup** while disarmed.
3. In **Setup → Build**, select **Build from the saved stage map**. Recipe layers are automatic. Read the included groups and warnings. This builds the first picture with eligible Hero and Support groups. Key, audience, effects, space and unplaced groups without a role stay out. Confirm wheel preset mappings and inspect colour assignments.
4. Use **Check Console** before sending. Resolve any conflicts. Protected builds use the generated script. Recheck the show and its playback before performing.
5. The map used for Build remains a copy. To update it, save the new design, choose **Use latest saved map** and repeat the checks and build. Band alone cannot exclude an artist key.

### After dinner

Use **Take Over** before speech. Speech and applause can register as music. Check the desk for any remaining looks. Use **Resume Preview** for an offline return, choose **Band** and Cinematic or **DJ** and Architectural, then check tempo and movement at the desk. Use **Tap Tempo** for a persistent half-time or double-time reading. **Use Auto Tempo** releases the override.

For a comparison, check **No automatic flash** and **No automatic strobe** in Tools and apply them. Check the automatic permissions in Effects. The strobe switch also applies to manual strobe starts. Manual Drop and All White require their own operator judgement.

The Commands panel is read-only. Run only one app profile against a console. Check the setup folder and app identity before starting a trial. The local verification harness uses a disposable profile and blocks hardware output.


## Offline practice and returning to the desk

**Try Band Example** opens a temporary Band example. Try Take Over, then Resume Preview and DJ. Exit example restores your saved setup. The example does not verify a console, send a look, or populate your operator timeline.

With a configured show, **Take Over** and emergency stop cancel queued starts and request a one-second release of all app playback, including steady layers. Shorter effect deadlines still apply. If the connection fails, allow for the separate 6.5 s desk expiry interval before release. Preview, the wrong pool or an unsafe programmer state can delay it. Check pending feedback and actual output at the original desk. Resolve any remaining playback before returning to Live. Resume Preview stays offline. **Preview blackout** cannot black out the desk in Listen Only. Audition leaves armed output running.

Name a fixture group and verify the actual patch. Rebuild older protected setups that use operator position or colour presets so their dependencies are recorded. Review their contents at the desk. A stored name cannot establish focus or colour. Missing ownership labels block a build before transport. Use separate sequences for persistent looks, hits and strobes.

If verification expires during a pause, inspect the desk and start Verify Console again. The authorization expires after nine seconds even if a buffered response arrives later.

## Calibrate a show

In **Rehearsal**, open **Tools → Calibrate**. Start with **Groove**. Choose a shape and preview tempo, then press **Play preview** or drag the time slider. Compare the saved and draft looks. The eight lights are illustrative. This page sends no test commands and cannot measure the rig.

- Use **Smaller / Bigger**, **Slower / Faster** and **Softer / Deeper** for movement size, movement speed and dimmer effect depth. Each adjustment teaches the three values shown for that reference. **Keep** accepts an estimate unchanged. The app only learns from those choices.
- Check **Subtle** and **Peak**. The app interpolates between the points you taught, starting at zero. An untrained peak keeps the usual maximum unless another point needs a higher speed. Taught values can stay flat or rise across the three references. **Forget** frees a point for estimation. **Undo** reverses draft edits.
- **Save calibration** stores the curve with the current setup and applies it in rehearsal. Close Tools to discard unsaved changes. To restore the original response, choose **Reset calibration** and save. Save the named setup again from Overview to update its file. Opening a different setup loads that setup’s calibration.
- Check again when a rig changes. Changing the ordered group names, fixture types, pan/tilt flags or recorded build show name makes the saved curve inactive. A matching name cannot detect every physical change. Calibrate after the first verified build if you want to keep the curve tied to its show name.

| Reference | Movement size | Movement speed | Dimmer depth |
| --- | ---: | ---: | ---: |
| Subtle | 40% | 0.5× | 40% |
| Groove | 60% | 1× | 60% |
| Peak | 100% | 2× | 100% |

These are inputs to the calibration curve. A circle at 1× takes two bars. Movement speed follows the music. The shared beat master, strobe timing, base light and breakdown are unchanged. The saved curve adjusts existing layered effects before performance trims, Band or DJ shaping, direction and night limits. Holds and mutes still apply. The reference preview excludes these later changes. Check the actual movement range and effect timing on the rig before relying on them.

## Automatic Rock selection

The Rock look needs both a Rock verdict and recent audio evidence of drums. The app checks for four short, decaying low or high frequency attacks spanning at least one second within 4.5 seconds. Evidence expires three seconds after the last qualifying attack. Rock as the first preferred genre starts on Corporate / Ambient. If drum evidence disappears, the automatic Rock look returns to Corporate / Ambient. A new Rock verdict with drums is required to return. Manual genre locks take priority. Hold Look and Freeze Input can retain the picture.

This percussion estimate can confuse other sharp sounds with drums or miss soft drums. DJ Link and tapping tempo alone cannot supply drum evidence. The score model and its labels are unchanged.

To try this without a saved rig, select **Try Band Example → Calibrate** from Overview. Use **Apply to example**. Exiting the Band example discards its changes.
