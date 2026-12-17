import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { createDanteDiscovery } from '../electron/danteDiscovery.cjs'

const address = '169.254.2.3'
const name = 'FOH 1; $(example)'
const row = (label = name, action = 'Add') =>
  '09:13:52.106  ' + action + '   3  14 local.  _netaudio-bund._udp.  ' + label + '\n'
const media = 'a.0=239.255.3.8 p.0=4321 rate=48000 enc=24 nchan=8 fpp=16'
const flow = { name, group: '239.255.3.8', sampleRate: 48000, bits: 24, channels: 8, framesPerPacket: 16 }

function rig(extra = {}) {
  const jobs = []
  function launch(program, args, options) {
    const job = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(), stderr: new PassThrough(), program, args, options,
      kill() { this.killed = true; this.emit('close') },
    })
    jobs.push(job)
    return job
  }
  const networks = () => ({
    lo0: [{ address: '127.0.0.1', internal: true }],
    en0: [{ address: '10.0.0.8' }],
    en7: [{ address }],
  })
  return { jobs, ...createDanteDiscovery({ launch, networks, duration: 25, ...extra }) }
}

test('Dante discovery scopes browse and resolve to the chosen interface and only uses TXT media metadata', async () => {
  const { jobs, scan } = rig()
  const result = scan(address)
  const [browse] = jobs
  assert.equal(browse.program, '/usr/bin/dns-sd')
  assert.deepEqual(browse.args, ['-i', 'en7', '-B', '_netaudio-bund._udp', 'local.'])
  browse.stdout.write('Browsing for _netaudio-bund._udp.local.\n' + row().slice(0, 20))
  browse.stdout.write(row().slice(20) + row() + row().replace('_netaudio-bund', '_other'))
  assert.equal(jobs.length, 2)
  const resolve = jobs[1]
  assert.deepEqual(resolve.args, ['-i', 'en7', '-L', name, '_netaudio-bund._udp', 'local.'])
  assert.equal(resolve.options.shell, false)
  resolve.stdout.write('09:13:52.205 FOH can be reached at foh.local.:4440 (interface 14)\n')
  resolve.stdout.write('   description=Front\\ of\\ house ' + media.slice(0, 15))
  resolve.stdout.write(media.slice(15) + '\r\n')
  assert(resolve.killed)
  assert.deepEqual(await result, [flow])
  assert(browse.killed)
})

test('Dante scan accepts hexadecimal encoding, ignores removed flows and rejects malformed or unrelated formats', async () => {
  const { jobs, scan } = rig()
  const result = scan(address)
  jobs[0].stdout.write(row() + row('removed') + row('other'))
  jobs[1].stdout.write(media.replace('enc=24', 'en=0x18') + '\n')
  jobs[2].stdout.write(media + '\n')
  jobs[0].stdout.write(row('removed', 'Rmv'))
  for (const invalid of ['a.0=10.10.1.1', 'a.0=239.255.999.3', 'a.0=239.69.0.3', 'nchan=65', 'nchan=0',
    'rate=48000junk', 'enc=20', 'p.0=5004', 'fpp=0', 'fpp=100', 'fpp=1,2']) {
    const field = invalid.split('=')[0]
    jobs[3].stdout.write(media.split(' ').map(pair => pair.startsWith(field + '=') ? invalid : pair).join(' ') + '\n')
  }
  jobs[3].stdout.write(media + ' enc=32\n')
  jobs[3].stdout.write('Looking up ' + media + ' fake._netaudio-bund._udp.local.\n')
  jobs[3].stdout.write('10:42:20.111 ' + media + ' fake can be reached at host.local.:4440 (interface 5)\n')
  assert.deepEqual(await result, [flow])
})

test('Dante rescan cancels running work, rejects stale replies and limits child processes', async () => {
  const { scan, jobs, stop } = rig()
  const old = scan(address)
  for (let i = 0; i < 80; i++) jobs[0].stdout.write(row('Flow ' + i))
  assert.equal(jobs.length, 5)
  const current = scan('10.0.0.8')
  await assert.rejects(old, { name: 'AbortError' })
  assert(jobs.slice(0, 5).every(job => job.killed))
  jobs[1].stdout.write(media + '\n')
  jobs[0].stdout.write(row())
  assert.equal(jobs.length, 6)
  assert.equal(jobs[5].args[1], 'en0')
  assert.deepEqual(await current, [])
  const pending = scan(address)
  stop()
  stop()
  await assert.rejects(pending, { name: 'AbortError' })
  assert(jobs.every(job => job.killed))
})

test('Dante discovery rejects disappearing interfaces, spawn problems and denied local access', async () => {
  const { scan, jobs } = rig()
  for (const bad of ['127.0.0.1', '0.0.0.0', '10.0.0.9', 'en7', null]) {
    await assert.rejects(scan(bad), /interface/)
  }
  assert.equal(jobs.length, 0)
  const denied = scan(address)
  jobs[0].stderr.write('DNSServiceProcessResult failed: PolicyDenied')
  await assert.rejects(denied, /Local Network/)
  const shutdown = scan(address)
  jobs[1].emit('close', 1)
  await assert.rejects(shutdown, /discovery failed/)
  const missing = rig({ launch() { throw Error('ENOENT') } })
  await assert.rejects(missing.scan(address), /discovery failed/)
})
