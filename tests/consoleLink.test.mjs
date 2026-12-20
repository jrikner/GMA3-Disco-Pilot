/**
 * The console link on a fake transport: send failures are reported, a script stops on
 * the first failure, and the show reader's answer is put back together from pieces
 * that arrive out of order, or reported when a piece is missing.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as oscClient from '../src/osc/client.js'
import * as genreProfiles from '../src/profiles/genreProfiles.js'
const { GENRE_PROFILES } = genreProfiles
import { importShow } from '../src/ma3/importShow.js'
import { IMPORT_ADDRESS } from '../src/ma3/reader.js'
import { buildCueFriendlyPalette } from '../src/profiles/paletteAdapter.js'

/** A fake Electron bridge; `onSend(address, args)` returns the send result. */
function fakeBridge(onSend = () => ({ success: true })) {
  const listeners = new Set()
  const bridge = {
    sent: [],
    deliver: (message) => { for (const listener of [...listeners]) listener(message) },
    electronAPI: {
      oscConnect: async () => ({ success: true, localAddresses: ['192.168.1.20'] }),
      oscSend: async ({ address, args }) => { bridge.sent.push(args[0]); return onSend(address, args) },
      oscStartReceive: async () => ({ success: true }),
      onOscReceived: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    },
  }
  globalThis.window = bridge
  return bridge
}

const connect = () => oscClient.connect({ host: '192.168.1.50', port: 8000, prefix: 'gma3' })

test('a failed send is reported in the result, the log and the status', async () => {
  fakeBridge(() => ({ success: false, error: 'EHOSTUNREACH' }))
  await connect()
  const result = await oscClient.sendCmd('Go+ Sequence 12', { action: 'test' })
  assert.deepEqual(result, { success: false, error: 'EHOSTUNREACH' })
  assert.equal(oscClient.getLog().at(-1).ok, false)
  assert.equal(oscClient.getLog().at(-1).error, 'EHOSTUNREACH')
  assert.equal(oscClient.getStatus().lastError, 'EHOSTUNREACH')
  // A transport that throws is a failure too, not a crash.
  fakeBridge(() => { throw new Error('socket closed') })
  await connect()
  assert.deepEqual(await oscClient.sendCmd('Go+ Sequence 12'), { success: false, error: 'socket closed' })
})

test('a script stops at the first command that fails', async () => {
  const bridge = fakeBridge((_, [command]) => (command === 'C' ? { success: false, error: 'send failed' } : { success: true }))
  await connect()
  const result = await oscClient.runScript(['A', 'B', 'C', 'D', 'E'], { intervalMs: 0 })
  assert.deepEqual(result, { success: false, sent: 2, error: 'send failed' })
  assert.deepEqual(bridge.sent, ['A', 'B', 'C'])
})

/** Answers the reader's last command with these pieces of `text` (1-based indexes), in this order. */
function readerAnswers(text, order, count = 3) {
  const size = Math.ceil(text.length / count)
  const bridge = fakeBridge((_, [command]) => {
    const token = command.match(/f\('[^']*',\d+,'(t[0-9a-z]+)'/)?.[1]
    if (token) {
      setTimeout(() => {
        for (const i of order) bridge.deliver({ address: IMPORT_ADDRESS, args: [token, i, count, text.slice((i - 1) * size, i * size)] })
      }, 5)
    }
    return { success: true }
  })
  return bridge
}

test('the show reader\'s answer is reassembled from pieces in any order', async () => {
  const dump = { v: 1, show: 'Test show', seq: [{ no: 901, name: 'DP Colour' }], speed: [] }
  readerAnswers(JSON.stringify(dump), [3, 1, 2])
  await connect()
  const result = await importShow({ timeoutMs: 3000 })
  assert.equal(result.success, true)
  assert.deepEqual(result.dump, dump)
})

test('a missing piece ends in a timeout that says how much arrived', async () => {
  readerAnswers(JSON.stringify({ v: 1, show: 'Test show' }), [1, 3])
  await connect()
  const result = await importShow({ timeoutMs: 1500 })
  assert.equal(result.success, false)
  assert.equal(result.timedOut, false, 'a partial read cannot enable Send anyway')
  assert.match(result.error, /2 of 3 pieces arrived/)
  // Nothing at all: the timeout names the OSC address in use.
  readerAnswers('{}', [])
  await connect()
  const silent = await importShow({ timeoutMs: 1500 })
  assert.equal(silent.timedOut, true)
  assert.match(silent.error, /nothing arrived[\s\S]*\/gma3\/cmd/)
  delete globalThis.window
})

/** Every genre's palette, and one with avoided, emphasised and capped colours. */
function palettes() {
  const out = {}
  for (const genre of Object.keys(GENRE_PROFILES)) out[genre] = buildCueFriendlyPalette(genre)
  out['edm:options'] = buildCueFriendlyPalette('edm', {
    avoidColors: [{ h: 300, s: 100, l: 50 }], emphasizeColors: [{ h: 30, s: 100, l: 50, label: 'Amber' }], maxColors: 4,
  })
  return out
}

test('palette adapter outputs are pinned', () => {
  const pinned = JSON.parse(fs.readFileSync(new URL('./fixtures/palettes.json', import.meta.url)))
  assert.deepEqual(palettes(), pinned)
})

test('unused exports are gone', () => {
  assert.equal('disconnect' in oscClient, false)
  assert.equal('ALL_GENRES' in genreProfiles, false)
})
