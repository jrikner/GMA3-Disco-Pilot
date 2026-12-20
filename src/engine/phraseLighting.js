import { cleanLook } from '../djlink/trackMemory.js'

// Existing recipe names only. Palette changes reuse the built colour mappings.
// Each pair is a foundation and its recurring chorus accent.
const families = {
  edm:       ['uv', 'magenta-cyan', 'circle', 'chase'],
  techno:    ['deep-blue', 'cold-split', 'nod', 'chase'],
  rock:      ['deep-blue', 'blue-amber', 'swing', 'pulse'],
  pop:       ['uv', 'magenta-cyan', 'sway', 'pulse'],
  eighties:  ['uv', 'synthwave', 'figure8-up', 'pulse'],
  latin:     ['amber', 'sunset', 'swing', 'chase'],
  hiphop:    ['amber', 'gold-purple', 'nod', 'pulse'],
  corporate: ['corporate-1', 'corporate-3', 'drift', 'breathe'],
}

const alternatives = {
  edm: ['deep-blue','blue-white-centre','figure8-up','pulse'],
  techno: ['uv','neon-grid','cross','pulse'],
  rock: ['amber','warm-split','nod','pulse'],
  pop: ['amber','sunset','swing','pulse'],
  eighties: ['deep-blue','neon-grid','sway','chase'],
  latin: ['amber','fiesta','sway','pulse'],
  hiphop: ['uv','red-purple','drift','pulse'],
}

// Only audio can confirm a drop. The countdown shapes the build.
function phraseStep(kind, remaining) {
  if (kind === 'intro' || kind === 'outro' || kind === 'down') {
    return { section:'breakdown', name:kind === 'down' ? 'Break' : kind === 'intro' ? 'Intro' : 'Outro' }
  }
  if (kind === 'bridge') return {section:'verse', name:'Bridge', depth:0.45}
  if (kind === 'verse') return {section:'verse', name:'Verse', depth:0.7}
  if (kind === 'chorus') return {section:'verse', name:'Chorus', accent:true, depth:1}
  if (kind !== 'up') return null
  if (!Number.isInteger(remaining) || remaining < 1 || remaining > 32) {
    return {section:'verse', name:'Rise', depth:0.9}
  }
  if (remaining === 1) return {section:'build', name:'Hold back', progress:0, park:true}
  if (remaining <= 4) return {section:'build', name:'Pull back', progress:0.5, depth:0.42}
  if (remaining <= 8) return {section:'build', name:'Tighten', progress:1, depth:1}
  if (remaining <= 16) return {section:'build', name:'Lift', progress:0.65, depth:1}
  return {section:'build', name:'Prepare', progress:0.25, depth:0.85}
}

export function phraseProgram(input, state, plan) {
  if (!input || state.performance.type !== 'dj' || state.manualBpm || state.frozen || state.hold ||
      state.white || state.blackout || state.listening || !plan) return null
  const step = input.kind === 'audio' && input.song ? { name:'Audio sections', audio:true }
    : phraseStep(input.kind, state.dropDetection ? input.remaining : null)
  if (!step) return null
  const genre = state.genre
  const index = parseInt(input.song,36) || 0
  const [base, accent, motion, chase] = (index % 2 && alternatives[genre]) || families[genre] || families.corporate
  const alternate = state.alternateFor === input.load
  const built = Object.keys(plan.matricks || {})
  const look = alternate ? null : cleanLook(input.look)
  const saved = look && (!look.movement || built.includes(look.variant)) &&
    (!look.dimmer || built.includes(look.dimmerVariant ?? look.variant)) ? look : null
  const variants = ['spread','wings2','reverse'].filter(id => built.includes(id))
  const preferred = alternate || (step.audio && !saved) ? state.matricks
    : saved?.variant || (variants.length ? variants[index % variants.length] : null)
  const variant = built.includes(preferred) ? preferred : state.matricks
  const lift = step.accent || step.section === 'build'
  const colour = lift ? accent : base
  const wada = plan.wada && genre + '-' + (lift ? 2 + index % 2 : 1)
  const signature = saved || (alternate ? state.identity : null)
  return { ...step, load:input.load, song:input.song, recalled:Boolean(saved), variant,
    ...(saved?.dimmerVariant ? {dimmerVariant:saved.dimmerVariant} : {}),
    colour:wada ? (plan.wada[signature?.colour] ? signature.colour : wada)
      : input.customColours ? genre + '-1' : signature?.colour ?? colour,
    movement:saved ? saved.movement : signature?.movement ?? motion, dimmer:saved ? saved.dimmer : signature?.dimmer ?? chase }
}

// Shape musical choices before calibration, phase limits, direction and locks.
// Base light and absolute position always stay under the existing show plan.
export function phraseLayers(layers, program, section, plan) {
  if (!program || (program.audio && !program.recalled)) return
  layers.colour = program.colour
  if (program.recalled && program.movement===null) layers.movement=null
  if (program.recalled && program.dimmer===null) layers.dimmer=null
  if (section === 'breakdown') {
    if (!program.audio) layers.dimmer = null
    return
  }
  if (layers.movement) layers.movement.form = program.movement
  if (layers.dimmer) layers.dimmer.effect = program.dimmer
  if (section === 'drop' || program.audio) return
  const fast = program.accent || program.progress === 1
  if (program.park) {
    layers.movement = null
    layers.dimmer = null
    layers.beam = null
    return
  }
  if (layers.movement) {
    layers.movement.size = Math.round(layers.movement.size * program.depth)
    layers.movement.rate = Math.min(layers.movement.rate, fast ? 1 : 0.5)
  }
  if (layers.dimmer) {
    layers.dimmer.intensity = Math.round(layers.dimmer.intensity * program.depth)
    layers.dimmer.rate = Math.min(layers.dimmer.rate, fast ? 0.5 : 0.25)
  }
  if (program.section === 'build') {
    layers.beam = fast && plan.beams?.includes('tight') ? 'tight' : null
  }
}
