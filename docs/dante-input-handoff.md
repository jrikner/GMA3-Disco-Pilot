# Dante input, routing and monitoring

Engineering handoff from the TrigIT team, 17 December 2026. The measurements below came from their Yamaha session. They have not been independently repeated in Disco Pilot. See the [operator guide](operator-guide.md#dante-input-on-mac) for current controls.

## How to identify the feed

Treat the local analogue socket, mixer strip, Dante receiver (RX), Dante transmitter (TX) and physical output as independent patch points. When the operator wants to hear a particular output, start at that receiver and follow its current subscription upstream. Local inputs are available only through a published Dante send.

Jonathan confirmed that the QL1 used local analogue INPUT 16 on CH16, feeding Y004 Rio output 1 and local OMNI. The team read the following patch. These observations apply only to that session. Never use them as defaults.

| Point checked | Observed source or signal | Interpretation |
| --- | --- | --- |
| Y001 QL1 RX16 | Y002 Rio TX08, peak −92.7 dBFS | Near the noise floor. The strip number alone would have selected the wrong source. |
| Y001 QL1 TX16 | Thousands of valid 48 kHz, 24-bit packets containing digital zero | Transport worked. The team independently confirmed silence and released the temporary flow. |
| Y004-Yamaha-Rio-1608-D RX1 | Y001-Yamaha-QL1-0d4438 TX23, confirmed in the QL1 flow table | A brief muted check received 14,979 nonzero packets peaking near −55.8 dBFS. This was the feed to Rio OUT 1. It may be a mix. The evidence does not establish an isolated INPUT 16 feed or the OMNI patch. |

The team left existing routing intact. Jonathan reported hearing nothing even at a −6 dB setting while Mac output was unmuted. The cause remained open. Do not equate the setting with a measured rendered level.

## Checks for future work

- Show the selected network interface, source device, advertised label, numeric TX ID, sample rate, format and destination device/RX. Refresh receiver subscriptions on request. Match a source by interface, device and advertised channel label. Flag absent or ambiguous matches and never repatch hardware automatically.
- Display packet count and raw decoded peak in dBFS before gain. Distinguish missing packets, digital zero, very quiet samples and usable signal. A green activity indicator alone can mean noise.
- Preserve raw calibration and confidence thresholds. Keep analysis and timecode gain independent of listening volume. Test that noise-floor input cannot drive automatic beats when monitor gain changes.
- Show the actual playback device and meter the samples rendered after playback trim and limiting. Keep trim separate from an explicit, bounded monitor boost. A rendered signal alone cannot establish that the operator heard sound.
- Offer a time-limited muted check. Release only its own temporary flow on completion, cancellation or error. Confirm cleanup and unchanged receiver subscriptions.

## References supplied by TrigIT

The [Yamaha QL reference manual](https://data.yamaha.com/files/download/other_assets/5/392925/ql5_en_rm_a0.pdf) was cited at pages 14 and 47. The experimental GPL sources under `/Users/JonathanRikner/Documents/ChatGPT/TrigIt/build/dev-dashboard/Sources/` are for design reference only. The relevant files are `TrigITApp/Dante{Browser,Receivers,Subscription,Input,Monitor,RoutePicker}.swift` and `TrigITProtocols/Dante.swift`.
