import { supplyEvidence } from './fixtures/recipeConsole.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { checkTargets, sendChecked } from '../src/ma3/clobber.js'
import { captureInventory, inventoryProblems, inventoryRemoval } from '../src/ma3/buildInventory.js'
import { readerSource } from '../src/ma3/reader.js'
import { generateLuaPlugin } from '../src/ma3/luaExport.js'

const endpoint = 'desk:8000'
const targets = { sequences: [{ no: 901, label: 'DP Colour' }], speedMasters: [], presets: [{ no: '4.901', label: 'DP RGB 11/41/100 mix' }] }
const dump = {
  show: 'A', preview: false, seqRange: [901, 1200], seqUsed: [901, 951],
  seq: [901, 951].map(no => ({ no, name: 'DP Colour', cues: 1, mats: 0, lines: 1 })),
  presetPools: [2, 4], presets: [{ pool: 4, no: 901, name: 'DP RGB 11/41/100 mix', d: 1, users: [901] }],
}
supplyEvidence(dump,targets)
const inventory = captureInventory('a', endpoint, dump, targets)
const removal = read => inventoryRemoval(inventory, endpoint, read)

test('a later recipe outside the build cannot lose its shared preset during removal or overwrite', async () => {
  const commands = removal(dump)
  assert.ok(commands.includes('Delete Preset 4.901 /NoConfirmation'))
  assert.equal(checkTargets(dump, targets).status, 'failed')
  for (const users of [[901, 951], [951], [0], ['901'], undefined, null, {}, [901, 901]]) {
    const changed = { ...dump, presets: [{ ...dump.presets[0], users }] }
    assert.notEqual(checkTargets(changed, targets).status, 'passed', JSON.stringify(users))
    assert.deepEqual(removal(changed), [])
    const writes = []
    const result = await sendChecked(commands, {
      readConsole: async () => ({ success: true, dump: changed }),
      allowedRemoval: removal,
      run: async list => { writes.push(...list); return { success: true, sent: list.length } },
    })
    assert.equal(result.success, false)
    assert.deepEqual(writes, [])
  }
  assert.deepEqual(removal({ ...dump, seq: dump.seq.slice(1), seqUsed: [951] }), [], 'stale reference to a missing owner')
  assert.deepEqual(removal({ ...dump, presets: [{ ...dump.presets[0], users: [] }] }), commands)
})

test('mapped colours and positions need a unique operator preset, including legacy setup verification', () => {
  for (const [pool, key, label] of [[4, 'color', 'DP RGB 11/41/100 mix#2'], [2, 'pos', 'DP Full']]) {
    const ref = pool + '.901'
    const mapped = { sequences: [], speedMasters: [], presetRefs: [ref] }
    const original = { ...dump, presets: [], [key]: [{ no: 901, name: 'Operator' }] }
    const user = captureInventory('b', endpoint, original, mapped)
    assert.equal(checkTargets(original, mapped).status, 'passed')
    assert.deepEqual(inventoryProblems(user, endpoint, original, mapped), [])
    const generated = { ...original, [key]: [{ no: 901, name: label }] }
    const legacy = { ...user, presetRefs: { [ref]: JSON.stringify([label, null, null, null, null]) } }
    assert.notEqual(checkTargets(generated, mapped).status, 'passed')
    assert.ok(inventoryProblems(legacy, endpoint, generated, mapped).length)
    assert.throws(() => captureInventory('b', endpoint, generated, mapped))
    assert.notEqual(checkTargets({ ...original, [key]: [...original[key], ...original[key]] }, mapped).status, 'passed')
  }
})

const hasLua = (() => { try { execFileSync('lua', ['-v']); return true } catch { return false } })()
const lua = input => execFileSync('lua', ['-'], { input, encoding: 'utf8' })
const desk = `
local function empty() return {} end
local function seq(n)
  return {No=n, Name='DP Colour', GetClass=function() return 'Sequence' end, Children=empty}
end
local a, b, foreign = seq(901), seq(951), seq(901)
local part = {GetClass=function() return 'Recipe' end, Parent=function() return a end}
local pool = {Sequences={[901]=a, [951]=b}, Groups={Children=empty},
  PresetPools={[1]={}, [2]={Children=empty}, [4]={Children=empty}, [21]={}}}
function DataPool() return pool end
function ShowData() return {Masters={Speed={}}} end
function Root() return {ManetSocket={Showfile='test'}} end
function Version() return 'test' end
local mode = 'Normal'
function Programmer() return {Parent=function() return {Name=mode} end} end
local function add(n, refs)
  pool.PresetPools[4][n]={Name='DP RGB 11/41/100 mix',GetReferences=refs}
end
`

test('Lua reader distinguishes nil, empty, own, shared, foreign-pool and unreadable references over chunked OSC', { skip: !hasLua }, async () => {
  const { buildReaderCommands } = await import('../src/ma3/reader.js')
  const { createAssembler } = await import('../src/ma3/importShow.js')
  const commands = buildReaderCommands({ host: '127.0.0.1', token: 'abc' })
  assert.ok(commands.every(c => c.length <= 1500))
  const payloads = commands.slice(1, -1).map(c => c.match(/\[==\[(.*)\]==\]/)[1])
  assert.ok(payloads.every(text => text.length <= 900))
  assert.equal(payloads.join(''), readerSource())
  const output = lua(desk + `
    add(901,function() return nil end)
    add(902,empty)
    add(903,function() return {part, a} end)
    add(904,function() return {b, part} end)
    add(905,function() return {foreign} end)
    add(906,function() error('unreadable') end)
    add(907,nil)
    add(908,function() return {false} end)
    add(909,function() return 'unreadable' end)
    for i=910,940 do add(i,empty) end
    local ticks=0 function Timer(f,dt) if dt>1 then return end slices=(slices or 0)+1 f() end
package.loaded.socket={gettime=function() ticks=ticks+0.03 return ticks end,udp=function() return {
      sendto=function(_,packet)
        local i,n,body=string.unpack('>i4i4z',packet,25)
        print(i,n,body)
      end,
      close=function() end
    } end}
    ${commands.map(c => c.slice(5, -1)).join('\n')}
  `)
  const packets = output.trimEnd().split('\n')
  assert.ok(packets.length > 1)
  const assembler = createAssembler('abc')
  let result
  for (const packet of packets.reverse()) {
    const [i, n, payload] = packet.split('\t')
    assert.ok(payload.length <= 1200)
    result = assembler.add(['abc', Number(i), Number(n), payload])
  }
  assert.equal(result.done, true, result.error)
  assert.deepEqual(result.dump.presets.slice(0, 9).map(p => p.users),
    [[], [], [901], [901, 951], undefined, undefined, undefined, undefined, undefined])
})

test('exported Lua blocks a shared or unknown overwrite and accepts an ordinary mapped colour', { skip: !hasLua }, () => {
  const script = ['Preview On', 'Store Preset 4.901 /Global /NoConfirmation',
    'Label Preset 4.901 "DP RGB 11/41/100 mix"', 'At Preset 4.3', 'Store Sequence 901 Cue 1',
    'Label Sequence 901 "DP Colour"', 'Preview Off']
  const plugin = generateLuaPlugin(script)
  const output = lua(desk + `
    local function runBuild()
      ${plugin}
    end
    local build = runBuild()
    function Printf() end
    local count
    function Cmd(line)
      count=count+1
      if line=='Preview On' then mode='Preview' elseif line=='Preview Off' then mode='Normal' end
      return 'OK'
    end
    local function run(refs, name)
      count=0
      pool.PresetPools[4][3]={Name=name or 'Operator'}
      add(901,refs)
      build()
      print(count)
    end
    run(function() return nil end)
    run(function() return {part} end)
    run(function() return {part,b} end)
    run(function() return {foreign} end)
    run(nil)
    run(function() error('unreadable') end)
    pool.Sequences[901]=nil
    run(empty,'DP RGB 11/41/100 mix#2')
    pool.PresetPools[4][901]=nil
    pool.PresetPools[4][3]={Name='Operator'}
    count=0
    build()
    print(count)
  `)
  assert.deepEqual(output.trim().split('\n').map(Number), [0, 0, 0, 0, 0, 0, 0, script.length])
})

test('swapped packets are harmless, a lost one is reported and nothing stays behind', { skip: !hasLua }, async () => {
  const { buildReaderCommands, READER_INCOMPLETE } = await import('../src/ma3/reader.js')
  const [head, ...rest] = buildReaderCommands({ host: '127.0.0.1', token: 'one' })
  const run = commands => lua(desk + `
    add(901,empty)
    local ticks=0 local late={} function Timer(f,dt) if dt>1 then late[rawlen(late)+1]=f else f() end end
    package.loaded.socket={gettime=function() ticks=ticks+0.001 return ticks end,udp=function() return {
      sendto=function(_,packet) print(packet:find('${READER_INCOMPLETE}',1,true) and 'incomplete' or 'data') end, close=function() end } end}
    ${commands.map(c => c.slice(5, -1)).join('\n')}
    for _,f in ipairs(late) do f() end
    assert(DP_SRC_one==nil)
  `).trim().split('\n').at(-1) || 'nothing'
  assert.equal(run([head, rest[1], rest[0], ...rest.slice(2)]), 'data')
  assert.equal(run([head, rest[0], ...rest.slice(2)]), 'incomplete')
  assert.equal(run([head, ...rest.slice(0, -1)]), 'nothing')
})

test('the reader stays on the desk for the next read, is one packet then, and says so when it is gone', { skip: !hasLua }, async () => {
  const { buildReaderCommands, READER_MISSING } = await import('../src/ma3/reader.js')
  const first = buildReaderCommands({ host: '127.0.0.1', token: 'one', keepAs: 'r1' })
  const next = buildReaderCommands({ host: '127.0.0.1', token: 'two', keepAs: 'r1', installed: true })
  assert.equal(next.length, 1)
  assert.ok(next[0].length <= 1200, String(next[0].length))
  assert.ok(!/["\\]|--/.test(next[0].slice(5, -1)))
  const run = commands => commands.map(c => c.slice(5, -1)).join('\n')
  const out = lua(desk + `
    add(901,empty)
    local ticks=0 local late={} function Timer(f,dt) if dt>1 then late[rawlen(late)+1]=f else f() end end
    package.loaded.socket={gettime=function() ticks=ticks+0.001 return ticks end,udp=function() return {
      sendto=function(_,packet) local token,i,n,body=string.unpack('>zxxi4i4z',packet,21) print(packet:match('one') or packet:match('two'),packet:find('${READER_MISSING}',1,true) and 'missing' or 'data') end,
      close=function() end } end}
    ${run(first)}
    print('---')
    ${run(next)}
    print('---')
    local real=os.time os.time=function() return real()+700 end
    for _,f in ipairs(late) do f() end assert(DPReader==nil)
    ${run(next)}
  `).trim().split('---').map(part => [...new Set(part.trim().split('\n'))])
  assert.deepEqual(out, [['one\tdata'], ['two\tdata'], ['two\tmissing']])
})
