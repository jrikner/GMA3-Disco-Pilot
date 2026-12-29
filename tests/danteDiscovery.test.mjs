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
  assert.equal(jobs.length, 4)
  const resolve = jobs[3]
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
  jobs[3].stdout.write(media.replace('enc=24', 'en=0x18') + '\n')
  jobs[4].stdout.write(media + '\n')
  jobs[0].stdout.write(row('removed', 'Rmv'))
  for (const invalid of ['a.0=10.10.1.1', 'a.0=239.255.999.3', 'a.0=239.69.0.3', 'nchan=65', 'nchan=0',
    'rate=48000junk', 'enc=20', 'p.0=5004', 'fpp=0', 'fpp=100', 'fpp=1,2']) {
    const field = invalid.split('=')[0]
    jobs[5].stdout.write(media.split(' ').map(pair => pair.startsWith(field + '=') ? invalid : pair).join(' ') + '\n')
  }
  jobs[5].stdout.write(media + ' enc=32\n')
  jobs[5].stdout.write('Looking up ' + media + ' fake._netaudio-bund._udp.local.\n')
  jobs[5].stdout.write('10:42:20.111 ' + media + ' fake can be reached at host.local.:4440 (interface 5)\n')
  assert.deepEqual(await result, [flow])
})

test('Dante rescan cancels running work, rejects stale replies and limits child processes', async () => {
  const { scan, jobs, stop } = rig()
  const old = scan(address)
  for (let i = 0; i < 80; i++) jobs[0].stdout.write(row('Flow ' + i))
  assert.equal(jobs.length, 7)
  const current = scan('10.0.0.8')
  await assert.rejects(old, { name: 'AbortError' })
  assert(jobs.slice(0, 7).every(job => job.killed))
  jobs[3].stdout.write(media + '\n')
  jobs[0].stdout.write(row())
  assert.equal(jobs.length, 10)
  assert.equal(jobs[7].args[1], 'en0')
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
  jobs[3].emit('close', 1)
  await assert.rejects(shutdown, /discovery failed/)
  const missing = rig({ launch() { throw Error('ENOENT') } })
  await assert.rejects(missing.scan(address), /discovery failed/)
})

const txRow = (instance, action) => row(instance, action).replace('_netaudio-bund', '_netaudio-chan')
const zone = (instance, id, host = 'stage.local.', fpp = '8,2') => {
  const fqdn = instance.replaceAll(' ', '\\032') + '._netaudio-chan._udp'
  return fqdn + ' SRV 0 0 4455 ' + host + ' ; host\n' +
    fqdn + ' TXT "txtvers=2" "dbcp1=0x1200" "id=' + id + '" "dbcp=0x1004" "rate=48000" "en=24" "pcm=3 c" "enc=24" "fpp=' + fpp + '" "nchan=64"\n'
}
const hostRow = (host, source, op = 'Add') => '10:24:25.010  ' + op + '  40000002  13  ' + host + '  ' + source + '  120\n'

test('Dante TX batches 64 channel records into one zone lookup and one address lookup per host', async () => {
  const { scan, jobs } = rig()
  const pending = scan(address)
  assert.deepEqual(jobs[1].args, ['-i', 'en7', '-B', '_netaudio-chan._udp', 'local.'])
  assert.deepEqual(jobs[2].args, ['-i', 'en7', '-Z', '_netaudio-chan._udp', 'local.'])
  for (const [device, count] of [['Desk',32], ['RioA',16], ['RioB',16]]) {
    for (let id=1; id<=count; id++) {
      const instance = String(id).padStart(2, '0') + '@' + device
      jobs[1].stdout.write(txRow(instance))
      jobs[2].stdout.write(zone(instance,id,device+'.local.'))
    }
  }
  assert.equal(jobs.length, 6)
  for (const [i,host] of ['desk.local.','rioa.local.','riob.local.'].entries()) {
    assert.deepEqual(jobs[i+3].args, ['-i', 'en7', '-G', 'v4', host])
    jobs[i+3].stdout.write(hostRow(host,'169.254.10.'+(i+1)))
  }
  jobs[0].stdout.write(row())
  jobs[6].stdout.write(media + '\n')
  const [multicast, ...rows] = await pending
  assert.deepEqual(multicast, flow)
  assert.equal(rows.length, 64)
  assert.equal(rows.some(t=>t.disabled), false)
  assert.deepEqual(rows[31], {kind:'unicast',address,device:'Desk',name:'32',source:'169.254.10.1',port:4455,
    channel:32,channels:32,sampleRate:48000,bits:24,fpp:[8,2],dbcp:4100,dbcp1:4608})
  assert.equal(rows[32].source,'169.254.10.2')
  assert.equal(rows[63].source,'169.254.10.3')
  assert.equal(rows[63].channels,16)
  assert(jobs.every(j=>j.killed))
})

test('a large network is listed whatever the reply order, and a known source is looked up alone', async () => {
  const names = Array.from({ length: 22 }, (_, i) => 'Unit' + i)
  const play = (jobs, order) => {
    for (const device of order) { jobs[1].stdout.write(txRow('01@' + device)); jobs[2].stdout.write(zone('01@' + device, 1, device + '.local.')) }
    for (const job of jobs.filter(j => j.args.includes('-G'))) job.stdout.write(hostRow(job.args.at(-1), '169.254.10.' + (1 + names.findIndex(n => n.toLowerCase() + '.local.' === job.args.at(-1)))))
  }
  for (const order of [names, [...names].reverse()]) {
    const { scan, jobs } = rig()
    const pending = scan(address)
    play(jobs, order)
    const rows = await pending
    assert.equal(rows.filter(r => !r.disabled).length, 22)
    assert.equal(rows.limited, undefined)
  }
  const { scan, jobs } = rig()
  const pending = scan(address, false, ['Unit21'])
  play(jobs, names)
  assert.equal(jobs.filter(j => j.args.includes('-G')).length, 1)
  assert.deepEqual((await pending).map(r => [r.device, r.source]), [['Unit21', '169.254.10.22']])

  const huge = rig(), many = huge.scan(address)
  play(huge.jobs, Array.from({ length: 65 }, (_, i) => 'Big' + i))
  assert.equal((await many).limited, true)
})

test('Dante TX resolves named aliases by TXT id and never guesses a source, channel or unsupported format', async () => {
  const { scan, jobs } = rig()
  const pending = scan(address)
  jobs[2].stdout.write(zone('Left Mix@Desk',7) + zone('07@Desk',7) + zone('08@Desk',8,'stage.local.','8,0') +
    zone('09@Desk',9,'foreign.example.') + zone('10@Desk',10,'rack.local.') + zone('11@Desk',11))
  jobs[1].stdout.write(['Left Mix','07','08','09','10','11','12'].map(n=>txRow(n+'@Desk')).join('') + txRow('11@Desk','Rmv'))
  assert.equal(jobs.length,5)
  jobs[3].stdout.write(hostRow('stage.local.','169.254.1.1') + hostRow('stage.local.','169.254.1.2') +
    hostRow('stage.local.','169.254.1.2','Rmv') + hostRow('another.local.','169.254.1.3'))
  jobs[4].stdout.write(hostRow('rack.local.','169.254.5.1') + hostRow('rack.local.','169.254.5.2'))
  const results = await pending
  assert.equal(results.length,5)
  assert.equal(results[0].name,'Left Mix')
  assert.equal(results[0].channel,7)
  assert.equal(results[0].source,'169.254.1.1')
  assert(results.slice(1).every(row=>row.disabled && row.reason))
  assert.equal(results.at(-1).channel,undefined)
})

test('Dante transmitter IP resolves only via the local SRV host, with unsupported ports disabled', async () => {
  const { scan, jobs } = rig()
  const pending = scan(address)
  jobs[1].stdout.write(txRow('L@Desk') + txRow('R@Desk'))
  jobs[2].stdout.write(zone('L@Desk',7) + zone('R@Desk',8).replace('4455','9000'))
  jobs[3].stdout.write(hostRow('stage.local.','169.254.10.8'))
  jobs[0].stdout.write(row())
  jobs[4].stdout.write('12:00:00.001 House can be reached at stage.local.:4440 (interface 13)\n' + media + '\n')
  const [mix,left,right] = await pending
  assert.deepEqual(mix, { ...flow, source:'169.254.10.8' })
  assert.equal(left.channels,8)
  assert.equal(left.channel,7)
  assert.equal(right.disabled,true)
  assert.equal(jobs.length,5)
})
test('BUG-054: macOS is told about every Dante service the scan asks for', async () => {
  const { readFileSync } = await import('node:fs')
  const asked = new Set(readFileSync('electron/danteDiscovery.cjs', 'utf8').match(/_netaudio-\w+\._udp/g))
  const listed = JSON.parse(readFileSync('package.json', 'utf8')).build.mac.extendInfo.NSBonjourServices
  assert.deepEqual([...asked].filter(name => !listed.includes(name)), [])
})
