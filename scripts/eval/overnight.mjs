/**
 * Ten paired offline comparisons with identical frames and fresh engines.
 * Supply two concert rehearsals (at least 12 and 10 minutes), one DJ mix
 * (at least 26 minutes) and two clips each of speech and crowd applause.
 * node scripts/eval/overnight.mjs band A.wav band B.wav dj C.mp3 speech D.wav speech E.wav applause F.caf applause G.caf
 * Streams local files through ffmpeg, keeping neither raw audio nor filenames.
 * Writes aggregate measurements to release/music/analysis.json. Virtual time,
 * no Web Audio, genre model, console, actual fixtures or physical output.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { startOfflineBPMDetector, feedBPMDetector, stopBPMDetector } from '../../src/audio/bpmDetector.js'
import { createLightingEngine } from '../../src/engine/lightingEngine.js'
import { directions } from '../../src/engine/direction.js'
import { speedTrace } from './overnight-speed.mjs'
import { buildShowPlan } from '../../src/ma3/showPlan.js'

const rate = 44100
const block = 128
const plan = buildShowPlan({
  fixtureGroups: [
    { maGroupName: '1', attributes: { rgb: true, pt: true } },
    { maGroupName: '2', attributes: { rgb: true } },
  ],
  show: { looks: 'layers', library: 'full' },
})
const flags = { noFlash: true, noStrobe: true }
const effects = [plan.sequences.hit, plan.sequences.strobe]
assert(effects.every(Number.isFinite))
const selected = ['Cinematic', 'Architectural'].map(name => directions.find(d => d.name === name))
const round = value => Math.round(value * 100) / 100

function rehearsal(type, direction, fallbackGenre, listening, trackSpeed) {
  const speed = trackSpeed && !listening ? speedTrace(plan.speedMasters) : null
  const timers = new Map()
  let now = 0, seed = 123, started = false, tail = false
  const movementBySecond = []
  const report = {
    type, direction: direction.name, listening, commands: 0, audioCommands: 0,
    tailCommands: 0, sections: [], automaticDrops: 0, effectStarts: 0,
    maxMovement: 0, maxDimmer: 0, movementChanges: 0, movements: [], colours: [],
  }
  const engine = createLightingEngine({
    now: () => now,
    random: () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 2 ** 32,
    setTimer(fn, delay) { timers.set(fn, now + delay); return fn },
    clearTimer(fn) { timers.delete(fn) },
    send(command, action) {
      if (!tail) speed?.command(round(now / 1000), command, action)
      report.commands++
      if (started && !tail) report.audioCommands++
      if (tail) report.tailCommands++
      if (/^FaderTemp Sequence 904 /.test(command)) report.movementChanges++
      if (action === 'on:hit' || action === 'on:strobe' ||
          effects.some(n => command === 'On Sequence ' + n)) report.effectStarts++
    },
    onEvent(event) {
      if (event.type === 'sectionChanged') report.sections.push([round(now / 1000), event.section])
      if (event.type === 'drop' && event.auto) report.automaticDrops++
    },
  })
  engine.configure({ plan, fallbackGenre })
  engine.setPerformance({ type, direction, ...flags })
  engine.setListening(listening)
  engine.start()
  const initial = engine.getState()
  assert.equal(initial.genre, fallbackGenre)
  assert.equal(initial.performance.type, type)
  assert.equal(initial.performance.direction.name, direction.name)
  assert(initial.performance.noFlash && initial.performance.noStrobe)
  speed?.frame(0, {}, initial)
  started = true
  return {
    feed(t, frame, inTail) {
      tail = inTail
      while (timers.size) {
        const [fn, when] = [...timers].sort((a,b) => a[1] - b[1])[0]
        if (when > t) break
        timers.delete(fn)
        now = when
        fn()
      }
      now = t
      engine.onFrame(frame)
      const state = engine.getState()
      assert(!state.active.hit && !state.active.strobe && !state.white, 'unexpected logical effect')
      if (!tail) speed?.frame(round(now / 1000), frame, state)
      const layers = state.layers
      if (tail || !layers) return
      const second = Math.floor(t / 1000)
      movementBySecond[second] = Math.max(movementBySecond[second] ?? 0, layers.movement?.size ?? 0)
      report.maxMovement = Math.max(report.maxMovement, layers.movement?.size ?? 0)
      report.maxDimmer = Math.max(report.maxDimmer, layers.dimmer?.intensity ?? 0)
      const movement = layers.movement?.form
      if (movement && !report.movements.includes(movement)) report.movements.push(movement)
      if (layers.colour && !report.colours.includes(layers.colour)) report.colours.push(layers.colour)
    },
    finish() {
      const state = engine.getState()
      report.finalSection = state.section
      report.finalMovement = state.layers?.movement?.size ?? 0
      report.finalDimmer = state.layers?.dimmer?.intensity ?? 0
      engine.stop()
      assert.equal(report.effectStarts, 0)
      if (listening) assert.equal(report.commands, 0)
      assert.equal(state.section, 'breakdown')
      assert.equal(report.finalMovement, 0)
      report.finalEffect = state.layers?.dimmer?.effect ?? null
      // EDM keeps the deliberate slow breathe on a breakdown.
      assert(report.finalDimmer === 0 || (report.finalDimmer <= 40 && report.finalEffect === 'breathe'))
      if (!listening) report.movementBySecond = movementBySecond
      if (speed) report.speed = speed.finish()
      return report
    },
  }
}

async function* decode(file, from, until) {
  // Trim after resampling to keep adjacent passages aligned to a 128-sample hop.
  const trim = 'aresample=' + rate + ',atrim=start_sample=' + from * rate +
    (until == null ? '' : ':end_sample=' + until * rate)
  assert(statSync(file).isFile())
  const child = spawn('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe',
    '-i', resolve(file), '-vn', '-af', trim, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'],
    { stdio: ['ignore', 'pipe', 'ignore'] })
  const status = once(child, 'close')
  try {
    let rest = Buffer.alloc(0)
    for await (const chunk of child.stdout) {
      const bytes = rest.length ? Buffer.concat([rest, chunk]) : chunk
      const end = bytes.length - bytes.length % (block * 4)
      if (end) yield bytes.subarray(0, end)
      rest = bytes.subarray(end)
    }
    const [exit] = await status
    assert.equal(exit, 0, 'local audio decode failed')
  } finally {
    if (child.exitCode == null) child.kill()
  }
}

async function analyze(kind, file, from, until) {
  const fallbackGenre = kind === 'band' ? 'pop' : 'edm'
  const music = kind === 'band' || kind === 'dj'
  const runs = [false, true].flatMap(listening => selected.map((direction, i) =>
    rehearsal(music ? kind : ['band','dj'][i], direction, fallbackGenre, listening, kind === 'dj')))
  let samples = 0, frames = 0, audibleFrames = 0, silenceAt = null, tail = false
  const bpm = [], digest = createHash('sha256')
  startOfflineBPMDetector(rate, frame => {
    if (!tail) {
      frames++
      if (frame.rms > 0) audibleFrames++
      if (frame.isSilent) silenceAt ??= round(samples / rate)
      if (frame.rms > 0 && !frame.isSilent && frame.bpm > 0) bpm.push(frame.bpm)
    }
    for (const run of runs) run.feed(1000 * samples / rate, frame, tail)
  })
  const feed = input => {
    for (let i = 0; i + block <= input.length; i += block) {
      samples += block
      feedBPMDetector(input.subarray(i, i + block))
    }
  }
  try {
    if (file) {
      for await (const bytes of decode(file, from, until)) {
        digest.update(bytes)
        feed(new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4))
      }
      assert(audibleFrames > 0, 'no sound detected')
    } else {
      feed(new Float32Array(rate * 24))
      assert.equal(audibleFrames, 0)
      assert(silenceAt > 0 && silenceAt < 4)
    }
    const seconds = round(samples / rate)
    assert(frames > 0)
    if (until != null) assert.equal(samples, (until - from) * rate)
    if (music) assert(seconds > 60)
    tail = true
    feed(new Float32Array(rate * 24))
    bpm.sort((a,b) => a - b)
    const results = runs.map(run => run.finish())
    if (kind === 'silence') {
      assert(results.every(r => !r.automaticDrops && !r.maxMovement && !r.tailCommands))
    }
    if (music) {
      assert.deepEqual(results[0].sections, results[1].sections)
      for (const r of results.filter(r => !r.listening)) {
        const direction = selected.find(d => d.name === r.direction)
        assert(r.audioCommands > 0 && r.maxMovement <= direction.level)
        // The first pop verse and its breakdown are both static by design.
        // Preserve these ties instead of counting a motion preset as movement.
        if (r.maxMovement === 0) {
          assert.equal(fallbackGenre, 'pop')
          assert(r.sections.every(([, section]) => ['verse','breakdown'].includes(section)))
          assert.deepEqual(r.movements, [])
        } else {
          assert.deepEqual(r.movements, [direction.movement])
        }
        assert.deepEqual(r.colours, [direction.colour])
      }
    }
    return { kind, from, seconds, frames, audibleFrames, silenceAt, medianDetectedBpm: round(bpm[bpm.length >> 1] ?? 0),
      pcmSha256: file ? digest.digest('hex') : null, fallbackGenre, results }
  } finally {
    stopBPMDetector()
  }
}

const args = process.argv.slice(2)
const sources = { band: [], dj: [], speech: [], applause: [] }
for (let i = 0; i < args.length; i += 2) {
  const [kind, path] = args.slice(i, i + 2)
  assert(Object.hasOwn(sources, kind) && path, 'Supply kind and local file pairs')
  sources[kind].push(path)
}
assert.deepEqual(Object.values(sources).map(group => group.length), [2,1,2,2])
// Boundaries near detected breakdowns in the original full-track pass.
// These are continuous coverage windows, not human-annotated song boundaries.
const passages = [
  ['band', 0, [0, 288, 672]],
  ['band', 1, [0, 352, 544]],
  ['dj', 0, [0, 512, 992, 1472]],
  ['speech', 0, [0]], ['speech', 1, [0]],
  ['applause', 0, [0]], ['applause', 1, [0]],
  ['silence', 0, [0]],
]
const sourceFiles = [
  'scripts/eval/overnight.mjs', 'scripts/eval/overnight-speed.mjs', 'package-lock.json',
  'src/audio/bpmDetector.js', 'src/audio/sectionDetector.js', 'src/audio/tempoAnalysis.js',
  'src/audio/tempoTracker.js', 'src/audio/barTracker.js', 'src/utils/appAssetUrl.js',
  'src/engine/lightingEngine.js', 'src/engine/direction.js', 'src/engine/performance.js',
  'src/engine/looks.js', 'src/engine/restraint.js', 'src/engine/composition.js',
  'src/engine/night.js', 'src/engine/songChange.js', 'src/ma3/showPlan.js',
  'src/ma3/colourPlan.js', 'src/ma3/commands.js', 'src/ma3/clobber.js',
  'src/profiles/genreProfiles.js', 'src/profiles/paletteAdapter.js',
]
const hashes = () => Object.fromEntries(sourceFiles.map(path => [path,
  createHash('sha256').update(readFileSync(path)).digest('hex')]))
const sourceHashes = hashes()
const records = []
mkdirSync('release/music', { recursive: true })
for (const [kind, index, starts] of passages) {
  for (const [i, from] of starts.entries()) {
    const record = await analyze(kind, sources[kind]?.[index], from, starts[i + 1])
    record.source = index + 1
    record.round = kind === 'band' || kind === 'dj' ? records.length + 1 : null
    records.push(record)
    console.log(record.round ?? 'control', kind, from, record.seconds, 'seconds,', record.frames, 'frames, median detected BPM', record.medianDetectedBpm)
  }
}
assert.deepEqual(hashes(), sourceHashes, 'Source changed during analysis. Rerun after edits.')
assert.equal(new Set(records.filter(r => r.round).map(r => r.pcmSha256)).size, 10)
writeFileSync('release/music/analysis.next.json', JSON.stringify({
  complete: true, completedAt: new Date().toISOString(), node: process.version, sourceHashes, flags, sampleRate: rate, silenceTailSeconds: 24, records,
}, null, 2) + '\n')
renameSync('release/music/analysis.next.json', 'release/music/analysis.json')
