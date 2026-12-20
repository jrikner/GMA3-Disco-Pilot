import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {ownershipLua} from '../src/ma3/ownership.js'
import {macroSource,removalLua} from '../src/ma3/uninstall.js'
import {luaChunks} from '../src/ma3/deskRequest.js'
for(const entry of ['app','macro']) test(entry+' removes multiple builds and itself, retains external references, late changes and replacement handles',()=>{
  const install=macroSource('abc','demo')
  const chunks=luaChunks(install,'install')
  const lua=`
  local vars={} local objects={}
  function SetVar(v,k,x) v[k]=x end function GetVar(v,k) return v[k] end function DelVar(v,k) v[k]=nil end
  function GlobalVars() return vars end function HandleToStr(o) return tostring(o) end
  local pool={No=1,Macros={MaxCount=function() return 500 end}}
  function DataPool() return pool end function SelectionCount() return 0 end
  function Programmer() return {Parent=function() return {Name='Normal'} end} end
  function Root() return {ManetSocket={Showfile='demo'}} end
  function Printf() end function MessageBox() end function Confirm() return true end
  function GetObject(addr) return objects[addr] end function IsObjectValid(o) return o~=nil end
  local function make(addr)
    local kids={}
    local o={Name=addr}
    function o:PropertyCount() return 2 end
    function o:PropertyName(i) return i==0 and 'Name' or 'Command' end
    function o:GetClass() return 'Object' end function o:HasActivePlayback() return false end
    function o:Get(k) return self[k] end function o:Set(k,v) self[k]=v end
    function o:Children() return kids end function o:Append(k) local c=make(k) table.insert(kids,c) return c end
    function o:GetReferences() return self.refs or {} end function o:HasReferences() return self.refs~=nil end
    objects[addr]=o return o
  end
  function Cmd(c)
    local verb,addr=c:match('^(%w+) (.-) /NoConfirmation')
    if verb=='Store' then make(addr) elseif verb=='Delete' then objects[addr]=nil else error(c) end return 'OK'
  end
  ${chunks.map(c=>c.slice(5,-1)).join('\n')}
  ${ownershipLua}
  local macro=objects['Macro 500']
  function invoke()
  ${entry==='app'?removalLua+' return uninstall(false)':"for _,line in ipairs(macro:Children()) do assert(load(line.Command:sub(6,-2)))() end"}
  end
  for i=1,6 do make('Sequence '..i) assert(DPRegister('Sequence',i,'build'..i)) end
  local speed={make('Master 3.1'),make('Master 3.2')}
  function ShowData() return {Masters={Speed=speed}} end
  speed[2].Name='DP Beat' assert(DPRegister('Speed',2,'aaa',nil,'Speed2'))
  make('Layout 9') assert(DPRegister('Layout',9,'abc'))
  objects['Sequence 2'].refs={true} objects['Sequence 3'].Name='user'
  local old=objects['Sequence 4'] make('Sequence 4')
  invoke()
  assert(speed[2].Name=='Speed2')
  assert(objects['Master 3.1'] and objects['Macro 500'] and not objects['Layout 9'])
  assert(not objects['Sequence 1'] and objects['Sequence 2'] and objects['Sequence 3'] and objects['Sequence 4'] and not objects['Sequence 5'])
  objects['Sequence 2'].refs=nil objects['Sequence 3'].Name='Sequence 3' objects['Sequence 4']=old
  invoke()
  assert(not objects['Macro 500'] and not objects['Sequence 2'] and objects['Master 3.1'])
  `
  const result=spawnSync('lua',['-'],{input:lua,encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
})
