/**
 * One OSC prefix for the app and the capture script, and a silent console names it.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as oscClient from '../src/osc/client.js'
import { pingConsole } from '../src/ma3/importShow.js'

test('the capture script and the app take the prefix from the same place', () => {
  assert.equal(oscClient.DEFAULT_OSC_PREFIX, '')
  assert.equal(oscClient.cmdAddress(), '/cmd')
  assert.equal(oscClient.cmdAddress('custom'), '/custom/cmd')
  const script = fs.readFileSync(new URL('../scripts/capture-show-dump.mjs', import.meta.url), 'utf8')
  assert.match(script, /DEFAULT_OSC_PREFIX/)
  assert.match(script, /cmdAddress\(/)
  assert.doesNotMatch(script, /'\/cmd'/)
})

test('a ping that gets no answer says to check the OSC prefix and names the address in use', async () => {
  globalThis.window = {
    electronAPI: {
      oscConnect: async () => ({ success: true, localAddresses: ['192.168.1.20'] }),
      oscSend: async () => ({ success: true }),
      oscStartReceive: async () => ({ success: true }),
      onOscReceived: () => () => {},
    },
  }
  try {
    await oscClient.connect({ host: '192.168.1.50', port: 8000, prefix: 'gma3' })
    const ping = await pingConsole({ timeoutMs: 10 })
    assert.equal(ping.success, false)
    assert.match(ping.error, /no answer/i)
    assert.match(ping.error, /OSC prefix/)
    assert.match(ping.error, /\/gma3\/cmd/)
  } finally {
    delete globalThis.window
  }
})
