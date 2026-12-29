/**
 * Show reader — a read-only Lua chunk the app pushes to the console to learn
 * what is in the running show (fixture types, groups, colour and position
 * presets, used sequences with their names and cue counts, MAtricks, the presets in the block of
 * pools 1, 2, 4 and 21 (where Build stores its own), speed masters), and per fixture type the
 * Frost1 channel sets (name, DMX from) so Build knows which one is open.
 * Read on onPC 2.5.1.1: the frost walk lists each type's Frost1 sets with DMXFrom in 24-bit steps (open 0 on
 * one type, open 8421504 on another); a cue counts when its No is above 0 (cue 0 and the off cue left out:
 * a 5-cue sequence read 5); `lines` counts recipe lines and `mats` those holding a MAtricks; a preset's `d` is the count
 * GetPresetData gives (0 for a preset a blocked store left empty).
 *
 * It travels as command-line text (`Lua "..."` over OSC, the app's only way
 * in), so the source must survive the MA3 command line. Verified on onPC
 * 2.5.1.1: a 1500-character command arrives, a 6000-character one does not,
 * and backslashes are unescaped on the way. Hence:
 *   - no double quotes, no backslashes, no comments in the Lua below
 *     (newlines are flattened to spaces before sending)
 *   - the source is sent in pieces and joined on the console
 *
 * The answer comes back as OSC messages sent with LuaSocket straight to the
 * app (`/dp/import  token, index, total, jsonPiece`), so the console needs no
 * OSC output line. It works in slices of about 20 ms with a timer between them, so a
 * large show does not hold up the console's Lua task. The reader never stores, deletes, assigns or selects.
 */

export const IMPORT_ADDRESS = '/dp/import'
export const IMPORT_PORT = 9124
export const PING_ADDRESS = '/dp/ping'
const SOURCE_PIECE = 900

// Shared with the exported plugin. Do not equate an unreadable reference
// list, an unknown owner or another data pool with an unused preset.
export const PRESET_USERS_LUA = String.raw`
local function presetUsers(p)
  local ok, users = pcall(function()
    local refs = p:GetReferences()
    if refs == nil then return {} end
    if type(refs) ~= 'table' then return nil end
    local owners, seen = {}, {}
    local sequences = DataPool().Sequences
    for _, ref in pairs(refs) do
      local obj = ref
      for depth = 1, 8 do
        if obj:GetClass() == 'Sequence' then break end
        obj = obj:Parent()
      end
      local n = obj.No
      if type(n) ~= 'number' or n < 1 or n ~= math.floor(n) or sequences[n] ~= obj then return nil end
      if not seen[n] then owners[#owners + 1] = n seen[n] = true end
    end
    table.sort(owners)
    return owners
  end)
  if ok then return users end
end
`

// Shared by readback, live validation, and the standalone removal macro.
// Use property names, stable object addresses, children and actual phasers.
// The digest detects edits. It is not proof of ownership without the receipt.
// `rest`, if given, is called between properties so a caller in a coroutine can spread the work.
export const contentLua = String.raw`
local function content(o,rest)
  local a,b=2166136261,5381
  local function feed(v)
    local s=type(v)..':'..(type(v)=='number' and string.format('%.17g',v) or tostring(v))..string.char(0)
    for i=1,s:len() do
      a=((a ~ s:byte(i))*16777619)&0xffffffff
      b=(b*33+s:byte(i))&0xffffffff
    end
  end
  local function add(v)
    if type(v)=='table' then
      local keys={}
      for k in pairs(v) do if k~='dict_index' then keys[#keys+1]=k end end
      table.sort(keys,function(x,y) return type(x)..tostring(x)<type(y)..tostring(y) end)
      feed(rawlen(keys))
      for _,k in ipairs(keys) do feed(k) add(v[k]) end
    elseif type(v)=='userdata' then feed(v:ToAddr())
    else feed(v) end
  end
  local volatile={used=true,references=true,dependencies=true,currentcue=true,loadedcue=true,
    active=true,running=true,appearance=true,fader=true,index=true,user=true,userexpanded=true,
    memoryfootprint=true,doshuffle=true,canconverttophaserrecipe=true,owned=true,previewcopy=true,
    cueno=true,cuename=true,trigger=true,dict_index=true}
  local function walk(h)
    local class=h:GetClass()
    feed(class)
    for i=0,h:PropertyCount()-1 do
      local k=h:PropertyName(i)
      local key=k:lower()
      if not volatile[key] or key=='appearance' and o:GetClass()=='Layout' then
        feed(k) add(h:Get(k))
      end
      if rest then rest() end
    end
    if class=='Preset' or class=='Part' then add(assert(GetPresetData(h,false,false))) end
    local children=h:Children()
    feed(rawlen(children))
    for _,child in ipairs(children) do walk(child) end
  end
  walk(o)
  return string.format('%08x%08x',a,b)
end
`

const SEQUENCE_LUA = String.raw`
local function display(o,key)
  return o:Get(key,Enums.Roles.Display)
end
local function standardTiming(c,p)
  if display(c,'TrigType')~='Go' or tonumber(display(c,'TrigTime'))~=0 or display(p,'Transition')~='Linear' or display(p,'IndividualTiming')~='Default' then return false end
  for _,key in ipairs({'CueFade','CueDelay','CueInFade','CueInDelay','CueOutFade','CueOutDelay','SnapDelay','CommandDelay','IndivFade','IndivDelay','IndivDuration','Duration'}) do
    if tonumber(display(p,key))~=0 then return false end
  end
  for i=1,16 do
    if tonumber(display(p,'Preset'..i..'Fade'))~=0 or tonumber(display(p,'Preset'..i..'Delay'))~=0 then return false end
  end
  return not p.InputFilter and not p.OutputFilter and not p.HasAnyMatricksData
end
local function sourceData(v)
  local source={exact={},common={},mode=display(v,'PresetMode')}
  local data=assert(GetPresetData(v,false,false))
  local n=0
  for _,ph in pairs(data) do
    if type(ph)=='table' and ph.ui_channel_index then
      n=n+1
      local ch=ph.ui_channel_index
      source.exact[ch]=ph
      if source.mode=='Universal' or source.mode=='Global' then
        local key=GetAttributeByUIChannel(ch).Name
        if source.mode=='Global' then key=key..':'..tostring(assert(GetSubfixture(GetUIChannel(ch).sf_index).FixtureType):ToAddr()) end
        local other=source.common[key]
        if other then
          assert(rawlen(other)==rawlen(ph))
          for i,step in ipairs(other) do assert(step.absolute==ph[i].absolute and step.relative==ph[i].relative) end
        end
        source.common[key]=ph
      end
    end
  end
  assert(n>0 and n==data.count,'No preset data')
  return source
end
local function lineEvidence(r,source,targets)
  assert(r:GetClass()=='StandardRecipe' and r.Enabled==true and not r.EmptyLastCooking and r.FailedCookedPart=='None','Disabled or failed recipe')
  assert(not r.Filter and not r.InputFilter and not r.OutputFilter and not r.Generator and not r.World and not r.SelectionFromValue,'Filtered recipe')
  assert(r.SelectionMode=='Normal' and not r.HasAnyMatricksData and not r.OwnDataPresent,'Inline modifier')
  for _,axis in ipairs({'X','Y','Z'}) do
    assert(r['Fade'..axis]==0 and r['Delay'..axis]==0 and r['Speed'..axis]==1 and r['Phase'..axis]==0,'Inline recipe timing')
  end
  local selection=assert(r.Selection.SelectionData)
  assert(rawlen(selection)>0)
  for _,member in ipairs(selection) do
    local sf=assert(GetSubfixture(member.sf_index))
    local matched=false
    for _,ch in ipairs(GetUIChannels(sf)) do
      local key=GetAttributeByUIChannel(ch).Name
      if source.mode=='Global' then key=key..':'..tostring(assert(sf.FixtureType):ToAddr()) end
      local original=source.exact[ch] or source.common[key]
      if original then
        assert(not targets[ch],'Ambiguous cooked channel')
        targets[ch]={source=original,preset=r.Values}
        matched=true
      end
    end
    assert(matched,'Member outside preset coverage')
  end
end
local function cookedValue(ph,ref)
  if not ref or not ph[1] or rawlen(ph)~=rawlen(ref.source) or ph.mask_individual~=0 then return false end
  if ph.abs_preset and ph.abs_preset~=ref.preset or ph.rel_preset and ph.rel_preset~=ref.preset then return false end
  for i,step in ipairs(ph) do
    local original=ref.source[i]
    if step.absolute~=original.absolute or step.relative~=original.relative or step.channel_function~=original.channel_function then return false end
    if step.absolute~=nil and ph.abs_preset~=ref.preset or step.relative~=nil and ph.rel_preset~=ref.preset then return false end
    if step.absolute==nil and step.relative==nil then return false end
  end
  return true
end
local function recipeEvidence(s)
  local pool=DataPool()
  local data,sources={},{}
  for _,c in ipairs(s:Children()) do
    rest()
    if c:GetClass()=='Cue' then
      local no=c.No
      assert(type(no)=='number' or no==nil and c:Index()==1)
      local cue={cue=(no or -1)/1000,parts={}}
      for _,p in ipairs(c:Children()) do
        assert(p:GetClass()=='Part')
        local part={part=p.Part,command=p.Command,lines={},direct=0}
        assert(type(part.command)=='string','Command unreadable')
        local d=assert(GetPresetData(p,false,false))
        local count,targets=0,{}
        for _,r in ipairs(p:Children()) do
          local g,v,m=r.Selection,r.Values,r.MAtricks
          assert(g and pool.Groups[g.No]==g and v)
          local k=v:Parent():Index()
          assert(pool.PresetPools[k][v.No]==v)
          assert(not m or pool.MAtricks[m.No]==m)
          sources[v]=sources[v] or sourceData(v)
          lineEvidence(r,sources[v],targets)
          push(part.lines,{group=g.No,preset=k..'.'..v.No,matricks=m and m.No or 0})
        end
        part.cooked=p.OwnNonCookedDataPresent==false
        for _,ph in pairs(d) do
          if type(ph)=='table' and ph.ui_channel_index then
            count=count+1
            if type(ph.mask_cooked)~='number' or type(ph.mask_active_phaser)~='number' or (ph.mask_active_phaser & ~ph.mask_cooked)~=0 or ph.mask_cooked==0 then
              part.direct=part.direct+1
            end
            if not cookedValue(ph,targets[ph.ui_channel_index]) then part.cooked=false end
            targets[ph.ui_channel_index]=nil
          end
        end
        assert(count==d.count,'Channel count')
        if no and no>0 then
          part.timing=standardTiming(c,p) and 'default' or 'changed'
          part.cooked=part.cooked and count>0 and next(targets)==nil
          push(cue.parts,part)
        else assert(part.command=='' and count==0 and rawlen(part.lines)==0,'Unexpected data on special cue') end
      end
      if no and no>0 then push(data,cue) end
    end
  end
  return data
end
`

// Fixture review needs occupied numbers, never proof of playback ownership.
// Omit the expensive cue walk entirely here. Build and ARM always use the full reader.
// Build needs occupancy across the whole range but full cue evidence only for
// its exact sequence targets. Avoid walking unrelated operators' large shows.
const readerLua = (fixturesOnly, sequenceDetails) => String.raw`
${fixturesOnly ? '' : PRESET_USERS_LUA}
${fixturesOnly ? '' : contentLua}
local host, port, token, seqFrom, seqTo = ...
local seqLo, seqHi = math.min(901, seqFrom or 901), math.max(1200, seqTo or 1200)
local socket = require('socket')
local udp = socket.udp()
local sliced = 0
local function rest() if socket.gettime() - sliced > 0.02 then coroutine.yield() end end
local NUL, BS, QT = string.char(0), string.char(92), string.char(34)
local function pad(s) return s..string.rep(NUL, 4 - s:len() % 4) end
local function send(i, n, payload)
  udp:sendto(pad('/dp/import')..pad(',siis')..pad(token)..string.pack('>i4', i)..string.pack('>i4', n)..pad(payload), host, port)
end
local function push(t, v) t[rawlen(t) + 1] = v end
local function escCode(out, c)
  if c == 34 or c == 92 then push(out, BS..string.char(c))
  elseif c < 32 or c > 126 then push(out, BS..'u'..string.format('%04x', c > 65535 and 63 or c))
  else push(out, string.char(c)) end
end
local function esc(s)
  local out = {}
  local ok = pcall(function() for _, c in utf8.codes(s) do escCode(out, c) end end)
  if not ok then
    out = {}
    for i = 1, s:len() do local b = s:byte(i) escCode(out, b > 126 and 63 or b) end
  end
  return table.concat(out)
end
local function enc(v)
  local t = type(v)
  if t == 'table' then
    local parts = {}
    if v[1] ~= nil or next(v) == nil then
      for i = 1, rawlen(v) do parts[i] = enc(v[i]) end
      return '['..table.concat(parts, ',')..']'
    end
    for k, x in pairs(v) do push(parts, QT..esc(tostring(k))..QT..':'..enc(x)) end
    return '{'..table.concat(parts, ',')..'}'
  elseif t == 'number' then
    if v == math.floor(v) then return string.format('%d', v) end
    return string.format('%.17g', v)
  elseif t == 'boolean' then return tostring(v)
  end
  return QT..esc(tostring(v))..QT
end
${fixturesOnly ? '' : SEQUENCE_LUA}
local function read()
  local pool0, show0 = DataPool(), Root().ManetSocket.Showfile
${fixturesOnly ? '' : String.raw`
  local function fingerprint(h)
    local ok,result=pcall(content,h,rest)
    if ok then return result end
  end
  DPProgramSnapshot=function()
    local selection={}
    local i,x,y,z=SelectionFirst()
    while i do
      push(selection,{i,x,y,z})
      i,x,y,z=SelectionNext(i)
    end
    local channels={}
    for n=0,GetUIChannelCount()-1 do
      local ph=GetProgPhaser(n,false)
      if ph then push(channels,{n,ph}) end
    end
    local recipes=Programmer():Ptr(1):Count()
    local function freeze(v)
      if type(v)=='userdata' then return v:ToAddr() end
      if type(v)~='table' then return tostring(v) end
      local items={}
      for k,x in pairs(v) do push(items,tostring(k)..'='..freeze(x)) end
      table.sort(items)
      return '{'..table.concat(items,'|')..'}'
    end
    return freeze({selection,channels,recipes}),rawlen(selection)==0 and rawlen(channels)==0 and recipes==0
  end
`}
  local types, typeByKey, typeBySf = {}, {}, {}
  local function collect(h, set, depth)
    local ok, chans = pcall(GetUIChannels, h)
    if ok and chans then
      for _, ci in ipairs(chans) do
        local a = GetAttributeByUIChannel(ci)
        if a then set[a.Name] = true end
      end
    end
    if depth < 3 then
      for _, c in ipairs(h:Children()) do
        if c:GetClass() == 'SubFixture' then collect(c, set, depth + 1) end
      end
    end
  end
  local function typeOf(sfIndex)
    local known = typeBySf[sfIndex]
    if known ~= nil then return known end
    local idx = false
    pcall(function()
      local h, guard = GetSubfixture(sfIndex), 0
      while h and guard < 6 and not (h:GetClass() == 'Fixture' and h.FixtureType) do
        h = h:Parent()
        guard = guard + 1
      end
      if not (h and h:GetClass() == 'Fixture' and h.FixtureType) then return end
      local mode = h.ModeDirect and h.ModeDirect.Name or ''
      local key = h.FixtureType.Name..'|'..mode
      idx = typeByKey[key]
      if not idx then
        local set, attrs = {}, {}
        collect(h, set, 0)
        for name in pairs(set) do push(attrs, name) end
        local fr = nil
        pcall(function()
          for _, ch in ipairs(h.ModeDirect.DMXChannels:Children()) do
            for _, lc in ipairs(ch:Children()) do
              local a = lc.Attribute
              local an = type(a) == 'string' and a or (a and a.Name)
              if an == 'Frost1' and fr == nil then
                fr = {}
                for _, cf in ipairs(lc:Children()) do
                  for _, cs in ipairs(cf:Children()) do push(fr, { cs.Name, cs.DMXFrom or 0 }) end
                end
              end
            end
          end
        end)
        push(types, { name = h.FixtureType.Name, mode = mode, attrs = attrs, fr = fr })
        idx = rawlen(types)
        typeByKey[key] = idx
      end
    end)
    typeBySf[sfIndex] = idx
    return idx
  end
  local function fidOf(sfIndex)
    local key = false
    pcall(function()
      local h, guard = GetSubfixture(sfIndex), 0
      while h and guard < 6 and not h.FID do
        h = h:Parent()
        guard = guard + 1
      end
      if h and h.FID then key = tostring(h.FID) end
    end)
    return key
  end
  local groups, groupsOfFid = {}, {}
  for _, g in ipairs(DataPool().Groups:Children()) do
    pcall(function()
      local sd = g.SelectionData
      local n = sd and rawlen(sd) or 0
      if n == 0 then return end
      local counts, list, members = {}, {}, {}
      for i = 1, n do
        rest()
        local ti = typeOf(sd[i].sf_index)
        if ti then counts[ti] = (counts[ti] or 0) + 1 end
        local fid = fidOf(sd[i].sf_index)
        local sf = sd[i].sf_index
        local grid = sd[i].grid or {}
        local x,y,z = grid.x or sd[i].gridpos_x, grid.y or sd[i].gridpos_y, grid.z or sd[i].gridpos_z
        local m = {sf=sf,fid=fid,ti=ti,attrs={},grid={x or 0,y or 0,z or 0},gridKnown=x~=nil and y~=nil}
        pcall(function()
          local obj=GetSubfixture(sf)
          if obj:GetClass()=='Fixture' and obj:Parent():GetClass()=='Fixtures' then
            local a,b,c=obj.PosX,obj.PosY,obj.PosZ
            if type(a)=='number' and type(b)=='number' and type(c)=='number' then m.xyz={a,b,c} end
          end
        end)
        m.ancestors={}
        m.ancestryIncomplete=not pcall(function()
          local obj=assert(GetSubfixture(sf))
          local seen={}
          for depth=1,64 do
            obj=obj:Parent()
            if not obj or obj:GetClass()=='Root' then return end
            assert(not seen[obj])
            seen[obj]=true
            if obj:GetClass()=='Fixture' and obj.FID then push(m.ancestors,tostring(obj.FID)) end
          end
          error('Fixture tree too deep')
        end)
        local ok = pcall(function()
          local obj = GetSubfixture(sf)
          for _,ch in ipairs(GetUIChannels(obj)) do push(m.attrs,GetAttributeByUIChannel(ch).Name) end
          table.sort(m.attrs)
          pcall(function() m.patch=tostring(obj.Patch or '') end)
        end)
        m.incomplete = not ok
        push(members,m)
        if fid then
          groupsOfFid[fid] = groupsOfFid[fid] or {}
          push(groupsOfFid[fid], g.No)
        end
      end
      for ti, c in pairs(counts) do push(list, { ti, c }) end
      push(groups, { no = g.No, name = g.Name, n = n, t = list, members=members, pool=DataPool().Name })
    end)
  end
  local function coverage(p)
    local result = {}
    local ok = pcall(function()
      for _,e in pairs(GetPresetData(p,false,false)) do
        if type(e)=='table' and e.ui_channel_index then
          local ch=GetUIChannel(e.ui_channel_index)
          local a=GetAttributeByUIChannel(e.ui_channel_index)
          assert(not e[2] and type(e[1].absolute)=='number' and not e[1].relative)
          push(result,{ch.sf_index,a.Name,e[1].absolute,typeOf(ch.sf_index)})
        end
      end
    end)
    if ok then return result end
    return {}
  end
  local color, pos, colorCut, posCut = {}, {}, false, false
  for i, p in ipairs(DataPool().PresetPools[4]:Children()) do
    if i > 400 then colorCut = true break end
    rest()
    local vals, covered, mode = {}, {}, ''
    pcall(function() mode = p:Get('PresetMode', Enums.Roles.Display) end)
    pcall(function()
      local seen, count, typeSeen = {}, 0, {}
      for _, e in pairs(GetPresetData(p, false, false)) do
        if type(e) == 'table' and e.ui_channel_index then
          local ch = GetUIChannel(e.ui_channel_index)
          local ti = ch and typeOf(ch.sf_index)
          if ti and not typeSeen[ti] then
            typeSeen[ti] = true
            push(covered, ti)
          end
          if e[1] and e[1].absolute and count < 12 then
            local a = GetAttributeByUIChannel(e.ui_channel_index)
            local name = a and a.Name
            if name and name:sub(1, 5) == 'Color' and not seen[name] then
              seen[name] = true
              count = count + 1
              push(vals, { name, e[1].absolute })
            end
          end
        end
      end
    end)
    push(color, { coverage=coverage(p), no = p.No, name = p.Name, c = vals, m = mode, ty = covered })
  end
  for i, p in ipairs(DataPool().PresetPools[2]:Children()) do
    if i > 400 then posCut = true break end
    rest()
    local covered, reached, mode = {}, {}, ''
    pcall(function() mode = p:Get('PresetMode', Enums.Roles.Display) end)
    pcall(function()
      local typeSeen, fidSeen, groupSeen = {}, {}, {}
      for _, e in pairs(GetPresetData(p, false, false)) do
        if type(e) == 'table' and e.ui_channel_index then
          local ch = GetUIChannel(e.ui_channel_index)
          local ti = ch and typeOf(ch.sf_index)
          if ti and not typeSeen[ti] then
            typeSeen[ti] = true
            push(covered, ti)
          end
          local fid = ch and fidOf(ch.sf_index)
          if fid and not fidSeen[fid] then
            fidSeen[fid] = true
            for _, no in ipairs(groupsOfFid[fid] or {}) do
              if not groupSeen[no] then
                groupSeen[no] = true
                push(reached, no)
              end
            end
          end
        end
      end
    end)
    push(pos, { coverage=coverage(p), no = p.No, name = p.Name, m = mode, ty = covered, gr = reached })
  end
  local seqUsed, seq = {}, {}
  ${sequenceDetails ? 'local detailed={' + sequenceDetails.map(n=>'['+n+']=true').join(',') + '}' : ''}
  for i = seqLo, seqHi do
    local s = DataPool().Sequences[i]
    rest()
    if s then
      push(seqUsed, i)
${fixturesOnly ? '' : String.raw`
      ${sequenceDetails ? 'if not detailed[i] then push(seq,{no=i,name=s.Name}) else' : ''}
      local cues, mats, lines = nil, nil, nil
      pcall(function()
        local n, m, l = 0, 0, 0
        for _, c in ipairs(s:Children()) do
          if c:GetClass() == 'Cue' and (c.No or 0) > 0 then
            n = n + 1
            for _, part in ipairs(c:Children()) do
              for _, r in ipairs(part:Children()) do
                l = l + 1
                if r:Get('MAtricks') then m = m + 1 end
              end
            end
          end
        end
        cues, mats, lines = n, m, l
      end)
      local entry={ no=i,name=s.Name,cues=cues,mats=mats,lines=lines }
      local ok,reason=pcall(function()
        local tracking=s:Get('Tracking',Enums.Roles.Display)
        if tracking=='Yes' or tracking=='No' then entry.tracking=tracking=='Yes' end
        entry.priority=s:Get('Priority',Enums.Roles.Display)
        entry.restart=display(s,'RestartMode')
        entry.overridden=display(s,'OffWhenOverridden')
        entry.recipe=recipeEvidence(s)
        entry.content=fingerprint(s)
      end)
      if not ok then entry.recipeError=tostring(reason):sub(1,160) end
      push(seq,entry)
      ${sequenceDetails ? 'end' : ''}
`}
    end
  end
  local mat, matSize = nil, nil
  pcall(function()
    local pool, found = DataPool().MAtricks, {}
    local size = pool:MaxCount()
    if type(size) ~= 'number' or size < 1 or size ~= math.floor(size) then return end
    for i = seqLo, math.min(seqHi, size) do
      local m = pool[i]
      if m then push(found, { no = i, name = m.Name, ${fixturesOnly ? '' : 'content=fingerprint(m)'} }) end
    end
    mat, matSize = found, size
  end)
  local presets, presetPools = {}, {}
  for _, k in ipairs({ 1, 2, 4, 21 }) do
    pcall(function()
      local pp = DataPool().PresetPools[k]
      for i = seqLo, seqHi do
        local p = pp[i]
        rest()
        if p then
${fixturesOnly ? '          push(presets, { pool = k, no = i, name = p.Name })' : String.raw`
          local d,users
          pcall(function() d = GetPresetData(p, false, false).count end)
          if k == 2 or k == 4 then users = presetUsers(p) end
          push(presets, { pool = k, no = i, name = p.Name, d = d, users = users, content=fingerprint(p) })
`}
        end
      end
      push(presetPools, k)
    end)
  end
  local speed = {}
  for i = 1, 16 do
    pcall(function()
      local m = ShowData().Masters.Speed[i]
      if m then
        local okLevel, level = pcall(function() return m:GetFader({}) end)
        if not okLevel or type(level) ~= 'number' then level = nil end
        push(speed, { no = i, name = m.Name, refs = rawlen(m:GetReferences() or {}), fader = level })
      end
    end)
  end
  local show, preview = '', nil
  pcall(function() show = Root().ManetSocket.Showfile end)
  pcall(function() preview = Programmer():Parent().Name == 'Preview' end)
  local user,profile
  pcall(function() user=CurrentUser().Name profile=CurrentProfile().Name end)
  assert(DataPool() == pool0 and Root().ManetSocket.Showfile == show0, 'The show changed during the read')
  return { v = 1, poolNo=DataPool().No, user=user, profile=profile, show = show, preview = preview, version = Version(), types = types, groups = groups, color = color, pos = pos, colorCut = colorCut, posCut = posCut, seqUsed = seqUsed, seq = seq, seqRange = { seqLo, seqHi }, mat = mat, matSize = matSize, presets = presets, presetPools = presetPools, speed = speed }
end
local job = coroutine.create(function()
  local ok, result = pcall(read)
  if not ok then
    send(0, 0, tostring(result))
  else
    local json = enc(result)
    local size = 1200
    local n = math.ceil(json:len() / size)
    for i = 1, n do send(i, n, json:sub((i - 1) * size + 1, i * size)) if i%24==0 then coroutine.yield() end end
  end
  udp:close()
end)
local function step()
  sliced = socket.gettime()
  local ok, problem = coroutine.resume(job)
  if not ok then send(0, 0, tostring(problem)) udp:close() return end
  if coroutine.status(job) ~= 'dead' then Timer(step, 0.01, 1) end
end
step()
`

/** The reader as one line, safe for the MA3 command line. */
export function readerSource({ fixturesOnly = false, sequenceDetails } = {}) {
  if (sequenceDetails !== undefined && (!Array.isArray(sequenceDetails) ||
      !sequenceDetails.every(n => Number.isSafeInteger(n) && n >= 1 && n <= 9999))) throw Error('Invalid sequence details.')
  return readerLua(fixturesOnly, fixturesOnly ? undefined : sequenceDetails).trim().replace(/\s*\n\s*/g, ' ')
}

/**
 * Command-line commands that carry the reader to the console and run it.
 * `host`/`port` are where the console should send the answer (this computer).
 * `keepAs`: leave the reader on the desk under that name, so the next read is one command (`installed`). It is
 * removed there ten minutes after its last use, and a desk that no longer has it answers READER_MISSING.
 */
export const READER_MISSING = 'Reader missing'
export const READER_INCOMPLETE = 'The read request reached the desk incomplete. Read again.'
export function buildReaderCommands({ host, port = IMPORT_PORT, token, seqFrom = 901, seqTo = 1200, fixturesOnly = false, sequenceDetails, keepAs, installed = false }) {
  if (keepAs !== undefined && !/^\w+$/.test(keepAs)) throw new Error('Reader name must be plain text.')
  if (!/^[\w.:-]+$/.test(String(host)) || !/^\w+$/.test(String(token))) {
    throw new Error('Reply address and token must be plain text.')
  }
  // The reader always covers 901–1200, plus the exact block Build will write.
  if (![seqFrom, seqTo].every((n) => Number.isInteger(n) && n >= 1)) throw new Error('Sequence numbers must be whole numbers.')
  const call = `f('${host}',${Number(port)},'${token}',${seqFrom},${seqTo})`
  const tidy = `Timer(function() local r=DPReader if r and os.time()-r.at>=600 then DPReader=nil end end,601,1)`
  const refuse = reason => `local u=require('socket').udp() local function p(s) return s..string.rep(string.char(0),4-s:len()%4) end local z=string.pack('>i4',0) `
    + `u:sendto(p('${IMPORT_ADDRESS}')..p(',siis')..p('${token}')..z..z..p('${reason}'),'${host}',${Number(port)}) u:close()`
  if (keepAs && installed) return [`Lua "local r=DPReader if r and r.id=='${keepAs}' then r.at=os.time() ${tidy} local f=r.run ${call} else ${refuse(READER_MISSING)} end"`]
  const source = readerSource({ fixturesOnly, sequenceDetails })
  const buffer = 'DP_SRC_' + token
  // Numbered, so swapped packets do no harm. A lost last line would leave the pieces behind: the desk drops them itself.
  const commands = [`Lua "${buffer}={} Timer(function() ${buffer}=nil end,30,1)"`]
  let pieces = 0
  for (let i = 0; i < source.length; i += SOURCE_PIECE) {
    commands.push(`Lua "${buffer}[${++pieces}]=[==[${source.slice(i, i + SOURCE_PIECE)}]==]"`)
  }
  commands.push(
    `Lua "local t=${buffer} or {} ${buffer}=nil local n=0 for _ in pairs(t) do n=n+1 end local f=n==${pieces} and load(table.concat(t)) `
      + `if f then ${keepAs ? `DPReader={id='${keepAs}',run=f,at=os.time()} ${tidy} ` : ''}${call} else ${refuse(READER_INCOMPLETE)} end"`,
  )
  return commands
}

/** One command that makes the console answer `/dp/ping  token, softwareVersion, inPreview ('true'/'false'), show`. */
export function buildPingCommand({ host, port = IMPORT_PORT, token }) {
  if (!/^[\w.:-]+$/.test(String(host)) || !/^\w+$/.test(String(token))) {
    throw new Error('Reply address and token must be plain text.')
  }
  return `Lua "local u=require('socket').udp() local z=string.char(0) `
    + `local function p(s) return s..string.rep(z,4-s:len()%4) end `
    + `local v,s=nil,'' pcall(function() v=Programmer():Parent().Name=='Preview' end) pcall(function() s=Root().ManetSocket.Showfile or '' end) `
    + `u:sendto(p('${PING_ADDRESS}')..p(',ssss')..p('${token}')..p(Version())..p(tostring(v))..p(s),'${host}',${Number(port)}) u:close()"`
}
