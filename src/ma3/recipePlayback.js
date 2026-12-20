import { allowedLayoutCommand } from './layoutProtocol.js'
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
    if (action === 'layout') return allowedLayoutCommand(command)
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
