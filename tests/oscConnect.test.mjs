import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createConnector } = require('../electron/oscConnect.cjs')

test('a slow first connect never replaces the newer one, and no socket is left open', async () => {
  const waits = {}, open = new Set()
  const osc = createConnector({
    resolve: host => new Promise(done => { waits[host] = () => done({ peer: host }) }),
    open: peer => { const socket = { peer, close: () => open.delete(socket) }; open.add(socket); return socket },
    probe: async () => ({ reachable: true }),
  })
  const old = osc.connect('old-desk', 8000), next = osc.connect('new-desk', 8000)
  waits['new-desk']()
  assert.equal((await next).success, true)
  waits['old-desk']()
  assert.equal((await old).success, false)
  assert.equal(osc.client().peer, 'new-desk')
  assert.equal(open.size, 1)
  const late = osc.connect('late', 8000)
  osc.close(); waits.late()
  assert.equal((await late).success, false)
  assert.equal(osc.client(), null)
  assert.equal(open.size, 0)
})
