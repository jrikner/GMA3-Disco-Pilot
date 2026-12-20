import { ownershipLua } from './ownership.js'
import { deskRequest,literal } from './deskRequest.js'
import { consoleKey,forgetChecks } from './sendGate.js'
import * as client from '../osc/client.js'
import { pingConsole } from './importShow.js'

export const removalLua = ownershipLua + String.raw`
local function reviewKey()
  local s=index()..'|'..tostring(GetVar(vars,prefix..'Self'))..'|'..HandleToStr(dpPool)
  for a,n,t in index():gmatch('(%a+):([%d%.]+):([%w_%-]+),') do
    local _,k=address(a,n)
    s=s..'|'..tostring(GetVar(vars,k))..'|'..tostring(GetVar(vars,k..'Shared'))
  end
  local h=5381
  for i=1,#s do h=(h*33+s:byte(i))&0xffffffff end
  return prefix..':'..#s..':'..h
end
local function uninstall(preview)
  assert(ctx(),'Leave Preview and clear selection on the dedicated station')
  local self=assert(GetVar(vars,prefix..'Self'),'Uninstaller missing')
  local no,token=self:match('^(%d+):(%w+)$')
  local addr,k=address('Macro',no)
  assert(get(addr) and GetVar(vars,k)==stamp(get(addr),token),'Uninstaller changed')
  local keep={}
  local count=0
  local function drop(kind,n,t)
    local read,ok,msg=pcall(DPRemove,kind,n,t,preview)
    local line=kind..' '..n..' '..tostring(read and msg or ok)
    Printf('%s',line)
    if not read or not ok then table.insert(keep,line)
    elseif msg~='absent' then count=count+1 end
  end
  for _,kind in ipairs({'Layout','Macro','Appearance','Plugin','Sequence','Preset','MAtricks','Speed'}) do
    for a,n,t in index():gmatch('(%a+):([%d%.]+):([%w_%-]+),') do
      if a==kind and not (kind=='Macro' and n==no) then drop(kind,n,t) end
    end
  end
  if #keep==0 then
    drop('Macro',no,token)
    if not preview and #keep==0 then DelVar(vars,prefix..'List') DelVar(vars,prefix..'Self') end
  end
  local summary=count..(preview and ' eligible now' or ' removed')..', '..#keep..' retained. '..table.concat(keep,', ')
  Printf('%s',summary)
  return summary
end
`

// A macro carries its own source in bounded lines. It reconstructs the
// checked function on invocation even after the app or console restarts.
export function macroSource(token,show,identity) {
  if(!/^[a-zA-Z0-9]+$/.test(token)) throw Error('Invalid uninstaller token')
  const owner=identity ? `assert(CurrentUser().Name==${literal(identity.user)} and CurrentProfile().Name==${literal(identity.profile)},'User or profile changed')` : ''
  const script=(removalLua+`
    assert(dpShow==${literal(show)},'Wrong show')
    local reviewed=reviewKey() if Confirm('Uninstall Disco Pilot?',uninstall(true)..' Check again and remove all unused installation objects?') then
      assert(reviewed==reviewKey(),'Installation changed. Review again.') local text=uninstall(false) MessageBox({title='Disco Pilot',message=text,commands={{name='Close',value=1}}})
    end`).trim().replace(/\s*\n\s*/g,' ')
  const pieces=script.match(/.{1,350}/gu)
  const key='DPU'+token
  const lines=[key+'={}',...pieces.map((x,i)=>`${key}[${i+1}]=[====[${x}]====]`),
    `local t=${key} ${key}=nil assert(#t==${pieces.length}) assert(load(table.concat(t)))()`]
  return ownershipLua+`
    assert(ctx() and dpShow==${literal(show)},'Check programmer and show')
    ${owner}
    local self=GetVar(vars,prefix..'Self')
    if self then
      local n,t=self:match('^(%d+):(%w+)$')
      local addr,k=address('Macro',n)
      assert(get(addr) and GetVar(vars,k)==stamp(get(addr),t),'Uninstaller changed')
      return n
    end
    local n=dpPool.Macros:MaxCount()
    while n>0 and get('Macro '..n) do n=n-1 end
    assert(n>0,'No free macro')
    local addr='Macro '..n
    local q=string.char(34)
    local rows={${lines.map(x=>literal(x)).join(',')}}
    assert(ctx() and not get(addr) and Cmd('Store '..addr..' /NoConfirmation')=='OK')
    local m=assert(get(addr))
    m.Name='Uninstall Disco Pilot'
    for i,line in ipairs(rows) do
      assert(ctx() and get(addr)==m and m.Name=='Uninstall Disco Pilot')
      local child=m:Children()[i] or assert(m:Append('MacroLine'))
      local cmd='Lua '..q..line..q
      child:Set('Command',cmd)
      assert(child:Get('Command')==cmd,'Uninstaller text truncated')
    end
    assert(#m:Children()==#rows and DPRegister('Macro',n,'${token}'))
    write(prefix..'Self',n..':${token}')
    return n`
}

export async function ensureUninstaller(expected,identity,valid=()=>true) {
  const status=client.getStatus()
  const ping=await pingConsole()
  if(!ping.success||!ping.show||ping.preview || (expected && ping.show!==expected)) throw Error('Confirm the show outside Preview before installing removal.')
  return deskRequest(macroSource(crypto.randomUUID().replaceAll('-',''),ping.show,identity),{current:()=>valid() && status.connectionId===client.getStatus().connectionId})
}

// Capture partial programming at each successful write. The next edit must
// match both the original handle and the previous desk-side receipt.
export async function beginRemovalJournal(show,token,identity,shared,current){
  await ensureUninstaller(show,identity,current)
  const bindings=shared.filter(t=>t.binding).map(t=>{
    if(!Number.isSafeInteger(t.no)||t.no<1||t.no>16) throw Error('Invalid speed selection')
    return `do local _,k=address('Speed',${t.no}) if GetVar(vars,k) then write(k..'Shared','yes') end end`
  })
  return deskRequest(ownershipLua+`
    assert(ctx() and dpShow==${literal(show)} and CurrentUser().Name==${literal(identity.user)} and CurrentProfile().Name==${literal(identity.profile)})
    ${bindings.join(' ')}
    DPBuildJournal={id=${literal(token)},pool=dpPool}
    function DPBuildJournal.check(kind,n,o)
      local addr,k=address(kind,n)
      assert(DataPool()==dpPool and get(addr)==o and GetVar(vars,k)==stamp(o,${literal(token)},kind),'Object changed. Stop programming.')
    end
    function DPBuildJournal.save(kind,n,o,original)
      local addr=address(kind,n)
      assert(DataPool()==dpPool and get(addr)==o and DPRegister(kind,n,${literal(token)},nil,original),'Cannot confirm partial ownership')
    end`,{current})
}

export async function checkpointRemoval(receipt) {
  const status=client.getStatus()
  if(receipt.endpoint!==consoleKey(status)) throw Error('Destination changed.')
  await ensureUninstaller(receipt.show)
  const rows=[]
  for(const obj of receipt.targets.speedMasters||[]){
    rows.push(`do local addr,k=address('Speed',${literal(obj.no)}) local o=assert(get(addr)) assert(o.Name==${literal(obj.name)} and GetVar(vars,k)==stamp(o,${literal(receipt.id)},'Speed'),'Master label changed') end`)
  }
  for(const [key,kind] of Object.entries({sequences:'Sequence',presets:'Preset',matricks:'MAtricks'})){
    for(const obj of receipt.targets[key]||[]){
      if(!obj.content) throw Error('Missing object signature.')
      rows.push(`do local addr,k=address('${kind}',${literal(obj.no)}) local o=assert(get(addr)) assert(content(o)==${literal(obj.content)} and GetVar(vars,k)==stamp(o,${literal(receipt.id)}),'Changed or previously claimed ${kind}') end`)
    }
  }
  return deskRequest(ownershipLua+` assert(ctx() and dpShow==${literal(receipt.show)}) `+rows.join(' '),
    {current:()=>status.connectionId===client.getStatus().connectionId})
}

export async function uninstall(preview,expected,current) {
  const release=client.beginBuild()
  if(!release) throw Error('Connect and finish other console work first.')
  try{
    const ping=await pingConsole()
    if(!ping.success||ping.preview||!ping.show||!current()) throw Error('Check the console and programmer.')
    const identity=client.getStatus().connectionId+'|'+ping.show
    if(!preview && expected?.connection!==identity) throw Error('Show changed. Review again.')
    forgetChecks()
    const message=await deskRequest(removalLua+` assert(dpShow==${literal(ping.show)}) local key=reviewKey() assert(${preview} or key==${literal(expected?.review)},'Installation changed. Review again.') return key..'|'..uninstall(${preview})`,{current,timeoutMs:10000})
    const [review,...summary]=message.split('|')
    if(!/^DP3P[0-9]+X:[0-9]+:[0-9]+$/.test(review)) throw Error('Could not confirm the installation. Review the desk history.')
    return {identity:{connection:identity,review},message:summary.join('|'),show:ping.show}
  }finally{release()}
}
