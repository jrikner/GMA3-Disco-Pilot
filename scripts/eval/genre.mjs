/**
 * Genre accuracy: runs the app's real genre path (MAEST model in headless,
 * muted Chromium, the Discogs label mapping, the detector's smoothing and
 * hysteresis, then the dashboard's tempo rules) over the reviewed tracks.
 *
 *   node scripts/eval/genre.mjs
 *
 * Env: DP_EVAL_DIR (default ~/DiscoPilotEval), DP_MODELS_DIR (default
 * public/models), E2E_CHROMIUM (browser binary), GENRE_MAX_SECONDS (audio per
 * track, default the whole track), GENRE_TRACKS=01,02 (only these),
 * GENRE_APP_ROOT (score another checkout's src, e.g. a baseline).
 * The tempo fed to the tempo rules is the labelled tempo of each track.
 * Audio is decoded with ffmpeg and fed to the detector faster than real time:
 * one analysis tick per 5 s of audio, exactly the app's cadence. Nothing plays.
 * The model's raw label scores per window are cached under DIR/cache on the
 * first whole-track run; later runs replay them through the current
 * aggregation, smoothing and pipeline. Both paths use the audio for percussion.
 * GENRE_REFRESH=1 reruns the model.
 * Hold-out tracks are only ever printed as one summed line.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const appRoot = process.env.GENRE_APP_ROOT || root // another checkout's src, e.g. to score a baseline
const DIR = process.env.DP_EVAL_DIR || path.join(os.homedir(), 'DiscoPilotEval')
const MODELS = process.env.DP_MODELS_DIR || path.join(root, 'public/models')
const MAX_SECONDS = Number(process.env.GENRE_MAX_SECONDS || Infinity)
const SR = 44100
const CACHE = path.join(DIR, 'cache', 'genre-logits') // the model's raw label scores per window, per track
const HOLD_OUT = new Set(['03', '09', '14', '16'])
const GENRES = ['techno', 'edm', 'hiphop', 'pop', 'eighties', 'latin', 'rock', 'corporate']

function decode(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 2 ** 31 - 1 })
  const samples = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4))
  return Number.isFinite(MAX_SECONDS) ? samples.slice(0, MAX_SECONDS * SR) : samples
}

const MIME = { '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.txt': 'text/plain' }
const audio = new Map()
const evalAssets = {
  name: 'eval-assets',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = decodeURIComponent(req.url.split('?')[0])
      if (url === '/__blank') { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>genre eval</title>'); return }
      if (url.startsWith('/__eval/')) {
        const buf = audio.get(url.slice(8))
        if (!buf) { res.statusCode = 404; res.end(); return }
        res.setHeader('Content-Type', 'application/octet-stream')
        res.end(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength))
        return
      }
      if (!url.startsWith('/models/')) { next(); return }
      const file = path.join(MODELS, path.normalize(url.slice(8)))
      if (!file.startsWith(MODELS) || !fs.existsSync(file)) { res.statusCode = 404; res.end(); return }
      res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream')
      fs.createReadStream(file).pipe(res)
    })
  },
}

/**
 * The app's genre path over one track: real detector (interval and worklet
 * stubbed so audio is fed faster than real time), real pipeline. Runs in the
 * page with the real model, or in node replaying cached model scores.
 * Self-contained: the page receives its source.
 */
async function simulate(g, h, detector, { length, chunkAt, bpm, log, onTick }) {
  let tick = null
  const realSetInterval = window.setInterval
  window.setInterval = (fn) => { tick = fn; return 1 }
  let port = null
  window.AudioWorkletNode = class { constructor() { port = this.port = { close() {} } } disconnect() {} }
  const ctx = { sampleRate: 44100, audioWorklet: { addModule: async () => {} } }
  // Variants run side by side on the same model verdicts: the app as shipped,
  // the model alone, and the tempo rules switched off one at a time.
  const variants = { app: h.createGenrePipeline(), model: null }
  for (const rule of h.GENRE_TEMPO_RULES) variants[`app without ${rule}`] = h.createGenrePipeline({ rules: { [rule]: false } })
  const state = Object.fromEntries(Object.keys(variants).map((name) => [name, { genre: 'unknown', events: [] }]))
  let t = 0
  const note = (name, next, extra = {}) => {
    const v = state[name]
    if (next !== v.genre) { v.genre = next; v.events.push({ t, genre: next, ...extra }) }
  }
  await g.startGenreDetector(ctx, (result) => {
    for (const [name, pipeline] of Object.entries(variants)) note(name, pipeline ? pipeline.onModel(result) : result.genre, { provisional: Boolean(result.provisional) })
  })
  window.setInterval = realSetInterval

  const CHUNK = 4096
  let drums = false
  detector.startOfflineBPMDetector(44100, frame => { drums = frame.drums })
  const TICK_S = 5
  let nextTick = TICK_S
  for (let i = 0; i + CHUNK <= length; i += CHUNK) {
    const chunk = chunkAt(i, CHUNK)
    detector.feedBPMDetector(chunk)
    port.onmessage({ data: chunk.buffer })
    t = (i + CHUNK) / 44100
    for (const [name, pipeline] of Object.entries(variants)) if (pipeline) note(name, pipeline.onFrame(bpm, { drums }))
    if (t >= nextTick) {
      nextTick += TICK_S
      onTick?.()
      const t0 = performance.now()
      await tick()
      if (log) console.log(`tick at ${t.toFixed(0)}s took ${(performance.now() - t0).toFixed(0)}ms`)
    }
  }
  g.stopGenreDetector()
  detector.stopBPMDetector()
  const duration = length / 44100
  return Object.fromEntries(Object.entries(state).map(([name, v]) => [name, { duration, events: v.events }]))
}

/** Runs in the page: real model; returns the variants and the model's raw scores per window. */
async function runTrack({ id, bpm, log, src }) {
  const g = await import('/src/audio/genreDetector.js')
  const h = await import('/src/audio/genreHeuristics.js')
  const detector = await import('/src/audio/bpmDetector.js')
  const status = await g.initGenreDetector([])
  if (status.reason !== 'ready') return { error: status.detail }
  const samples = new Float32Array(await (await fetch(`/__eval/${id}`)).arrayBuffer())
  const logits = []
  g.tapGenreLogitsForTest((l) => logits.push(Array.from(l)))
  const started = performance.now()
  const variants = await (0, eval)(`(${src})`)(g, h, detector, { length: samples.length, chunkAt: (i, n) => samples.slice(i, i + n), bpm, log })
  g.tapGenreLogitsForTest(null)
  return { wallMs: Math.round(performance.now() - started), length: samples.length, logits, variants }
}

/**
 * Node: the same path with the model replaced by the cached scores. The
 * model runs on every tick from the second (10 s of audio), so the window at
 * tick k is cached at k - 2; a detector that skips ticks still gets its own.
 */
async function replayTrack(g, h, labels, cached, bpm, id) {
  let ticks = 0
  g.useGenreModelForTest({ labels, predict: async () => cached.logits[ticks - 2] })
  const detector = await import(path.join(appRoot, 'src/audio/bpmDetector.js'))
  const samples = decode(path.join(DIR, 'audio', `${id}.m4a`))
  return simulate(g, h, detector, { length: Math.min(cached.length, samples.length), chunkAt: (i, n) => samples.slice(i, i + n), bpm, onTick: () => { ticks += 1 } })
}

/** Seconds of the track that the app spent on each genre. */
function timeline({ duration, events }) {
  const spent = {}
  let at = 0
  let genre = 'unknown'
  for (const e of [...events, { t: duration, genre: null }]) {
    spent[genre] = (spent[genre] || 0) + (e.t - at)
    at = e.t
    genre = e.genre
  }
  return spent
}

function score(id, truth, run) {
  const spent = timeline(run)
  const held = Object.entries(spent).filter(([g]) => g !== 'unknown').sort((a, b) => b[1] - a[1])[0]?.[0] || 'unknown'
  const first = run.events.find((e) => e.genre !== 'unknown')
  const firstCorrect = run.events.find((e) => e.genre === truth)
  return {
    id, truth, held,
    correctTime: (spent[truth] || 0) / run.duration,
    firstVerdict: first ? first.t : null,
    firstCorrect: firstCorrect ? firstCorrect.t : null,
  }
}

const pct = (v) => `${(v * 100).toFixed(0)}%`
const sec = (v) => (v == null ? '—' : `${v.toFixed(0)}s`)
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

async function main() {
  const labels = JSON.parse(fs.readFileSync(path.join(DIR, 'labels.json'), 'utf8')).tracks
  const only = process.env.GENRE_TRACKS?.split(',')
  const ids = Object.keys(labels).filter((id) => labels[id].reviewed && labels[id].genre && (!only || only.includes(id))).sort()

  const cached = (id) => path.join(CACHE, `${id}.json`)
  const fromCache = !process.env.GENRE_REFRESH && ids.every((id) => fs.existsSync(cached(id)))
  const results = []
  if (fromCache) {
    // Replays the cached model scores through the app's current aggregation, smoothing and pipeline.
    Object.assign(globalThis, { window: globalThis, location: { href: 'http://localhost/' } }) // simulate stubs window.* like the page
    const g = await import(path.join(appRoot, 'src/audio/genreDetector.js'))
    const h = await import(path.join(appRoot, 'src/audio/genreHeuristics.js'))
    const modelLabels = fs.readFileSync(path.join(MODELS, 'discogs_519labels.txt'), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)
    for (const id of ids) {
      const variants = await replayTrack(g, h, modelLabels, JSON.parse(fs.readFileSync(cached(id), 'utf8')), labels[id].bpm, id)
      for (const [name, v] of Object.entries(variants)) results.push({ variant: name, ...score(id, labels[id].genre, v) })
    }
  } else {
    for (const id of ids) audio.set(id, decode(path.join(DIR, 'audio', `${id}.m4a`)))
    fs.mkdirSync(CACHE, { recursive: true })
    const server = await createServer({ root: appRoot, configFile: false, plugins: [evalAssets], optimizeDeps: { include: ['@tensorflow/tfjs'] }, cacheDir: path.join(os.tmpdir(), 'dp-genre-vite'), server: { port: 4181, strictPort: true, hmr: false, watch: null }, logLevel: 'error' })
    await server.listen()
    const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || undefined, args: ['--mute-audio', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] }) // GPU WebGL; the CPU backend is far too slow
    try {
      // One page for every track: the model loads and warms up once.
      const page = await browser.newPage()
      page.on('pageerror', (e) => console.error('page error:', e.message))
      if (process.env.GENRE_VERBOSE) page.on('console', (m) => console.error('page:', m.text().slice(0, 200)))
      await page.goto('http://localhost:4181/__blank')
      const status = await page.evaluate(async () => (await import('/src/audio/genreDetector.js')).initGenreDetector([]))
      console.error(status.detail)
      for (const id of ids) {
        const run = await page.evaluate(runTrack, { id, bpm: labels[id].bpm, log: Boolean(process.env.GENRE_VERBOSE) && !HOLD_OUT.has(id), src: simulate.toString() })
        if (run.error) throw new Error(run.error)
        // ponytail: cached only from whole-track runs, so a replay can cut any length from it.
        if (!Number.isFinite(MAX_SECONDS)) fs.writeFileSync(cached(id), JSON.stringify({ length: run.length, logits: run.logits }))
        for (const [name, v] of Object.entries(run.variants)) results.push({ variant: name, ...score(id, labels[id].genre, v) })
        if (!HOLD_OUT.has(id)) process.stderr.write(`track ${id} done (${(run.wallMs / 1000).toFixed(0)}s)\n`)
      }
    } finally {
      await browser.close()
      await server.close()
    }
  }

  const summary = (rs) => `${rs.filter((r) => r.held === r.truth).length}/${rs.length} held, ${pct(mean(rs.map((r) => r.correctTime)) ?? 0)} of time correct, first verdict ${sec(mean(rs.map((r) => r.firstVerdict).filter((v) => v != null)))}, first correct ${sec(mean(rs.map((r) => r.firstCorrect).filter((v) => v != null)))}`
  console.log(`Variants on dev tracks${Number.isFinite(MAX_SECONDS) ? ` (first ${MAX_SECONDS}s)` : ''}:`)
  for (const name of [...new Set(results.map((r) => r.variant))]) console.log(`  ${name.padEnd(34)} ${summary(results.filter((r) => r.variant === name && !HOLD_OUT.has(r.id)))}`)
  const dev = results.filter((r) => r.variant === 'app' && !HOLD_OUT.has(r.id))
  const hold = results.filter((r) => r.variant === 'app' && HOLD_OUT.has(r.id))
  console.log('\nThe app as shipped:')
  console.log(`dev tracks ${dev.length}: held-genre accuracy ${dev.filter((r) => r.held === r.truth).length}/${dev.length}, time on correct genre ${pct(mean(dev.map((r) => r.correctTime)))}`)
  console.log(`first verdict: mean ${sec(mean(dev.map((r) => r.firstVerdict).filter((v) => v != null)))}; first correct verdict: mean ${sec(mean(dev.map((r) => r.firstCorrect).filter((v) => v != null)))} (${dev.filter((r) => r.firstCorrect != null).length}/${dev.length} ever correct)`)
  console.log('per genre (label: held correct / tracks, time on correct genre)')
  for (const g of GENRES) {
    const rs = dev.filter((r) => r.truth === g)
    if (rs.length) console.log(`  ${g.padEnd(10)} ${rs.filter((r) => r.held === r.truth).length}/${rs.length}  ${pct(mean(rs.map((r) => r.correctTime)))}`)
  }
  const cols = [...GENRES, 'unknown']
  console.log('confusion (rows: label, columns: genre held longest)')
  console.log(`  ${''.padEnd(10)}${cols.map((c) => c.slice(0, 6).padStart(7)).join('')}`)
  for (const g of GENRES) {
    const rs = dev.filter((r) => r.truth === g)
    if (rs.length) console.log(`  ${g.padEnd(10)}${cols.map((c) => String(rs.filter((r) => r.held === c).length).padStart(7)).join('')}`)
  }
  console.log('per track: id, label, held, time correct, first verdict, first correct')
  for (const r of dev) console.log(`  ${r.id} ${r.truth.padEnd(9)} ${r.held.padEnd(9)} ${pct(r.correctTime).padStart(4)} ${sec(r.firstVerdict).padStart(4)} ${sec(r.firstCorrect).padStart(4)}`)
  console.log(`hold-out (${hold.length} tracks, summed): held-genre accuracy ${hold.filter((r) => r.held === r.truth).length}/${hold.length}, time on correct genre ${pct(mean(hold.map((r) => r.correctTime)) ?? 0)}, first correct verdict mean ${sec(mean(hold.map((r) => r.firstCorrect).filter((v) => v != null)))}`)
}

main().catch((error) => { console.error(error); process.exit(1) })
