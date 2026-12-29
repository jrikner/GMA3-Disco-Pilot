import { contentLua } from './reader.js'

// Index in show variables, one receipt per address. Refuse to adopt a
// replacement even when it happens to have exactly the old object's name.
// The manual does not say that handles survive reopening a show. So a changed handle means "replaced"
// only for a receipt written in this desk session (DPReceipts, a Lua global that a restart clears).
// Otherwise token, address and full contents prove ownership.
export const ownershipLua = String.raw`
${contentLua}
local dpPool=DataPool()
local dpShow=Root().ManetSocket.Showfile
local vars=GlobalVars()
local prefix='DP3P'..dpPool.No..'X'
local function ctx()
  return DataPool()==dpPool and Root().ManetSocket.Showfile==dpShow and Programmer():Parent().Name=='Normal' and SelectionCount()==0
end
local allowedKinds={Speed=true,Layout=true,Macro=true,Appearance=true,Plugin=true,Sequence=true,Preset=true,MAtricks=true}
local function address(kind,no)
  assert(allowedKinds[kind] and (kind=='Preset' and tostring(no):match('^%d+%.%d+$') or kind~='Preset' and tostring(no):match('^%d+$')))
  return (kind=='Speed' and 'Master 3.' or kind..' ')..no,prefix..kind..tostring(no):gsub('%.','P')
end
local function write(k,v)
  SetVar(vars,k,v)
  assert(GetVar(vars,k)==v,'Could not save receipt')
end
local function get(addr)
  local master=addr:match('^Master 3%.(%d+)$')
  local o=master and ShowData().Masters.Speed[tonumber(master)] or GetObject(addr)
  if o and IsObjectValid(o) then return o end
end
local function stamp(o,token,kind)
  return token..'|'..HandleToStr(o)..'|'..(kind=='Speed' and o.Name or content(o))
end
if not DPReceipts or DPReceipts.pool~=HandleToStr(dpPool) then DPReceipts={pool=HandleToStr(dpPool),known={}} end
local function owns(k,o,token,kind)
  local r=GetVar(vars,k)
  local tail='|'..(kind=='Speed' and o.Name or content(o))
  local known=DPReceipts.known[k]
  if known and known~=HandleToStr(o) then return false end
  return r~=nil and #r>=#token+1+#tail and r:sub(1,#token+1)==token..'|' and r:sub(-#tail)==tail
end
local function index() return GetVar(vars,prefix..'List') or '' end
local function DPRegister(kind,no,token,expected,original)
  local addr,k=address(kind,no)
  local o=get(addr)
  if not o or not token:match('^[%w_%-]+$') or #token>64 then return false end
  if expected and content(o)~=expected then return false end
  local record=GetVar(vars,k)
  local start=token..'|'..HandleToStr(o)..'|'
  if record and record:sub(1,#start)~=start and not owns(k,o,token,kind) then return false end
  if not record then
    if kind=='Speed' then
      if not original or original:lower():gsub('%s','')~='speed'..no then return false end
      write(k..'Before',original)
    end
    local entry=kind..':'..no..':'..token..','
    if not index():find(entry,1,true) then write(prefix..'List',index()..entry) end
  end
  write(k,stamp(o,token,kind))
  DPReceipts.known[k]=HandleToStr(o)
  return true
end
local function DPRemove(kind,no,token,preview)
  local addr,k=address(kind,no)
  if not ctx() then return false,'programmer or show changed' end
  local o=get(addr)
  if not o then return true,'absent' end
  if not owns(k,o,token,kind) then return false,'changed or replaced' end
  if kind=='Sequence' and o:HasActivePlayback()~=false then return false,'still playing' end
  local refs=o:GetReferences()
  if type(refs)~='table' or next(refs) or o:HasReferences()~=false then return false,'shared or references unknown' end
  local original=GetVar(vars,k..'Before')
  if kind=='Speed' and (GetVar(vars,k..'Shared') or not original or original:lower():gsub('%s','')~='speed'..no) then return false,'selected or original label unavailable' end
  if preview then return true,'eligible' end
  if not ctx() or get(addr)~=o or not owns(k,o,token,kind) then return false,'late edit' end
  if kind=='Speed' then
    o.Name=original
    if o.Name~=original then return false,'label restore unconfirmed' end
    DelVar(vars,k..'Before')
  elseif Cmd('Delete '..addr..' /NoConfirmation')~='OK' or get(addr) then return false,'delete unconfirmed' end
  DelVar(vars,k)
  DPReceipts.known[k]=nil
  if kind=='Layout' then DelVar(vars,k..'Step') end
  local entry=kind..':'..no..':'..token..','
  local at=index():find(entry,1,true)
  if at then write(prefix..'List',index():sub(1,at-1)..index():sub(at+#entry)) end
  return true,'removed'
end
`
