// Sampled check of the engine invariants in the brief: tempo commands at most once per bar and never while the input
// is silent; the section is always exactly one of verse, build, drop, breakdown (or none before any music).
//   node verify/engine.mjs
import assert from 'node:assert/strict'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'

const SECTIONS = ['verse', 'build', 'drop', 'breakdown']
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const plan = buildShowPlan({ fixtureGroups: [{ maGroupName: 'Pars', attributes: { rgb: true, dim: true } }] })
let failures = 0
const check = (name, fn) => { try { fn(); console.log(`pass  ${name}`) } catch (e) { failures++; console.log(`FAIL  ${name}. ${e.message.split('\n')[0]}`) } }

for (let seed = 1; seed <= 20; seed++) {
  const r = rng(seed)
  let now = 0
  const sent = []
  let engineRef = null
  const engine = createLightingEngine({ send: (command) => sent.push({ command, t: now, bpm: engineRef?.getState().bpm }), now: () => now, setTimer: () => null, clearTimer: () => {} })
  engineRef = engine
  engine.configure({ plan, fallbackGenre: 'edm' })
  engine.start()
  sent.length = 0
  const sections = new Set()
  let silentSince = null
  // 3 minutes of frames at 10 per second at a steady level: tempo wobbles, jumps now and then, flips octave; stretches of silence.
  let bpm = 90 + r() * 60
  for (let i = 0; i < 1800; i++) {
    now = i * 100
    if (r() < 0.01) bpm = 70 + r() * 100
    const silent = (i % 600) > 540
    const frame = silent
      ? { isSilent: true, bpm: 0, rms: 0 }
      : { isSilent: false, bpm: bpm * (r() < 0.05 ? 2 : 1) + (r() - 0.5) * 3, tempoConfidence: 0.5, rms: 0.2, low: 0.2, isOnset: i % 5 === 0, onsetStrength: 0.5, spectralFlux: 0.5 }
    engine.onFrame(frame)
    if (silent) silentSince ??= now; else silentSince = null
    const st = engine.getState()
    sections.add(st.section ?? null)
    if (silentSince != null) sent.filter((s) => s.t === now && /BPM/.test(s.command)).forEach((s) => assert.fail(`tempo sent while silent at ${now} ms: ${s.command}`))
  }
  const tempos = sent.filter((s) => /^Master 3\.1 At BPM/.test(s.command))
  check(`seed ${seed}: the section is always one of the four`, () => {
    for (const s of sections) assert.ok(s === null || SECTIONS.includes(s), `section ${s}`)
  })
  check(`seed ${seed}: beat tempo sent at most once per bar`, () => {
    for (let k = 1; k < tempos.length; k++) {
      const gap = tempos[k].t - tempos[k - 1].t
      const bar = 4 * 60000 / tempos[k - 1].bpm
      assert.ok(gap >= bar, `${tempos[k - 1].command} at ${tempos[k - 1].t} ms, then ${tempos[k].command} ${gap} ms later (a bar is ${Math.round(bar)} ms)`)
    }
  })
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exitCode = failures ? 1 : 0
