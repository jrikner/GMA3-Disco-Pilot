import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readerSource,contentLua} from '../src/ma3/reader.js'
import {evidenceProblem} from '../src/ma3/recipeEvidence.js'

// Simulate the 2.5.1.1 schema from the read-only probes. Run actual reader,
// including OSC framing and serialisation, with no socket implementation.
const lua=String.raw`
Enums={Roles={Display=1}}
local native=tostring
function tostring(v) if type(v)=='function' then return 'stub' end return native(v) end
local function obj(class, props, children)
  props.GetClass=function() return class end
  props.Get=function(self,key) return self[key] end
  props.Children=function() return children or {} end
  props.PropertyCount=function() return 3 end
  props.PropertyName=function(self,i) return ({'INDEX','MEMORYFOOTPRINT','NAME'})[i+1] end
  return props
end
local ty={Name='Head'}
local parent=obj('Fixture',{FID=8,FixtureType=ty,Parent=function() return nil end})
local sf=obj('Fixture',{FID=77,FixtureType=ty,Parent=function() return parent end})
function GetSubfixture(i) assert(i==9) return sf end
function GetUIChannels(f) return {5,6} end
function GetUIChannel(i) return {sf_index=9} end
function GetAttributeByUIChannel(i) return {Name=i==5 and 'ColorRGB_R' or 'ColorRGB_B'} end
local group=obj('Group',{No=2,Name='Key',SelectionData={{sf_index=9}}})
local colors=obj('Pool',{Index=function() return 4 end},{})
local preset=obj('Preset',{No=10,Name='Test',Parent=function() return colors end,PresetMode='Universal'})
colors[10]=preset
colors.Children=function() return {preset} end
local line=obj('StandardRecipe',{Selection=group,Values=preset,Enabled=true,EmptyLastCooking=false,
  FailedCookedPart='None',SelectionMode='Normal',HasAnyMatricksData=false,OwnDataPresent=false})
for _,a in ipairs({'X','Y','Z'}) do
  line['Fade'..a]=0 line['Delay'..a]=0 line['Phase'..a]=0 line['Speed'..a]=1
end
local part=obj('Part',{Part=0,Command='',Transition='Linear',OwnNonCookedDataPresent=false,IndividualTiming='Default'},{line})
part.Get=function(self,key) return self[key] or '0.00' end
local cue=obj('Cue',{No=2000,TrigTime='0.00',TrigType='Go'},{part})
local off=obj('Part',{Command=''})
local special=obj('Cue',{Index=function() return 1 end},{off})
local seq=obj('Sequence',{No=901,Name='DP Colour',Priority='LTP',Tracking='No',RestartMode='First Cue',OffWhenOverridden='No'},
  {special,obj('Cue',{No=0},{off}),cue})
local pool={Sequences={[901]=seq},Groups=obj('Pool',{[2]=group},{group}),PresetPools={[1]={},[2]=obj('Pool',{}),[4]=colors,[21]={}}}
function DataPool() return pool end
function Version() return '2.5.1.1' end
function Root() return {ManetSocket={Showfile='test'}} end
function Programmer() return {Parent=function() return {Name='Normal'} end} end
local function values()
  return {count=1,{ui_channel_index=5,mask_cooked=511,mask_active_phaser=65,mask_individual=0,{absolute=3.12345678901234,channel_function=0}}}
end
local cooked,source=values(),values()
cooked[1].abs_preset=preset
function GetPresetData(h)
  if h==part then return cooked end
  if h==preset then return source end
  if h==off then return {count=0} end
  error('unexpected handle')
end
local ticks=0 function Timer(f) slices=(slices or 0)+1 f() end
package.loaded.socket={gettime=function() ticks=ticks+0.03 return ticks end,udp=function() return {
  sendto=function(_,packet)
    local i,n,body=string.unpack('>i4i4z',packet,25)
    io.write(body)
  end,close=function() end} end}
`
const hasLua=(()=>{try{execFileSync('lua',['-v']);return true}catch{return false}})()
const run=change=>{
  const code=lua+change+'\nlocal function read(...) '+readerSource()+" end read('127.0.0.1',9124,'abc')"
  return JSON.parse(execFileSync('lua',['-'],{input:code,encoding:'utf8'}))
}
const target={no:901,label:'DP Colour',recipe:[{cue:2,parts:[{part:0,lines:[{group:'Key',preset:'4.10',matricks:0}]}]}]}
test('2.5.1.1 Part and special cue readback checks channel values, trigger, reference and coverage',{skip:!hasLua},()=>{
  const dump=run('')
  const problem=d=>evidenceProblem(target,d.seq[0],d)
  assert.equal(problem(dump),'',JSON.stringify(dump.seq))
  assert.equal(dump.color[0].coverage[0][2],3.12345678901234)
  assert.deepEqual(dump.groups[0].members[0].ancestors,['8'])
  const stable=run('seq.INDEX=8 part.MEMORYFOOTPRINT=99 cooked[1].dict_index=999')
  assert.ok(dump.seq[0].content)
  assert.equal(stable.seq[0].content,dump.seq[0].content)
  for(const change of [
    'line.Enabled=false','line.EmptyLastCooking=true','line.FadeX=0.01','line.Filter=true',
    'cue.TrigType="Follow"','part.CueFade="0.05"','part.CommandDelay="0.05"','part.Preset4Delay="0.02"',
    'part.OwnNonCookedDataPresent=true','off.Command="Go+"','cooked[1].mask_cooked=64',
    'cooked[1][1].absolute=3.12345678901235','cooked[1].abs_preset=nil','cooked[1].ui_channel_index=6',
    'cooked={count=0}','cooked.count=2','source[2]=values()[1] source[2].ui_channel_index=6 source.count=2',
    'seq.Tracking="Yes"','seq.Tracking=nil','seq.OffWhenOverridden="Yes"'
  ]) assert.ok(problem(run(change)),change)
})

test('layout receipts include child appearance links, playback receipts ignore visual state',{skip:!hasLua},()=>{
  execFileSync('lua',['-'],{input:lua+contentLua+`
    local tile=obj('LayoutElement',{APPEARANCE='Appearance 5'})
    tile.PropertyName=function() return 'APPEARANCE' end
    local layout=obj('Layout',{}, {tile})
    local macro=obj('Macro',{}, {tile})
    local a,b=content(layout),content(macro)
    tile.APPEARANCE='Appearance 6'
    assert(content(layout)~=a and content(macro)==b)
  `})
})

test('fixture reader uses MA 2.5 nested selection grid and patch coordinates without visiting any cue', {skip:!hasLua},()=>{
  const code=lua+`
    local visits=0
    seq.Children=function() visits=visits+1 error('expensive read') end
    group.SelectionData[1].grid={x=7,y=4,z=2}
    sf.Parent=function() return obj('Fixtures',{Parent=function() return nil end}) end
    sf.PosX=-4.5 sf.PosY=2.25 sf.PosZ=6
    local function read(...) ${readerSource({fixturesOnly:true})} end
    read('127.0.0.1',9124,'abc')
    assert(visits==0 and DPProgramSnapshot==nil)
  `
  const dump=JSON.parse(execFileSync('lua',['-'],{input:code,encoding:'utf8'}))
  assert.deepEqual(dump.seqUsed,[901])
  assert.deepEqual(dump.seq,[])
  const member=dump.groups[0].members[0]
  assert.deepEqual(member.xyz,[-4.5,2.25,6])
  assert.deepEqual(member.grid,[7,4,2])
  assert.equal(member.gridKnown,true)
})

test('the reader works in slices and refuses a show that changes half way', {skip:!hasLua},()=>{
  const read = change => execFileSync('lua',['-'],{encoding:'utf8',input:lua+change+'\nlocal function read(...) '+readerSource()+" end read('127.0.0.1',9124,'abc') assert(slices and slices>20,slices)"})
  assert.equal(JSON.parse(read('')).show,'test')
  assert.match(read("local n=0 function Timer(f) slices=(slices or 0)+1 n=n+1 if n==21 then Root=function() return {ManetSocket={Showfile='other'}} end end f() end"),/show changed during the read/)
})
