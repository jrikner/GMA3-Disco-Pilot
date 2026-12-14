export const phases = ['Doors','Warm-up','Main act','Peak','Closing','Walkout']
const levels = [30,55,85,100,65,35]
export function normalizeNight(input) {
  return Object.freeze(phases.map((name,i) => {
    const source = input?.[i]
    const bound = value => Number.isFinite(value) ? Math.min(100,Math.max(0,Math.round(value))) : levels[i]
    return Object.freeze({name,level:bound(source?.level),density:bound(source?.density),
      effects:typeof source?.effects === 'boolean' ? source.effects : i === 3})
  }))
}

export function phraseEvidence(frame) {
  if (frame?.isSilent || !(frame?.downbeatConfidence > 0.6) || !frame.barInPhrase) return null
  const {8:eight,16:sixteen,32:thirtyTwo} = frame.barInPhrase
  if (![eight,sixteen,thirtyTwo].every((v,i) => Number.isInteger(v) && v >= 1 && v <= 8 * 2**i)) return null
  return {4:(eight-1)%4+1,8:eight,16:sixteen,32:thirtyTwo}
}
