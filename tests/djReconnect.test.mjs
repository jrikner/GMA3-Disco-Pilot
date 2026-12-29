import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'

test('DJ Link reports a lost network and listens again when it returns, also under a new address', async () => {
  let now = 0, list = [{ address: '192.0.2.1', family: 'IPv4', netmask: '255.255.255.0' }]
  const open = new Set(), timers = new Map(), states = []
  let id = 0
  const deps = {
    'node:os': { networkInterfaces: () => list ? { en7: list } : {} },
    'node:dgram': { createSocket: () => Object.assign(new EventEmitter(), {
      bind(port, cb) { this.port = port; open.add(this); cb() }, close() { open.delete(this) } }) },
    './djLinkPackets.cjs': await import('../electron/djLinkPackets.cjs'),
    '../src/djlink/liveDeck.js': await import('../src/djlink/liveDeck.js'),
  }
  const module = {}
  vm.runInNewContext(readFileSync('electron/djLink.cjs', 'utf8'), {
    module, require: k => deps[k], Date: { now: () => now },
    setInterval: (fn, ms) => { timers.set(++id, { fn, ms, at: now + ms }); return id }, clearInterval: n => timers.delete(n),
  })
  const run = ms => { for (const end = now + ms; now < end;) { now += 100; for (const t of [...timers.values()]) if (now >= t.at) { t.at = now + t.ms; t.fn() } } }
  const stop = module.exports.listen('192.0.2.1', s => states.push(s))
  assert.equal(open.size, 2)
  run(3000)
  list = null
  run(3000)
  assert.equal(open.size, 0)
  assert.equal(states.at(-1).listening, false)
  list = [{ address: '192.0.2.77', family: 'IPv4', netmask: '255.255.255.0' }]
  run(3000)
  assert.equal(open.size, 2)
  const { buildBeat } = deps['./djLinkPackets.cjs']
  const bytes = buildBeat({ number: 1, bpm: 128, beatInBar: 1 })
  ;[...open].find(s => s.port === 50001).emit('message', bytes, { address: '192.0.2.9' })
  assert.equal(states.at(-1).listening, true)
  assert.equal(states.at(-1).live.number, 1)
  list = null
  run(3000)
  stop()
  list = [{ address: '192.0.2.1', family: 'IPv4', netmask: '255.255.255.0' }]
  run(6000)
  assert.equal(open.size, 0, 'a stopped listener never reopens')
  assert.equal(timers.size, 0)
})
