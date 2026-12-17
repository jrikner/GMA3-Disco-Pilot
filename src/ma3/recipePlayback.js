import { recipeLines, recipeProblem } from './recipePolicy.js'

// Compile once per setup. Live playback may select only cues the recipe
// compiler actually emitted, and adjust their sequence and speed masters.
export function recipePlayback(plan) {
  if (recipeProblem(plan)) return () => false
  const lines = recipeLines(plan.script)
  const masters = new Set(Object.values(plan.speedMasters).map(String))
  const effects = new Set([plan.sequences.hit, plan.sequences.strobe].filter(Boolean).map(String))
  return (command, action) => {
    if (typeof command !== 'string' || /[\r\n;]/.test(command)) return false
    // The optional on-desk layout receives display text only. Never pass
    // installation, editing or playback commands through the status path.
    if (action === 'layout' && command.startsWith("Plugin 'DiscoPilotDinner")) {
      return /^Plugin 'DiscoPilotDinner(?:[01]{4})?' "sync \w{1,40} [a-f0-9]{32} [1-9]\d* (?:\d{1,3}\.){3}\d{1,3} 9124 \d+\.[1-5]\.[^"|;\\\r\n]{0,24}(?:\|\d+\.[1-5]\.[^"|;\\\r\n]{0,24})*"$/.test(command)
    }
    if (action === 'layout') return /^Plugin DiscoPilot(?:Dinner)? "(?:f [\d.]+ 9124 |s )\d+\.\d+\.[^"|;\r\n]*(?:\|\d+\.\d+\.[^"|;\r\n]*)*"$/.test(command)
    const speed = command.match(/^Master 3\.([1-9]\d*) At BPM (\d+(?:\.\d+)?)$/)
    if (speed) return masters.has(speed[1]) && +speed[2] >= 1 && +speed[2] <= 225
    const target = command.match(/^(On|Off|Goto|FaderMaster|FaderTemp) Sequence ([1-9]\d*)(.*)$/)
    if (!target || !lines[target[2]]) return false
    const [, verb, sequence, args] = target
    if (verb === 'Off') return !args
    if (effects.has(sequence)) {
      const expected = sequence === String(plan.sequences.hit) ? 'on:hit' : 'on:strobe'
      return verb === 'On' && !args && action === expected
    }
    if (verb === 'On') return !args && sequence === String(plan.sequences.base)
    if (verb === 'Goto') {
      const cue = args.match(/^ Cue ([1-9]\d*)(?: Fade \d+(?:\.\d+)?)?$/)
      return Boolean(cue && lines[sequence][cue[1]]?.length)
    }
    const level = args.match(/^ At (\d+)(?: Fade \d+(?:\.\d+)?)?$/)
    return Boolean(level && +level[1] <= 100 && (verb === 'FaderTemp'
      ? sequence === String(plan.sequences.movement)
      : sequence === String(plan.sequences.movement) || sequence === String(plan.sequences.dimmer)))
  }
}
