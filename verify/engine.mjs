// Sampled check of the engine invariants: tempo commands are never closer than 500 ms and never go out while the
// input is silent; a tempo that only wobbles is sent at most once per 5 s (issue 89); the section is always exactly
// one of verse, build, drop, breakdown (or none before any music); silent for longer than QUIET_TO_BREAKDOWN_MS,
// the section is breakdown and no movement cue and no strobe go out until sound returns (the owner's rule, issue 101).
// The first wording, "at most once per bar", was wrong: a jump of 8 BPM or more is a new track and goes out at
// once, and a section that changes an effect's rate changes the speed master's value without the tempo changing.
//   node verify/engine.mjs
import assert from 'node:assert/strict'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'
import { QUIET_TO_BREAKDOWN_MS } from '../src/audio/sectionDetector.js'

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
  const engine = createLightingEngine({ send: (command, action) => sent.push({ command, action, t: now, bpm: engineRef?.getState().bpm }), now: () => now, setTimer: () => null, clearTimer: () => {} })
  engineRef = engine
  engine.configure({ plan, fallbackGenre: 'edm' })
  engine.start()
  sent.length = 0
  const sections = new Set()
  const quiet = [] // problems with the quiet rule
  let silentSince = null
  // 3 minutes of frames at 10 per second at a steady level: tempo wobbles, jumps now and then, flips octave; stretches of silence.
  let bpm = 90 + r() * 60
  for (let i = 0; i < 1800; i++) {
    now = i * 100
    if (r() < 0.01) bpm = 70 + r() * 100
    const silent = (i % 600) > 540
    const frame = silent
      ? { isSilent: true, bpm: 0, rms: 0 }
      : { isSilent: false, bpm: bpm * (r() < 0.05 ? 2 : 1) + (r() - 0.5) * 3, tempoConfidence: 0.5, rms: 0.2, lowBandEnergy: 1, midBandEnergy: 0.2, isOnset: i % 5 === 0, onsetStrength: 0.5, spectralFlux: 0.5 }
    engine.onFrame(frame)
    if (silent) silentSince ??= now; else silentSince = null
    const st = engine.getState()
    sections.add(st.section ?? null)
    if (silentSince != null) sent.filter((s) => s.t === now && /BPM/.test(s.command)).forEach((s) => assert.fail(`tempo sent while silent at ${now} ms: ${s.command}`))
    if (silentSince != null && now - silentSince > QUIET_TO_BREAKDOWN_MS) {
      if (st.section !== 'breakdown') quiet.push(`section ${st.section} after ${now - silentSince} ms of silence`)
      if (st.active.movement || st.active.strobe) quiet.push(`movement or strobe on after ${now - silentSince} ms of silence`)
      sent.filter((s) => s.t === now && (s.action?.startsWith('movement:') || s.action === 'on:strobe')).forEach((s) => quiet.push(`${s.command} at ${now} ms, silent`))
    }
  }
  const tempos = sent.filter((s) => /^Master 3\.1 At BPM/.test(s.command))
  check(`seed ${seed}: the section is always one of the four`, () => {
    for (const s of sections) assert.ok(s === null || SECTIONS.includes(s), `section ${s}`)
  })
  check(`seed ${seed}: silent past QUIET_TO_BREAKDOWN_MS is breakdown, no movement, no strobe`, () => {
    assert.deepEqual(quiet.slice(0, 3), [])
  })
  check(`seed ${seed}: beat tempo commands are at least 500 ms apart`, () => {
    for (let k = 1; k < tempos.length; k++) {
      const gap = tempos[k].t - tempos[k - 1].t
      assert.ok(gap >= 500, `${tempos[k - 1].command} at ${tempos[k - 1].t} ms, then ${tempos[k].command} ${gap} ms later`)
    }
  })
}

// A tempo that only wobbles (no jump, no octave flip, no silence): at most one send per 5 s after the first.
for (let seed = 1; seed <= 10; seed++) {
  const r = rng(seed)
  let now = 0
  const sent = []
  const engine = createLightingEngine({ send: (command) => sent.push({ command, t: now }), now: () => now, setTimer: () => null, clearTimer: () => {} })
  engine.configure({ plan, fallbackGenre: 'edm' })
  engine.start()
  sent.length = 0
  const base = 100 + r() * 40
  for (let i = 0; i < 1200; i++) {
    now = i * 100
    engine.onFrame({ isSilent: false, bpm: base + (r() - 0.5) * 3, tempoConfidence: 0.5, rms: 0.2, lowBandEnergy: 1, midBandEnergy: 0.2, isOnset: i % 5 === 0, onsetStrength: 0.5, spectralFlux: 0.5 })
  }
  const tempos = sent.filter((x) => /^Master 3\.1 At BPM/.test(x.command))
  check(`wobble ${seed}: a wobbling tempo is sent at most once per 5 s`, () => {
    // the first seconds hold the start-up sends (first tempo, the section settling); after that only the hold applies
    const later = tempos.filter((x) => x.t >= 10000)
    for (let k = 1; k < later.length; k++) {
      const gap = later[k].t - later[k - 1].t
      assert.ok(gap >= 5000, `${later[k - 1].command} at ${later[k - 1].t} ms, then ${later[k].command} ${gap} ms later`)
    }
  })
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exitCode = failures ? 1 : 0
