import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { buildShowPlan, parseScriptText, scriptToText } from '../src/ma3/showPlan.js'
import { BUILD_PART_MAX } from '../src/ma3/buildParts.js'
import { generateLuaPlugin } from '../src/ma3/luaExport.js'

const groups = n => Array.from({ length: n }, (_, i) => ({ maGroupName: 'Group ' + (i + 1), attributes: { pt: true, rgb: true } }))
const commandsOf = session => parseScriptText(scriptToText(buildShowPlan(session).script))

// Runs the exported plugin as grandMA3 does, in a coroutine, and records each Preview block.
function run(lua, interfere = '') {
  const result = spawnSync('lua', ['-'], { encoding: 'utf8', maxBuffer: 1e8, input: `
    env='Normal' showfile='show' blocks={} rests=0 bad=0
    function Programmer() return {Parent=function() return {Name=env} end} end
    local empty=setmetatable({},{__index=function() return nil end})
    local mats={MaxCount=function() return 10000 end}
    pool={Sequences={},MAtricks=mats,PresetPools={{},{},{},{},[21]={}}}
    function DataPool() return pool end
    function Root() return {ManetSocket={Showfile=showfile}} end
    function ShowData() return {Masters={Speed=setmetatable({},{__index=function(_,n) return {Name='Speed '..n,GetReferences=function() return {} end,GetFader=function() return 50 end} end})}} end
    function ObjectList() return {} end
    function Printf(s) print(s) end
    function Cmd(c)
      if c=='Preview On' then env='Preview' blocks[#blocks+1]=0 end
      if env~='Preview' then bad=bad+1 end
      blocks[#blocks]=(blocks[#blocks] or 0)+1
      if c=='Preview Off' then env='Normal' end
      return 'OK'
    end
    local main=(function() ${lua} end)()
    local co=coroutine.create(main)
    while true do
      local ok,wait=coroutine.resume(co)
      assert(ok,wait)
      if coroutine.status(co)=='dead' then break end
      rests=rests+1 assert(wait>=1 and env=='Normal')
      ${interfere}
    end
    print('BLOCKS '..table.concat(blocks,',')..' RESTS '..rests..' BAD '..bad..' ENV '..env)` })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}

test('a large export runs in the same bounded Preview blocks as the app, resting between them', () => {
  const commands = commandsOf({ fixtureGroups: groups(4), show: { library: 'full' } })
  assert.ok(commands.length > BUILD_PART_MAX)
  const lua = generateLuaPlugin(commands)
  const out = run(lua)
  const blocks = out.match(/BLOCKS ([\d,]+)/)[1].split(',').map(Number)
  assert.ok(blocks.length > 1)
  assert.ok(Math.max(...blocks) <= BUILD_PART_MAX, String(blocks))
  assert.match(out, new RegExp(`RESTS ${blocks.length - 1} BAD 0 ENV Normal`))
  // The operator enters Preview, or loads another show, between two parts: stop, and leave Preview alone.
  const preview = run(lua, `env='Preview'`)
  assert.match(preview, /stopped.*Preview was entered/)
  assert.match(preview, /ENV Preview/)
  assert.match(run(lua, `showfile='other'`), /stopped.*show changed/)
})
