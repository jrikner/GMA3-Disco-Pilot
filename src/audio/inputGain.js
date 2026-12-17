import {DANTE_INPUT} from './dante.js'

export const MIN_INPUT_GAIN=0.25
export const maxInputGain=id=>id===DANTE_INPUT ? 64 : 8
export const clampInputGain=(value,id)=>Number.isFinite(value)
  ? Math.min(maxInputGain(id),Math.max(MIN_INPUT_GAIN,value)) : 1

// Use unamplified network samples. Never chase pauses or the noise floor.
// Leave 6 dB for transients and limit upward steps to 6 dB per window.
export function danteGainTarget(levels,current) {
  if(levels.length<20)return current
  const peak=Math.max(...levels.map(l=>l.peak))
  if(!Number.isFinite(peak))return current
  if(peak*current>0.95)return Math.max(MIN_INPUT_GAIN,0.65/peak)
  const active=levels.filter(l=>l.interval && l.rms>=0.0005 && l.peak>=0.0016)
  if(active.length<levels.length*0.6 || current>=32)return current
  const rms=Math.sqrt(active.reduce((sum,l)=>sum+l.rms*l.rms,0)/active.length)
  const target=Math.min(32,current*2,0.035/rms,0.5/peak)
  return target>current*1.1?target:current
}
