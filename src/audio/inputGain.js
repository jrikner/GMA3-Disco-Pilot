import {DANTE_INPUT} from './dante.js'

export const MIN_INPUT_GAIN=0.25
export const maxInputGain=id=>id===DANTE_INPUT ? 64 : 8
export const clampInputGain=(value,id)=>Number.isFinite(value)
  ? Math.min(maxInputGain(id),Math.max(MIN_INPUT_GAIN,value)) : 1

// Persist the manual setting and switch the effective gain in the same store
// write. A restart during Auto must never turn its last adjustment into Manual.
export function gainModePatch(state, enabled) {
  const autoInputGain = Boolean(enabled)
  if (state.audioDeviceId !== DANTE_INPUT) return {autoInputGain}
  const current = clampInputGain(state.inputGain, DANTE_INPUT)
  if (autoInputGain) return {
    autoInputGain, inputGain: Math.min(32, current),
    manualInputGain: state.autoInputGain ? state.manualInputGain ?? current : current,
  }
  return {autoInputGain, inputGain: state.autoInputGain
    ? clampInputGain(state.manualInputGain ?? current, DANTE_INPUT) : current}
}

// Mac audio input, too loud. The levels are after the gain, so scale from the measured peak: going back to the
// gain listening started with may keep clipping, since that one was never checked. Always at least 1 dB down.
export function loudGainTarget(peak,current) {
  return Math.max(MIN_INPUT_GAIN,Math.min(current*0.89,current*0.65/Math.max(peak,0.65)))
}

// Use unamplified network samples. Never chase pauses or the noise floor.
// Leave 6 dB for transients and limit upward steps to 6 dB per window.
export function danteGainTarget(levels,current) {
  current=Math.min(32,current)
  if(levels.length<20 || levels.some(l=>!l.interval || l.health && l.health!=='delivered'))return current
  const peak=Math.max(...levels.map(l=>l.peak))
  if(!Number.isFinite(peak))return current
  if(peak*current>0.95)return Math.max(MIN_INPUT_GAIN,0.65/peak)
  const active=levels.filter(l=>l.interval && l.rms>=0.0005 && l.peak>=0.0016)
  if(active.length<levels.length*0.6 || current>=32)return current
  const rms=Math.sqrt(active.reduce((sum,l)=>sum+l.rms*l.rms,0)/active.length)
  const target=Math.min(32,current*2,0.035/rms,0.5/peak)
  return target>current*1.1?target:current
}
