import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { recipeFixture } from './e2e/recipeFixture.mjs'
import { buildRecipePlan } from '../src/ma3/showPlan.js'
import { verificationTargets } from '../src/ma3/programGuard.js'
import { recipeProblem } from '../src/ma3/recipePolicy.js'
import { allocateBuild } from '../src/ma3/allocateBuild.js'
import { recordReceipt, replacementCandidates, reserveSlots } from '../src/ma3/buildInventory.js'
import { afterReplacement, allocateReviewed, confirmReplacements, replacementLua } from '../src/ma3/replaceBuild.js'
import { ownershipLua } from '../src/ma3/ownership.js'
import { luaChunks } from '../src/ma3/deskRequest.js'
import { readerSource } from '../src/ma3/reader.js'

function scenario() {
  const session = { fixtureGroups:[{id:'ma-1',maGroupName:'West',attributes:{dimmer:true,rgb:true,pt:true}}],
    show:{seqStart:917, library:'compact', positionPreset:'2.1'} }
  const endpoint = '127.0.0.1:8000'
  const {dump,storage:data} = recipeFixture(session,'Studio',endpoint)
  dump.poolNo = 1
  dump.speed.push(...[3,4].map(no=>({no,name:'Speed'+no,refs:0,fader:50})))
  const targets = verificationTargets(buildRecipePlan(session))
  const storage = { getItem:key=>data[key], setItem:(key,value)=>data[key]=value }
  const passed = [...targets.sequences.map(x=>'seq:'+x.no),...targets.presets.map(x=>'def:Preset '+x.no),...targets.matricks.map(x=>'def:MAtricks '+x.no)]
  recordReceipt(storage,{...session.buildInventory,passed})
  const choices = () => replacementCandidates(storage,endpoint,dump,targets)
  return {session,endpoint,storage,dump,targets,choices}
}

test('exact addresses stop at occupied slots and keep independent starts and gaps through a recheck',()=>{
  const {session,dump} = scenario()
  const show = session.show
  show.exactSlots=true
  assert.throws(()=>allocateBuild(session,dump),/Sequence 917 already holds "DP Colour"/)
  Object.assign(show,{seqStart:960,sequenceSlots:{base:965},matricksStart:970,presetStarts:{1:960,2:980,4:955}})
  const plan=buildRecipePlan(session)
  assert.equal(recipeProblem(plan),'')
  assert.deepEqual(Object.values(plan.matricks),[970,971,972,973])
  assert.equal(plan.sequences.position,966)
  const result=allocateBuild(session,dump)
  assert.equal(result.changes.sequenceSlots.base,965)
  for(const [pool,n] of Object.entries(show.presetStarts)) assert.equal(result.changes.presetStarts[pool],n)
  assert.deepEqual(allocateBuild({...session,show:{...show,...result.changes}},dump).targets,result.targets)
  assert.throws(()=>allocateBuild(session,{...dump,mat:[...dump.mat,{no:971,name:'Other'}]}),/MAtricks 971 already holds "Other"/)
  assert.throws(()=>allocateBuild(session,{...dump,presets:[...dump.presets,{pool:1,no:964,name:'Keep me'}]}),/Preset 1.964 already holds "Keep me"/)
  show.presetStarts[1]=9999
  assert.equal(buildRecipePlan(session).script.length,0)
})

test('verified choices are per address, require a completed checkpoint and never include masters or user inputs',()=>{
  const {storage,endpoint,dump,targets,choices,session}=scenario()
  const rows=choices()
  assert.equal(rows.length,targets.sequences.length+targets.matricks.length+targets.presets.length)
  assert.ok(rows.every(r=>r.type!=='Speed' && r.no!=='2.1'))
  const selected=[rows[0]]
  const {targets:next,replacements}=allocateReviewed(session,dump,selected)
  assert.deepEqual(replacements,selected)
  assert.equal(next.sequences[0].no,917)
  assert.ok(next.sequences[1].no>targets.sequences.at(-1).no)
  assert.equal(afterReplacement(dump,selected).seq.length,dump.seq.length-1)
  confirmReplacements(storage,endpoint,dump,next,selected)
  assert.throws(()=>confirmReplacements(storage,endpoint,dump,next,[...selected,...selected]))
  dump.seq[0].recipe[0].parts[0].command='Edit'
  assert.equal(choices().some(r=>r.key===selected[0].key),false)
  assert.throws(()=>confirmReplacements(storage,endpoint,dump,next,selected))
  dump.seq[0].recipe[0].parts[0].command=''
  dump.mat[0].content='0000000000000000'
  assert.equal(choices().filter(r=>r.kind==='matricks').length,targets.matricks.length-1)
  reserveSlots(storage,'newer',endpoint,dump.show,targets)
  assert.deepEqual(choices(),[])
})

test('an unchecked member moves its preset block and retains the old slots',()=>{
  const {session,dump,choices}=scenario()
  const picked=choices().filter(r=>r.kind==='presets' && r.no.startsWith('1.')).slice(0,2)
  assert.equal(picked.length,2)
  const proposal=allocateReviewed(session,dump,picked)
  assert.deepEqual(proposal.replacements,[])
  assert.deepEqual(proposal.targets,allocateBuild(session,dump).targets)
})

test('Build limits the detailed cue walk to its targets and retains other occupied names',()=>{
  const source=readerSource({sequenceDetails:[917,920]})
  assert.match(source,/local detailed=\{\[917\]=true,\[920\]=true\}/)
  assert.match(source,/if not detailed\[i\] then push\(seq,\{no=i,name=s.Name\}\) else/)
  assert.match(source,/entry.recipe=recipeEvidence\(s\)/)
  assert.throws(()=>readerSource({sequenceDetails:['1'] }))
  execFileSync('lua',['-'],{input:'assert(load([====['+source+']====]))'})
})

test('desk-side review and replacement require unchanged receipts, handles, contents, independent references and stopped playback',()=>{
  const identity={show:'Studio',poolNo:1,user:'Operator',profile:'Setup'}
  const row=(type,no)=>({type,no,id:'token',content:'1234567890abcdef'})
  const rows=[row('MAtricks',920),row('Sequence',917),row('Preset','1.917')]
  assert.throws(()=>replacementLua(identity,[row('Speed',1)],false))
  assert.throws(()=>replacementLua(identity,[row('Sequence','1 Thru 10')],false))
  const script=preview=>replacementLua(identity,rows,preview).replaceAll('1234567890abcdef','__HASH__')
  for (const preview of [true,false]) luaChunks(script(preview),'test')
  // Substitute real content hashes from the simulated desk for each selected object.
  const lua=`
    local vars,objects,deletes={},{},{}
    local pool={No=1}
    function DataPool() return pool end function GlobalVars() return vars end
    function CurrentUser() return {Name='Operator'} end function CurrentProfile() return {Name='Setup'} end
    function Root() return {ManetSocket={Showfile='Studio'}} end function SelectionCount() return 0 end
    function Programmer() return {Parent=function() return {Name='Normal'} end} end
    function GetVar(t,k) return t[k] end function SetVar(t,k,x) t[k]=x end function DelVar(t,k) t[k]=nil end
    function IsObjectValid(o) return o~=nil end function HandleToStr(o) return tostring(o) end
    function GetObject(addr) return objects[addr] end
    function GetPresetData() return { count=1 } end
    function Cmd(c)
      local addr=assert(c:match('^Delete (.-) /NoConfirmation$'))
      table.insert(deletes,addr)
      local old=objects[addr]
      for _,o in pairs(objects) do if o.refs and o.refs[1]==old then o.refs=nil end end
      objects[addr]=nil
      return 'OK'
    end
    ${ownershipLua}
    local function make(kind,n)
      local addr=kind..' '..n
      local o={Name=addr}
      function o:GetClass() return kind end function o:PropertyCount() return 1 end
      function o:PropertyName() return 'Name' end function o:Get(k) return self[k] end
      function o:Children() return {} end function o:GetReferences() return self.refs or {} end
      function o:HasReferences() return self.refs~=nil end function o:HasActivePlayback() return self.playing==true end
      objects[addr]=o
      return o
    end
    local seq=make('Sequence',917) local mat=make('MAtricks',920) local pre=make('Preset','1.917')
    local other=make('Sequence',918)
    assert(DPRegister('Sequence',917,'token')) assert(DPRegister('MAtricks',920,'token')) assert(DPRegister('Preset','1.917','token'))
    local function compile(source)
      local hashes={content(mat),content(seq),content(pre)}
      return assert(load((source:gsub('__HASH__',function() return table.remove(hashes,1) end))))
    end
    local review=compile([====[${script(true)}]====])
    local send=compile([====[${script(false)}]====])
    mat.refs={seq} pre.refs={seq}
    assert(review()=='Reviewed 3' and #deletes==0)
    seq.playing=true assert(not pcall(send)) seq.playing=false
    seq.refs={other} assert(not pcall(send)) seq.refs=nil
    mat.refs={other} assert(not pcall(send)) mat.refs={seq}
    pre.Name='Edited' assert(not pcall(send)) pre.Name='Preset 1.917'
    make('Sequence',917) assert(not pcall(send)) objects['Sequence 917']=seq
    pool.No=2 assert(not pcall(send)) pool.No=1
    assert(#deletes==0)
    assert(send()=='Cleared 3')
    assert(table.concat(deletes,',')=='Sequence 917,Preset 1.917,MAtricks 920')
    assert(not pcall(send) and #deletes==3 and objects['Sequence 918']==other)
    assert(index()=='')
  `
  execFileSync('lua',['-'],{input:lua})
})
