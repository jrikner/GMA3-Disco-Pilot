import test from 'node:test'
import assert from 'node:assert/strict'
import { snapshot, clearRecording, recordEvent, recordFrame } from '../src/dashboard/recorder.js'
import { compareSetups } from '../src/store/compareSetups.js'
import * as client from '../src/osc/client.js'

test('review is bounded and excludes waveform and packet payloads', () => {
  clearRecording()
  for (let i = 0; i < 1400; i++) {
    recordFrame({ bpm: 121, audioFrame: { raw: 'private' } }, i * 200)
    recordEvent({ type: 'look', data: 'private' }, i * 200)
  }
  const data = snapshot()
  clearRecording()
  assert.equal(data.frames.length, 1200)
  assert.equal(data.events.length, 1200)
  assert(!JSON.stringify(data).includes('private'))
  assert.equal(snapshot().frames.length, 0)
})

test('setup writes skip live updates including the first after hydration and recall clears overrides', async () => {
  const writes = []
  globalThis.window = { localStorage: { getItem: () => null, setItem: (key, value) => writes.push(value) } }
  try {
    const { default: store } = await import('../src/store/appState.js')
    const s = store.getState()
    for (let i = 0; i < 1000; i++) s.updateLive({ energy: i })
    assert.equal(writes.length, 0)
    s.updateSession({ actions: { white: 'private' }, builtLibrary: 'full' })
    assert.equal(writes.length, 1)
    s.setManualBpm(125)
    s.replaceSession({ name: 'B' })
    assert.equal(store.getState().overrides.manualBpm, null)
    assert.equal(store.getState().session.builtLibrary, null)
    assert(!writes.at(-1).includes('private'))
    assert(!JSON.stringify(compareSetups({ actions: { test: 'private' } }, {})).includes('private'))
  } finally { delete globalThis.window }
})

test('destination edits, Build exclusion, stale replies and mid-script reconnect', async () => {
  const sent = []
  globalThis.window = { electronAPI: { oscConnect: async () => ({ success: true }),
    oscSend: async value => { sent.push(value); return { success: true } } } }
  try {
    const a = { host: 'a', port: 8000, prefix: 'a' }
    await client.connect(a)
    for (const patch of [{ host: 'b' }, { port: 9000 }, { prefix: '' }]) assert(!client.matchesDestination({ ...a, ...patch }))
    const id = client.getStatus().connectionId
    const release = client.beginBuild()
    assert(!client.beginBuild())
    assert(!(await client.connect({ ...a, host: 'b' })).success)
    release()
    const result = await client.runScript(['first', 'second'], { intervalMs: 1, onProgress: () => client.connect({ ...a, host: 'b' }) })
    assert.equal(result.success, false)
    assert.equal(sent.length, 1)
    client.recordReply(id, 'test', 1)
    assert.equal(client.getStatus().lastReply, null)
  } finally { delete globalThis.window }
})

test('ping ignores other addresses and rejects incomplete Preview evidence', async () => {
  const { pingConsole } = await import('../src/ma3/importShow.js')
  let receive
  globalThis.window = { electronAPI: {
    oscConnect: async () => ({ success: true }), oscStartReceive: async () => ({ success: true }),
    onOscReceived: fn => { receive = fn; return () => {} },
    oscSend: async ({ args }) => {
      const token = args[0].match(/t[a-f0-9]{32}/)[0]
      const message = { address: '/dp/ping', args: [token, 'v', 'false', 'test'] }
      receive({ ...message, from: 'other' })
      receive({ ...message, args: [token, 'v'] })
      return { success: true }
    },
  } }
  try {
    const nic = (await import('../electron/djLink.cjs')).interfaces().find(n => n.internal)
    await client.connect({ host: nic.address, port: 8000 })
    const result = await pingConsole({ timeoutMs: 100 })
    assert.match(result.error, /Preview/)
  } finally { delete globalThis.window }
})
