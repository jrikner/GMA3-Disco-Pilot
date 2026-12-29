import test from 'node:test'
import assert from 'node:assert/strict'
import { importShow } from '../src/ma3/importShow.js'
import { READER_MISSING } from '../src/ma3/reader.js'
import * as client from '../src/osc/client.js'

test('the reader is uploaded once per connection, and again when the desk lost it', async t => {
  const listeners = new Set()
  let sent = [], lost = false
  globalThis.window = { electronAPI: {
    oscConnect: async ({ host }) => ({ success: true, peer: host, replyHost: '127.0.0.1', localAddresses: [] }),
    oscStartReceive: async () => ({ success: true }),
    onOscReceived(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    async oscSend({ args: [cmd] }) {
      sent.push(cmd)
      const token = cmd.match(/f\('[^']+',\d+,'(\w+)'/)?.[1]
      const missing = lost && cmd.includes('DPReader if r and r.id')
      if (token) setTimeout(() => { for (const fn of listeners) fn({ address: '/dp/import', from: '127.0.0.1',
        args: missing ? [token, 0, 0, READER_MISSING] : [token, 1, 1, '{"show":"a"}'] }) }, 1)
      return { success: true }
    },
  } }
  t.after(() => { delete globalThis.window })
  const read = async options => { sent = []; assert.equal((await importShow(options)).success, true); return sent.length }
  await client.connect({ host: '127.0.0.1', port: 8000 })
  const full = await read({ fixturesOnly: true })
  assert.ok(full > 5)
  assert.equal(await read({ fixturesOnly: true }), 1)
  lost = true
  assert.equal(await read({ fixturesOnly: true }), full + 1, 'asked, then uploaded again')
  lost = false
  assert.equal(await read({ fixturesOnly: true }), 1)
  await client.connect({ host: '127.0.0.1', port: 8000 })
  assert.equal(await read({ fixturesOnly: true }), full, 'another connection may be another desk')
})
