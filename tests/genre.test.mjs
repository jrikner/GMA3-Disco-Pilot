/**
 * Genre path: the Discogs label table, the detector's recovery and timing,
 * and how tempo may (and may not) change a model verdict.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { APP_GENRES, DISCOGS_GENRE_TABLE, mapDiscogsLabelToGenre } from '../src/audio/genreTaxonomy.js'

test('every one of the 519 model labels maps to exactly one app genre', () => {
  assert.deepEqual(Object.keys(DISCOGS_GENRE_TABLE).sort(), [...APP_GENRES].sort())
  const labels = Object.values(DISCOGS_GENRE_TABLE).flat()
  assert.equal(labels.length, 519)
  assert.equal(new Set(labels).size, 519, 'no label listed twice')
  for (const label of labels) assert.ok(APP_GENRES.includes(mapDiscogsLabelToGenre(label)), label)
  // With the model files installed, the table covers the model's own label list exactly.
  const dir = process.env.DP_MODELS_DIR || new URL('../public/models', import.meta.url).pathname
  const file = `${dir}/discogs_519labels.txt`
  if (fs.existsSync(file)) {
    const model = fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)
    assert.deepEqual([...model].sort(), [...labels].sort())
  }
})

test('labels are not misfiled by words hidden inside other words', () => {
  assert.equal(mapDiscogsLabelToGenre('Pop---Chanson'), 'pop') // not latin ("son")
  assert.equal(mapDiscogsLabelToGenre('Rock---Hardcore'), 'rock') // not techno
  assert.equal(mapDiscogsLabelToGenre('Reggae---Dub'), 'pop') // not edm
  assert.equal(mapDiscogsLabelToGenre('Jazz---Soul-Jazz'), 'corporate') // not hiphop
})

/** Starts the real detector with the audio graph and the interval stubbed out. */
async function startDetector(g, { sampleRate = 8000 } = {}) {
  let tick = null
  let port = null
  globalThis.window = { setInterval: (fn) => { tick = fn; return 1 }, clearInterval() {}, setTimeout }
  globalThis.AudioWorkletNode = class { constructor() { port = this.port = { close() {} } } disconnect() {} }
  const results = []
  const node = await g.startGenreDetector({ sampleRate, audioWorklet: { addModule: async () => {} } }, (r) => results.push(r))
  const feed = (seconds) => {
    for (let i = 0; i < seconds * sampleRate; i += 4096) port.onmessage({ data: new Float32Array(4096).fill(0.1).buffer })
  }
  return { tick: () => tick(), feed, results, node }
}

test('a failed model load is tried again on the next start', async t => {
  const g = await import('../src/audio/genreDetector.js')
  const real = globalThis.fetch
  let requests = 0
  globalThis.fetch = async () => { requests += 1; return { ok: false, headers: new Headers() } }
  t.after(() => { globalThis.fetch = real })
  await g.initGenreDetector()
  const first = requests
  assert.ok(first > 0)
  assert.equal(g.getGenreDetectorStatus().mode, 'unavailable')
  await g.initGenreDetector()
  assert.equal(requests, 2 * first)
})

test('one failed inference does not turn genre off: it is retried and later windows are analysed', async () => {
  const g = await import('../src/audio/genreDetector.js')
  let calls = 0
  g.useGenreModelForTest({
    labels: ['Electronic---Techno', 'Pop---Vocal'],
    predict: async () => { calls += 1; if (calls === 1) throw new Error('injected failure'); return [0.9, 0.1] },
  })
  const { tick, feed, results } = await startDetector(g)
  feed(30)
  await tick()
  assert.equal(calls, 1)
  assert.notEqual(g.getGenreDetectorStatus().reason, 'ready', 'the failure is visible')
  for (let i = 0; i < 6; i += 1) { feed(5); await tick() }
  assert.ok(calls >= 4, `later windows analysed (${calls} inferences)`)
  assert.equal(g.getGenreDetectorStatus().reason, 'ready', 'status recovers by itself')
  assert.equal(results.at(-1).genre, 'techno')
  // The verdict is repeated every window, not only on change, so the scores on screen stay fresh.
  assert.ok(results.length >= 2, `callback fires every window (${results.length})`)
  g.stopGenreDetector()
})

test('a capture restart while inference is being retried still starts the detector', async () => {
  const g = await import('../src/audio/genreDetector.js')
  g.useGenreModelForTest({ labels: ['Electronic---Techno'], predict: async () => { throw new Error('injected failure') } })
  const first = await startDetector(g)
  first.feed(30)
  await first.tick()
  assert.equal(g.getGenreDetectorStatus().reason, 'retrying')
  g.stopGenreDetector()
  const second = await startDetector(g)
  assert.ok(second.node, 'detector started again')
  g.stopGenreDetector()
})

test('the tempo the app uses is the detector tempo, not folded by genre', async () => {
  const h = await import('../src/audio/genreHeuristics.js')
  for (const bpm of [172, 178, 65, 68, 124.5]) {
    const pipeline = h.createGenrePipeline()
    pipeline.onModel({ genre: bpm > 100 ? 'edm' : 'hiphop', scores: { edm: 0.4, hiphop: 0.4 } })
    for (let i = 0; i < 40; i += 1) pipeline.onFrame(bpm)
    assert.equal(pipeline.bpm, bpm)
  }
  assert.equal(h.normalizeBpmByGenre, undefined, 'no genre fold left to call')
})

test('tempo never overrides a confident model verdict, and only tips a close call', async () => {
  const h = await import('../src/audio/genreHeuristics.js')
  const confident = h.createGenrePipeline()
  confident.onFrame(85)
  assert.equal(confident.onModel({ genre: 'edm', scores: { edm: 0.5, hiphop: 0.2, techno: 0.1 } }), 'edm')
  for (let i = 0; i < 100; i += 1) assert.equal(confident.onFrame(85), 'edm')
  const close = h.createGenrePipeline()
  close.onFrame(85)
  assert.equal(close.onModel({ genre: 'edm', scores: { edm: 0.3, hiphop: 0.27 } }), 'hiphop')
  // Tempo outside the band adds nothing.
  const fast = h.createGenrePipeline()
  fast.onFrame(140)
  assert.equal(fast.onModel({ genre: 'edm', scores: { edm: 0.3, techno: 0.29 } }), 'edm')
})

test('a provisional verdict comes within 12 s and the full window replaces it', async () => {
  const g = await import('../src/audio/genreDetector.js')
  const lengths = []
  g.useGenreModelForTest({ labels: ['Electronic---Techno', 'Pop---Vocal'], predict: async (samples) => { lengths.push(samples.length); return [0.9, 0.1] } })
  const { tick, feed, results } = await startDetector(g)
  feed(5); await tick()
  feed(5); await tick()
  assert.ok(results.length >= 1, 'a verdict after 10 s of audio')
  assert.equal(results[0].provisional, true)
  assert.equal(results[0].genre, 'techno')
  assert.equal(lengths[0], 30 * 8000, 'the short audio is looped to the full window')
  for (let i = 0; i < 6; i += 1) { feed(5); await tick() }
  assert.equal(results.at(-1).provisional, false, 'full-window verdicts replace it')
  g.stopGenreDetector()
})

test('a genre scores the sum of its labels, so many labels do not count against it', async () => {
  const g = await import('../src/audio/genreDetector.js')
  const labels = Object.values(DISCOGS_GENRE_TABLE).flat()
  // Spread mass over five rock styles (0.5 in all) against one strong eighties style (0.35):
  // averaging per genre would divide rock by its 130-odd labels and call it eighties.
  const window = (weights) => labels.map((l) => weights[l] ?? 0.001)
  const cases = [
    ['rock', { 'Rock---Punk': 0.1, 'Rock---Ska': 0.1, 'Rock---Pop Rock': 0.1, 'Rock---Alternative Rock': 0.1, 'Rock---Indie Rock': 0.1, 'Electronic---Synth-pop': 0.35 }],
    ['eighties', { 'Electronic---Synth-pop': 0.6, 'Electronic---New Wave': 0.3, 'Electronic---House': 0.2 }],
    ['latin', { 'Latin---Salsa': 0.5, 'Latin---Cumbia': 0.2, 'Pop---Vocal': 0.2 }],
    ['corporate', { 'Electronic---Ambient': 0.5, 'Classical---Modern': 0.3, 'Electronic---House': 0.2 }],
  ]
  for (const [genre, weights] of cases) {
    g.useGenreModelForTest({ labels, predict: async () => window(weights) })
    const { tick, feed, results } = await startDetector(g)
    for (let i = 0; i < 8; i += 1) { feed(5); await tick() }
    assert.equal(results.at(-1).genre, genre)
    g.stopGenreDetector()
  }
})

test('silence is never given a genre, and a long one empties the window', async () => {
  const g = await import('../src/audio/genreDetector.js')
  let calls = 0
  g.useGenreModelForTest({ labels: ['Electronic---Techno', 'Pop---Vocal'], predict: async () => { calls += 1; return [0.9, 0.1] } })
  const { tick, feed, results } = await startDetector(g)
  feed(30); await tick(); feed(5); await tick()
  assert.equal(results.at(-1).genre, 'techno')
  const before = calls, told = results.length
  let now = 0
  for (; now < 60000; now += 5000) { g.setGenreSilent(true, now); feed(5); await tick() }
  assert.equal(calls, before); assert.equal(results.length, told)
  g.setGenreSilent(false, now)
  await tick()
  assert.equal(calls, before, 'nothing left from before the pause')
  feed(30); await tick()
  assert.equal(calls, before + 1)

  // A short pause keeps what was heard.
  g.setGenreSilent(true, now); g.setGenreSilent(true, now + 5000); g.setGenreSilent(false, now + 6000)
  await tick()
  assert.equal(calls, before + 2)
  g.stopGenreDetector()
})
test('BUG-056: stopping while the genre module loads leaves no second analysis timer', async () => {
  const g = await import('../src/audio/genreDetector.js')
  g.useGenreModelForTest({ labels: ['Electronic---Techno'], predict: async () => [0.9] })
  const running = new Set()
  const { setInterval: set, clearInterval: clear } = globalThis.window
  globalThis.window.setInterval = () => { const id = {}; running.add(id); return id }
  globalThis.window.clearInterval = id => running.delete(id)
  try {
    let loaded
    const context = { sampleRate: 48000, audioWorklet: { addModule: () => new Promise(resolve => { loaded = resolve }) } }
    const first = g.startGenreDetector(context, () => {})
    await new Promise(setImmediate)
    g.stopGenreDetector()
    const second = g.startGenreDetector({ ...context, audioWorklet: { addModule: async () => {} } }, () => {})
    assert.ok(await second)
    loaded()
    assert.equal(await first, null)
    assert.equal(running.size, 1)
    g.stopGenreDetector()
    assert.equal(running.size, 0)
  } finally { Object.assign(globalThis.window, { setInterval: set, clearInterval: clear }) }
})
