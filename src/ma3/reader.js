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
 * OSC output line. The reader never stores, deletes, assigns or selects.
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

const READER_LUA = String.raw`
${PRESET_USERS_LUA}
local host, port, token, seqFrom, seqTo = ...
local seqLo, seqHi = math.min(901, seqFrom or 901), math.max(1200, seqTo or 1200)
local socket = require('socket')
local udp = socket.udp()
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
    return string.format('%.1f', v)
  elseif t == 'boolean' then return tostring(v)
  end
  return QT..esc(tostring(v))..QT
end
local function read()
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
      local counts, list = {}, {}
      for i = 1, n do
        local ti = typeOf(sd[i].sf_index)
        if ti then counts[ti] = (counts[ti] or 0) + 1 end
        local fid = fidOf(sd[i].sf_index)
        if fid then
          groupsOfFid[fid] = groupsOfFid[fid] or {}
          push(groupsOfFid[fid], g.No)
        end
      end
      for ti, c in pairs(counts) do push(list, { ti, c }) end
      push(groups, { no = g.No, name = g.Name, n = n, t = list })
    end)
  end
  local color, pos, colorCut, posCut = {}, {}, false, false
  for i, p in ipairs(DataPool().PresetPools[4]:Children()) do
    if i > 400 then colorCut = true break end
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
    push(color, { no = p.No, name = p.Name, c = vals, m = mode, ty = covered })
  end
  for i, p in ipairs(DataPool().PresetPools[2]:Children()) do
    if i > 400 then posCut = true break end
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
    push(pos, { no = p.No, name = p.Name, m = mode, ty = covered, gr = reached })
  end
  local seqUsed, seq = {}, {}
  for i = seqLo, seqHi do
    local s = DataPool().Sequences[i]
    if s then
      push(seqUsed, i)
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
      push(seq, { no = i, name = s.Name, cues = cues, mats = mats, lines = lines })
    end
  end
  local mat, matSize = nil, nil
  pcall(function()
    local pool, found = DataPool().MAtricks, {}
    local size = pool:MaxCount()
    if type(size) ~= 'number' or size < 1 or size ~= math.floor(size) then return end
    for i = seqLo, math.min(seqHi, size) do
      local m = pool[i]
      if m then push(found, { no = i, name = m.Name }) end
    end
    mat, matSize = found, size
  end)
  local presets, presetPools = {}, {}
  for _, k in ipairs({ 1, 2, 4, 21 }) do
    pcall(function()
      local pp = DataPool().PresetPools[k]
      for i = seqLo, seqHi do
        local p = pp[i]
        if p then
          local d = nil
          pcall(function() d = GetPresetData(p, false, false).count end)
          local users
          if k == 2 or k == 4 then users = presetUsers(p) end
          push(presets, { pool = k, no = i, name = p.Name, d = d, users = users })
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
  return { v = 1, show = show, preview = preview, version = Version(), types = types, groups = groups, color = color, pos = pos, colorCut = colorCut, posCut = posCut, seqUsed = seqUsed, seq = seq, seqRange = { seqLo, seqHi }, mat = mat, matSize = matSize, presets = presets, presetPools = presetPools, speed = speed }
end
local ok, result = pcall(read)
if not ok then
  send(0, 0, tostring(result))
else
  local json = enc(result)
  local size = 1200
  local n = math.ceil(json:len() / size)
  for i = 1, n do send(i, n, json:sub((i - 1) * size + 1, i * size)) end
end
udp:close()
`

/** The reader as one line, safe for the MA3 command line. */
export function readerSource() {
  return READER_LUA.trim().replace(/\s*\n\s*/g, ' ')
}

/**
 * Command-line commands that carry the reader to the console and run it.
 * `host`/`port` are where the console should send the answer (this computer).
 */
export function buildReaderCommands({ host, port = IMPORT_PORT, token, seqFrom = 901, seqTo = 1200 }) {
  if (!/^[\w.:-]+$/.test(String(host)) || !/^\w+$/.test(String(token))) {
    throw new Error('Reply address and token must be plain text.')
  }
  // The reader always covers 901–1200, plus the exact block Build will write.
  if (![seqFrom, seqTo].every((n) => Number.isInteger(n) && n >= 1)) throw new Error('Sequence numbers must be whole numbers.')
  const source = readerSource()
  const commands = ['Lua "DP_SRC={}"']
  for (let i = 0; i < source.length; i += SOURCE_PIECE) {
    commands.push(`Lua "DP_SRC[rawlen(DP_SRC)+1]=[==[${source.slice(i, i + SOURCE_PIECE)}]==]"`)
  }
  commands.push(
    `Lua "local s=table.concat(DP_SRC) DP_SRC=nil local f=assert(load(s)) f('${host}',${Number(port)},'${token}',${seqFrom},${seqTo})"`,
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
