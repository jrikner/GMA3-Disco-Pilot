// A rolling, local review buffer. Select individual fields so analyser samples
// and future packet payloads cannot accidentally end up in the export.
let frames = [], events = [], sequence = 0
function append(list, value) {
  list.push(value)
  if (list.length > 1200) list.shift()
}
export function recordFrame(frame, at = Date.now()) {
  if (at - frames.at(-1)?.at < 200) return
  const { bpm, energy, rms, source = "audio", beatInBar, isSilent } = frame
  append(frames, { at, bpm: source === "audio" && (isSilent || frame.tempoConfidence === 0) ? null : bpm, energy, rms, source, beatInBar, isSilent })
}
export function recordEvent(event, at = Date.now()) {
  if (event.type === 'buildProgress') return
  const { type, mode, action, command, genre, reason, section, variant, auto, bpm, on, target } = event
  append(events, { id: ++sequence, at, type, mode, action, command, genre, reason, section, variant, auto, bpm, on, target })
}
export const snapshot = () => ({ version: 1, frames: frames.slice(), events: events.slice() })
export function clearRecording() { frames = []; events = [] }
export function describe(e) {
  if (e.type === 'output') return ['Output', e.mode, e.reason].filter(Boolean).join(' · ')
  if (e.type === 'command') return [e.mode, e.action, e.command].filter(Boolean).join(' · ')
  if (e.type === 'drop') return (e.auto ? 'Automatic' : 'Manual') + ' drop · ' + e.bpm + ' BPM'
  return [e.type === 'sectionChanged' ? 'Section' : e.type, e.genre, e.variant != null && 'variant ' + e.variant, e.section, e.reason,
    typeof e.on === 'boolean' && (e.on ? 'on' : 'off'), e.target && '#' + e.target].filter(Boolean).join(' · ')
}
