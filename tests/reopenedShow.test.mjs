import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { ownershipLua } from '../src/ma3/ownership.js'
import { playbackProof } from '../src/ma3/deskExpiry.js'

// A desk whose handle numbers change when the show is reopened.
const desk = `
  vars={} objects={} generation=1
  function SetVar(v,k,x) v[k]=x end function GetVar(v,k) return v[k] end function DelVar(v,k) v[k]=nil end
  function GlobalVars() return vars end function HandleToStr(o) return 'H'..generation..tostring(o) end
  pool={No=1,Sequences={}} function DataPool() return pool end function SelectionCount() return 0 end
  function Programmer() return {Parent=function() return {Name='Normal'} end} end
  function Root() return {ManetSocket={Showfile='demo'}} end
  function GetObject(a) return objects[a] end function IsObjectValid(o) return o~=nil end
  function Cmd(c) objects[c:match('Delete (.-) /')]=nil return 'OK' end
  function make(n,name) local o={Name=name,PropertyCount=function() return 1 end,PropertyName=function() return 'Name' end,GetClass=function() return 'Sequence' end,
    Get=function(self,k) return self[k] end,Children=function() return {} end,HasActivePlayback=function() return false end,GetReferences=function() return {} end,HasReferences=function() return false end}
    objects['Sequence '..n]=o pool.Sequences[n]=o return o end
`
const run = body => {
  const r = spawnSync('lua', ['-'], { input: desk + body, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
}

test('receipts survive a reopened show with new handles; edits and in-session replacements are still refused', () => {
  const proof = digest => playbackProof({ id: 'build1', targets: { sequences: [{ no: 901, content: digest }], speedMasters: [] } }, { sequences: { base: 901 } })
  run(`
    make(901,'DP Base')
    do ${ownershipLua} assert(DPRegister('Sequence',901,'build1')) digest=content(objects['Sequence 901']) end
    local function arm() local targets,masters,digests={[901]=pool.Sequences[901]},{},{} ${proof('DIGEST').replaceAll("'DIGEST'", 'digest')} end
    arm()
    make(901,'DP Base') assert(not pcall(arm),'replaced in this session')
    do ${ownershipLua} assert(not DPRemove('Sequence',901,'build1')) end
    generation=2 DPReceipts=nil
    arm()
    objects['Sequence 901'].Name='Edited' assert(not pcall(arm),'edited')
    do ${ownershipLua} assert(not DPRemove('Sequence',901,'build1')) end
    objects['Sequence 901'].Name='DP Base'
    do ${ownershipLua} assert(not DPRemove('Sequence',901,'other')) assert(DPRemove('Sequence',901,'build1')) end
    assert(not objects['Sequence 901'])`)
})
