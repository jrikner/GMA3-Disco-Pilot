import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { deskRequest } from '../src/ma3/deskRequest.js'
import * as client from '../src/osc/client.js'

// Collect the real packets of one request, then run them on a desk with a clock.
async function packets(source, options) {
  const sent = []
  globalThis.window = { electronAPI: { oscConnect: async () => ({ success: true, peer: '127.0.0.1', replyHost: '127.0.0.1', localAddresses: [] }),
    oscStartReceive: async () => ({ success: true }), onOscReceived: () => () => {}, oscSend: async ({ args }) => { sent.push(args[0]); return { success: true } } } }
  await client.connect({ host: '127.0.0.1', port: 8000 })
  await assert.rejects(deskRequest(source, { ...options, timeoutMs: 5 }))
  delete globalThis.window
  return sent.map(c => c.slice(5, -1)).join('\n')
}
const run = code => {
  const r = spawnSync('lua', ['-'], { encoding: 'utf8', input: `
    now=0 timers={} replies={} longest=0
    package.preload.socket=function() return {gettime=function() return now end,udp=function() return {sendto=function(_,p) replies[#replies+1]=p end,close=function() end} end} end
    function Timer(f,d) timers[#timers+1]=f end
    ${code}
    local from=now
    while #timers>0 do longest=math.max(longest,now-from) from=now table.remove(timers,1)() end
    longest=math.max(longest,now-from)
    print(#replies,replies[1]:match('true') or replies[1]:match('false'),string.format('%.3f',longest),replies[1]:gsub('%z',' ')) ` })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout
}

test('a long desk request is spread over timers and still answers once, with its result or its error', async () => {
  const work = `local n=0 for i=1,500 do now=now+0.002 rest() n=n+1 end`
  const good = run(await packets(`${work} return 'did '..n`, { sliced: true }))
  assert.match(good, /^1\ttrue\t0\.02\d/)
  assert.match(good, /did 500/)
  assert.match(run(await packets(`${work} assert(false,'not yours')`, { sliced: true })), /^1\tfalse\t0\.02\d.*not yours/)
})
