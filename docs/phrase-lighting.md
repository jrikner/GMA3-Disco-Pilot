# DJ phrase lighting

Choose **DJ** on playback, start listening, open **DJ Link**, choose the deck network and start **Track Data**. Use **Automatic** or pair the audible player. **Follow phrases** is the default in DJ mode. **Warnings only** leaves the track display up and lets audio shape the lighting. Classic and Band keep their existing behaviour. Changing the network resets the selection.

## Musical decisions

The app reads the current absolute beat from the player. A build leading directly into a chorus is a candidate for advance preparation. The countdown uses the actual grid spacing and playback pitch. A late start picks up at the current stage without replaying missed steps.

| Beats remaining | Playback label | What changes |
| --- | --- | --- |
| 32–17 | Prepare | Introduce the song accent and a restrained build |
| 16–9 | Lift | Increase movement size and chase depth |
| 8–5 | Tighten | Increase rhythmic density and select a tight beam where built |
| 4–2 | Pull back | Reduce effect levels ahead of the transition |
| 1 | Hold back | Park unlocked movement, dimmer effect and beam. Keep the base on |
| Chorus | Chorus | Return to the recognisable chorus picture. Audio confirmation is required for an automatic peak in phrase mode |

Operator locks, chosen direction, phase limits, effect mutes, calibration and output verification still apply. The countdown never triggers blackout, flash or strobe. The Automatic drops switch also disables countdown preparation. Manual Drop remains available through its normal controls.

An intro, break or outro parks movement and the dimmer chase. The verse uses a restrained groove. The bridge reduces depth. For a one-beat dimmer phaser at 120 BPM the suggested groove speed is one cycle in four beats, tightening to two beats in a chorus. Effects with different measures have different cycle lengths. The speed master tracks tempo without guaranteeing phase lock to the downbeat.

Only the selected, fresh, playing deck contributes phrase data. Pausing, reverse, loops, stale status and seeks suspend the predictions. A missing grid or deck leaves the normal audio path in charge. A title and grid without phrases can still recall an approved look while audio drives the sections.

## Remember a look

During playback, open **DJ Link** and click **Remember Look** on the active track. This records the chosen colour, movement form, dimmer pattern and MAtricks variant. On the next play the saved choices take priority over the suggested family. The current phase, trims, calibration, locks and direction still shape the result. **Next Look** tries a different choice for this play. **Update Look** approves the change. **Forget Look** removes it.

The last 200 approved looks are stored in the local app profile. Matching uses a fingerprint of the title, artist and entire beat grid together with the setup name, rig, position mapping and colour preferences. A new edit, reanalysis or renamed setup can require saving again. The library stores no titles, audio, deck addresses, absolute positions, output commands or permission to flash. A title and grid are needed to enable saving. The temporary example does not save looks.

## Wada song colours

In **Colours → Song colours**, select **Wada**. Standard remains the default. The collection follows the numbering and swatch order of [Sanzo Wada’s A Dictionary of Color Combinations](https://en.seigensha.com/books/978-4-86152-247-5/). Four-colour plates read top, left, right, bottom. The [Elwyn catalogue](https://colors.elwyn.co/) supplies the digital RGB references. The 120 pairs, 120 trios and 108 quartets are bundled for offline use.

- **Automatic** prepares three combinations for each genre. The app scores hues and saturation against genre targets, favours preferred colours and excludes combinations containing avoided hues. DJ phrases use the first look as a foundation and pick one of the two accents consistently for a song. Other modes choose a look when the song changes.
- Select a genre to search by number, hue or hex. **Use Wada 002** pins dark blue and yellow orange to that genre. **Apply to all genres** carries the combination through the show. Pinned looks vary the leading colour or grouping. **Reset** returns that genre to automatic. A newly excluded pin falls back to automatic. An active stage program takes precedence.
- **Build and verify** the show before arming output. Wada reuses 24 genre colour cues. Each group can display one colour at a time. Fewer groups than swatches can show only part of a combination. RGB mixes scale the brightest channel to full. Preset mode approximates each swatch using available named presets, so several colours can resolve to the same preset. Check the actual fixtures during rehearsal.
- On playback, open **Show controls → Wada palette** and select a prepared swatch strip to switch immediately. **Done** closes the panel and keeps the choice. **Follow song** releases it. The selection respects colour locks and clears when playback stops. To add a different combination, return to Colours and rebuild.

## Standard palette references

These example foundations and accents apply to standard DJ phrase lighting. Colour preferences and the built presets affect the final result.

| Genre | Example foundation and accent | Recurring movement and rhythm |
| --- | --- | --- |
| EDM | Violet to magenta and cyan | Circle and chase |
| Techno | Deep blue to blue and cyan | Tilt nod and chase |
| Rock | Deep blue to blue and amber | Swing and pulse |
| Pop | Violet to magenta and cyan | Sway and pulse |
| Eighties | Violet to purple, magenta and orange | Upright figure eight and pulse |
| Latin | Amber to sunset tones | Swing and chase |
| Hip-hop | Amber to gold and purple | Tilt nod and pulse |
| Corporate | Neutral to warm | Slow drift and breathing where available |

[Mark LaPierre on musical cueing](https://www.mlp-lighting.com/programming/lighting-music-basics-4-the-cueing/) and [Brad Schiller on busking](https://www.lightingandsoundamerica.com/reprint/Busking.pdf) inform the recurring chorus and contrasting bridge. The phrase layer leaves absolute positions under the existing show plan. A position number gives no reliable indication of stage focus. Review each group's presets, fixture order, movement envelope and actual colours in rehearsal. The implementation uses only built MAtricks variants.
