/**
 * Genre model check: loads the real MAEST graph in Chromium, feeds the fake
 * microphone into the detector and prints what it decides.
 *   E2E_CHROMIUM=/path/to/chrome node tests/e2e/genre.e2e.mjs
 */
import { chromium } from 'playwright'
import { createServer } from 'vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const wav = process.env.E2E_WAV || path.join(root, 'public/test-audio/bpm125-drop-validation.wav')
const seconds = Number(process.env.E2E_LISTEN_SECONDS || 75)

const server = await createServer({ root, server: { host:'127.0.0.1', port:0 }, logLevel: 'error' })
await server.listen()
const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROMIUM || undefined,
  args: ['--mute-audio', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required'],
})
try {
  const page = await browser.newPage()
  page.on('console', (m) => { if (/GenreDetector/.test(m.text())) console.log('page:', m.text().slice(0, 300)) })
  await page.goto(server.resolvedUrls.local[0])
  const result = await page.evaluate(async (listenMs) => {
    const g = await import('/src/audio/genreDetector.js')
    const t0 = performance.now()
    const status = await g.initGenreDetector([])
    const loadMs = Math.round(performance.now() - t0)
    if (status.reason !== 'ready') return { status, loadMs }
    const ctx = new AudioContext()
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
    const calls = []
    const node = await g.startGenreDetector(ctx, (r) => calls.push({ atMs: Math.round(performance.now() - t0), genre: r.genre, confidence: r.confidence, top: r.topGenres }))
    ctx.createMediaStreamSource(stream).connect(node)
    await new Promise((r) => setTimeout(r, listenMs))
    return { status, loadMs, after: g.getGenreDetectorStatus(), current: g.getCurrentGenre(), calls }
  }, seconds * 1000)
  console.log(JSON.stringify(result, null, 1).slice(0, 2500))
  assert.equal(result.status.reason, 'ready', 'model loads and warms up')
  assert.equal(result.after.reason, 'ready', 'inference keeps working on live audio')
  assert.ok(result.calls.length > 0, 'the detector reported a genre')
  console.log('GENRE E2E PASS')
} finally {
  await browser.close(); await server.close()
}
