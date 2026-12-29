-- Minimal onPC model. Pool positions are deliberately different from .No,
-- layout elements have gaps and their appearance is a handle string.
local pools, files, handles, widgets = {}, {}, {}, {}
local selected, now, watch, writes, plugin, show = 0, 100, nil, 0, nil, 'practice'
local plugins = {}
local rng=0
math.random=function() rng=rng+1 return 10000000+rng end
local function pool(kind)
  local p = {Name=kind, slots={}}
  function p:Children()
    local kids = {}
    for _,v in pairs(p.slots) do table.insert(kids,v) end
    table.sort(kids,function(a,b) return a.No < b.No end)
    return kids
  end
  function p:MaxCount() return 9999 end
  pools[kind] = p
  return p
end
local dp = {No=1, Layouts=pool('Layout'), Macros=pool('Macro'), Plugins=pool('Plugin')}
local sd = {Appearances=pool('Appearance')}
local function object(o)
  local keys={'Name','No','Command','Source','POSX','POSY','WIDTH','HEIGHT','BACKR','BACKG','BACKB','BACKALPHA','CUSTOMTEXTTEXT','OBJECT','APPEARANCE'}
  function o:PropertyCount() return #keys end
  function o:PropertyName(i) return keys[i+1] end
  function o:GetClass() return 'Child' end
  function o:Children() return self.kids or {} end
  function o:Get(k) return type(self[k])=='table' and tostring(self[k]) or self[k] end
  function o:HasReferences() return next(self:GetReferences())~=nil end
  return o
end
local function create(kind,n,name)
  local obj = object({Name=name or kind, No=n, kids={}})
  function obj:Children() return self.kids end
  function obj:GetReferences()
    local refs={}
    for _,l in ipairs(dp.Layouts:Children()) do
      for _,k in ipairs(l.kids) do
        if k.OBJECT==obj or handles[k.APPEARANCE]==obj then table.insert(refs,k) end
      end
    end
    return refs
  end
  function obj:GetClass() return kind end
  pools[kind].slots[n]=obj
  return obj
end
create('Layout',1,'Other')
create('Macro',901,'Other')
create('Macro',919,'Other')
create('Macro',929,'Other')
create('Appearance',901,'Other')
create('Appearance',921,'Other')
create('Appearance',940,'Other')
create('Appearance',949,'Other')
create('Plugin',1,'Other')
local vars = {}
function GlobalVars() return vars end
function SetVar(t,k,v) t[k]=v return true end
function GetVar(t,k) return t[k] end
function DelVar(t,k) t[k]=nil return true end
reads=0
function HandleToStr(h) reads=reads+1 return tostring(h) end
function DataPool() return dp end
function ShowData() return sd end
function Root() return {ManetSocket={Showfile=show}} end
function Programmer() return {Parent=function() return {Name='Normal'} end} end
function SelectionCount() return selected end
function IsObjectValid(h) return type(h)=='table' end
function StrToHandle(s) return handles[s] end
function GetObject(a)
  local kind,n = a:match('^(%a+) (%d+)$')
  return pools[kind].slots[tonumber(n)]
end
function Timer(f) watch=f end
function Printf() end
function ErrPrintf() end
os.time=function() return now end
Enums={PathType={CustomPluginLibrary=1}}
function GetPath() return 'plugins' end
function GetPathSeparator() return '/' end
io.open=function(file,mode)
  if mode=='r' and not files[file] then return end
  return {close=function() return true end,read=function() return files[file] end,write=function(_,s)
    assert(not files[file])
    files[file]=s
    writes=writes+1
    return true
  end}
end
package.loaded.socket={udp=function()
  return {close=function() end, sendto=function(_,packet,host,port)
    local address,typ,payload = packet:match('^([^%z]+)%z+([^%z]+)%z+([^%z]+)')
    assert(typ==',s' and #packet%4==0)
    print(address, payload,host,port)
    return #packet
  end}
end}
function Cmd(c)
  local file,slot=c:match('^Import Plugin Library "([%w_]+%.xml)" At Plugin (%d+)$')
  if file then
    assert(not GetObject('Plugin '..slot))
    local xml=assert(files['plugins/'..file])
    local lua=assert(xml:match('FileName="([^"]+)"'))
    local p=create('Plugin',tonumber(slot),xml:match('UserPlugin Name="([^"]+)"'))
    p.Author,p.Version=xml:match('Author="([^"]+)" Version="([^"]+)"')
    p.kids={{Name=xml:match('ComponentLua Name="([^"]+)"'),FileName=lua}}
    object(p.kids[1]).Source = files['plugins/'..lua]
    p.kids[1].Get = function(o,k) return o[k] end
    plugin=assert(load(files['plugins/'..lua]))()
    plugins[slot],plugins[p.Name]=plugin,plugin
    writes=writes+1
    return 'OK'
  end
  local target,arg=c:match('^Plugin ([^ ]+) "(.*)"$')
  if target then
    local name=target:match("^'(%w+)'$") or target
    assert(plugins[name],target)(nil,arg)
    return 'OK'
  end
  writes=writes+1
  local verb,kind,n=c:match('^(%a+) (%a+) (%d+) /NoConfirmation$')
  if verb then
    n=tonumber(n)
    local obj=pools[kind].slots[n]
    if verb=='Delete' then
      assert(obj and obj.Name~='Other')
      pools[kind].slots[n]=nil
    elseif verb=='Store' and not obj then
      create(kind,n)
    else
      assert(verb=='Store' and kind=='Macro' and obj.Name~='Other')
      table.insert(obj.kids,object({Set=function(self,k,v) self[k]=v end,Get=function(self,k) return self[k] end}))
    end
    return 'OK'
  end
  local m,l=c:match('^Assign Macro (%d+) At Layout (%d+)$')
  if m then
    local kids=GetObject('Layout '..l).kids
    local el={OBJECT=assert(GetObject('Macro '..m)),No=2*#kids+3}
    table.insert(kids,object(el))
    widgets[#kids]=el
    return 'OK'
  end
  local a,l,e=c:match('^Assign Appearance (%d+) At Layout (%d+)%.(%d+)$')
  if a then
    for _,el in ipairs(GetObject('Layout '..l).kids) do
      if el.No==tonumber(e) then
        handles['#'..a]=assert(GetObject('Appearance '..a))
        el.APPEARANCE='#'..a
        return 'OK'
      end
    end
  end
  error(c)
end
io.stdout:setvbuf('line')
for c in io.lines() do
  local raw=c:match('^Lua "(.*)"$')
  if raw then
    local ok,err = pcall(assert(load(raw)))
    if not ok then print('error',err) end
  elseif c=='!occupy' then create('Layout',8,'Other')
  elseif c=='!failAssignment' then local orig=Cmd Cmd=function(command)
    if command:match('^Assign Appearance 956 ') then Cmd=orig return 'Failed' end
    return orig(command)
  end
  elseif c=='!fail' then local orig=Cmd Cmd=function(command)
    if command=='Store Appearance 956 /NoConfirmation' then Cmd=orig return 'Failed' end
    return orig(command)
  end
  elseif c=='!hide' then widgets[17].VISIBLE=false widgets[17].ACTION='Edit' widgets[17].POSX=0
  elseif c=='!other' then create('Appearance',1,'DPD1111 tile 1')
  elseif c=='!share' then GetObject('Layout 1').kids={{OBJECT=widgets[6].OBJECT,APPEARANCE=widgets[6].APPEARANCE}}
  elseif c=='!refs' then print('foreign linkage targets still in pools',GetObject('Macro 932')~=nil,GetObject('Appearance 955')~=nil)
  elseif c=='!reload' then
    local obj=GetObject('Plugin 2')
    local p=assert(load(files['plugins/'..obj.kids[1].FileName]))()
    plugins[obj.Name],plugins['2']=p,p
  elseif c=='!modified' then
    local obj=GetObject('Plugin 2')
    obj.kids[1].Source='changed'
    plugins['2']=function() print('changed plugin called') end
  elseif c=='!age' then now=now+23
  elseif c=='!reads' then print('reads',reads) reads=0
  elseif c=='!bare' then plugins['2'](nil,nil)
  elseif c=='!counts' then print('counts',writes,#dp.Layouts:Children(),#dp.Macros:Children(),#sd.Appearances:Children())
  elseif c=='!reorder' then
    local kids=GetObject('Layout 2').kids
    kids[1],kids[2]=kids[2],kids[1]
  elseif c=='!rename' then widgets[6].OBJECT.Name='Changed'
  elseif c=='!change' then widgets[6].OBJECT.kids[1].Command='Changed'
  elseif c=='!selection' then selected=1-selected
  elseif c=='!wrongshow' then show='other'
  elseif c=='!conflict' then create('Plugin',10,'DiscoPilotDinner')
  elseif c=='!timeout' then now=now+30 watch()
  elseif c:match('^!press ') then
    local m=widgets[tonumber(c:sub(8))].OBJECT
    assert(load(m.kids[1].Command:match('^Lua "(.*)"$')))()
  elseif c:match('^!tile ') then
    local el=widgets[tonumber(c:sub(7))]
    local a=StrToHandle(el.APPEARANCE)
    print('tile',c:sub(7),el.CUSTOMTEXTTEXT,a.BACKR,a.BACKG,a.BACKB)
  else Cmd(c) end
end
