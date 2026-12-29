/**
 * Live layout — a Layout on the console that shows what Disco Pilot is doing
 * and lets the operator steer it from the console screen.
 *
 * Console side: one plugin ("DiscoPilotDinner") stored in the show. It builds a
 * Layout of tiles; every tile has its own appearance (its colour) and custom
 * text. Press tiles are macros that call the plugin, which sends the press
 * straight to the app as an OSC message over UDP (`/dp/press`), so the
 * console needs no OSC output line.
 *
 * App side: the dashboard sends the tile states as one command
 * with a session ID and frame number, only when something changed, plus the whole
 * picture every few seconds so a restarted console catches up. The plugin
 * turns the App tile red when those stop arriving.
 *
 * The plugin source travels over the MA3 command line (see reader.js for the
 * limits), so the Lua below has no double quotes, no backslashes and no
 * comments, and every statement survives newlines becoming spaces.
 *
 * Checked on grandMA3 onPC 2.5.1.1: layout elements take PosX/PosY/Width/
 * Height/CustomTextText by handle; an element only takes an appearance through
 * `Assign Appearance n At Layout l.i`; Timer and LuaSocket work from a plugin.
 */

import { ownershipLua } from './ownership.js'
import { GENRES } from './commands.js'

export const LIVE_PORT = 9124 // shared with the show import (reader.js)
export const SYNC_ADDRESS = '/dp/synced'
export const PRESS_ADDRESS = '/dp/press'

const plainAddress = (a) => String(a ?? '').trim().toLowerCase().replace(/^::ffff:/, '')

/**
 * May a press from this sender address be carried out? Only the connected
 * console and this machine may press: anyone else on the network could
 * otherwise black out the show.
 */
export function pressFromAllowed(from, { consoleHost = '', localAddresses = [] } = {}) {
  const sender = plainAddress(from)
  if (!sender) return false
  if (sender === '::1' || sender.startsWith('127.')) return true
  return sender === plainAddress(consoleHost) || localAddresses.some((a) => plainAddress(a) === sender)
}
export const BUILT_ADDRESS = '/dp/built'
export const PLUGIN_NAME = 'DiscoPilotDinner'
const pluginFile = (token, name) => {
  if (!token) return name
  if (!/^\w{1,40}$/.test(token)) throw Error('Invalid layout identifier.')
  return name + '_' + token
}
export const KEEPALIVE_MS = 1500

export const DEFAULT_LIVE_CONFIG = {
  macroStart: 901, // first free block at or after this number is used
  appearanceStart: 901,
  layout: 0, // 0 = first free layout
}

/** The live-layout numbers out of the session's show settings. */
export function liveConfig(show = {}, plan) {
  const available = plan ? Object.keys(plan.sequences).filter(key => plan.sequences[key] != null) : null
  if (plan?.hasWhite === false) available.push('noWhite')
  return {
    macroStart: show.liveMacroStart ?? DEFAULT_LIVE_CONFIG.macroStart,
    appearanceStart: show.liveAppearanceStart ?? DEFAULT_LIVE_CONFIG.appearanceStart,
    available,
    layout: show.liveLayoutNumber ?? DEFAULT_LIVE_CONFIG.layout,
  }
}

/** Tile colours. The index (1-based) is what travels to the console. */
export const COLORS = {
  idle: 1, on: 2, warn: 3, alert: 4, info: 5,
}
const COLOR_RGB = [[38, 38, 44], [24, 150, 70], [215, 135, 0], [200, 30, 30], [25, 70, 140]]

const GENRE_TILE_LABELS = {
  techno: 'Techno', edm: 'EDM', hiphop: 'Hip-Hop', pop: 'Pop',
  eighties: '80s', latin: 'Latin', rock: 'Rock', corporate: 'Corporate',
}

const LAYERS = ['dimmer', 'movement', 'beam', 'strobe']

const UNIT = 100 // one grid column, in layout units
const ROW = 80
const GAP = 8
const ROWS = 4

/** Every tile, in the order the console stores them. `action` '' = status only. */
export const TILES = (() => {
  const tiles = []
  const row = (index, entries) => {
    const width = 9 / entries.length
    entries.forEach(([id, label, action], i) => tiles.push({
      id,
      label,
      action: action ?? id,
      x: Math.round(i * width * UNIT),
      y: (ROWS - 1 - index) * ROW, // layout Y points up; negative values wrap on the console
      w: Math.round(width * UNIT) - GAP,
      h: ROW - GAP,
    }))
  }
  row(0, [['bpm', 'BPM', ''], ['genre', 'GENRE', ''], ['look', 'LOOK', ''], ['app', 'APP', '']])
  row(1, [['auto', 'Auto'], ...GENRES.map((g) => [`lock:${g}`, GENRE_TILE_LABELS[g]])])
  row(2, [
    ['next', 'Next Look'], ['drop', 'Drop'], ['white', 'White'],
    ['blackout', 'Blackout'], ['freeze', 'Freeze'], ['resync', 'Resync'],
  ])
  row(3, LAYERS.map(key => [`layer:${key}`, key[0].toUpperCase() + key.slice(1)]))
  return tiles
})()

/** The console font is Latin-1 and the text travels inside a quoted command. */
function tileText(text) {
  return String(text ?? '').replace(/[^\x20-\x7e\xa0-\xff]/g, '').replace(/[^\w .:,!+\-\/()]/g, '').trim().slice(0, 24)
}

/**
 * What the layout shows: the engine state with the tempo last sent to the
 * console, not the detector's median, so the tempo hold also holds the tile.
 */
export function layoutView(engineState = {}, extras = {}) {
  return { ...engineState, ...extras, bpm: engineState.bpmSent ?? 0 }
}

/**
 * What every tile shows for the current state of the show.
 * @returns {string[]} one `colour.text` entry per tile, in TILES order
 */
export function tileStates(view = {}) {
  const {
    bpm = 0, manualBpm = null, genre = null, lockedGenre = null, layers = null,
    active = {}, disabled = {}, blackout = false, frozen = false, inDrop = false,
    white = false, capturing = false,
  } = view
  const genreLabel = GENRE_TILE_LABELS[genre] || 'No genre'

  return layoutTiles(view.available).map((tile) => {
    const [kind, arg] = tile.id.split(':')
    let color = COLORS.idle
    let text = ''
    if (kind === 'bpm') {
      color = manualBpm ? COLORS.warn : COLORS.info
      text = `${manualBpm ? 'TAP ' : ''}${Math.round(bpm) || '--'} BPM`
    } else if (kind === 'genre') {
      color = lockedGenre ? COLORS.on : COLORS.info
      text = `${genreLabel}${lockedGenre ? ' LOCKED' : ''}`
    } else if (kind === 'look') {
      color = blackout ? COLORS.alert : inDrop ? COLORS.warn : frozen ? COLORS.warn : COLORS.info
      const palette = layers?.colour?.replaceAll('-', ' ').toUpperCase() || 'LOOK'
      text = blackout ? 'BLACKOUT' : inDrop ? 'DROP' : frozen ? 'FROZEN ' + palette : palette
    } else if (kind === 'app') {
      color = capturing ? COLORS.on : COLORS.warn
      text = capturing ? 'APP LISTENING' : 'APP: NO AUDIO'
    } else if (kind === 'auto') {
      color = lockedGenre ? COLORS.idle : COLORS.on
    } else if (kind === 'lock') {
      color = lockedGenre === arg ? COLORS.on : (genre === arg ? COLORS.info : COLORS.idle)
    } else if (kind === 'drop') {
      color = inDrop ? COLORS.warn : COLORS.idle
    } else if (kind === 'white') {
      color = white ? COLORS.warn : COLORS.idle
    } else if (kind === 'blackout') {
      color = blackout ? COLORS.alert : COLORS.idle
    } else if (kind === 'freeze') {
      color = frozen ? COLORS.warn : COLORS.idle
    } else if (kind === 'unused') {
      text = tile.label
    } else if (kind === 'layer') {
      const key = arg
      color = disabled[key] ? COLORS.alert : (active[key] && !blackout ? COLORS.on : COLORS.idle)
      text = `${tile.label}${disabled[key] ? ' OFF' : ''}`
    }
    return `${color}.${tileText(text)}`
  })
}

/**
 * The command that brings the console layout up to date, or null when nothing
 * changed. `full` sends every tile and where presses should go.
 */
export function statusCommand(states, previous = [], { full = false, host = '', port = LIVE_PORT, legacy = false } = {}) {
  const parts = []
  states.forEach((state, index) => {
    if (full || previous[index] !== state) parts.push(`${index + 1}.${state}`)
  })
  if (!parts.length) return null
  const head = full ? `f ${host} ${port} ` : 's '
  return `Plugin ${legacy ? 'DiscoPilot' : PLUGIN_NAME} "${head}${parts.join('|')}"`
}

/**
 * Carry out a tile press. `controls` is the dashboard's own set of actions,
 * so a press on the console and a click in the app are the same thing.
 * @returns {boolean} whether the action was known
 */
export function applyPress(action, controls) {
  if (!action || !TILES.some(t => t.action === action)) return false
  const [kind, arg] = action.split(':')
  if (kind === 'auto') controls.unlockGenre()
  else if (kind === 'lock' && GENRES.includes(arg)) controls.lockGenre(arg)
  else if (kind === 'next') controls.nextLook()
  else if (kind === 'drop') controls.drop()
  else if (kind === 'white') controls.toggleWhite()
  else if (kind === 'blackout') controls.toggleBlackout()
  else if (kind === 'freeze') controls.toggleFreeze()
  else if (kind === 'resync') controls.resync()
  else if (kind === 'layer' && LAYERS.includes(arg)) controls.toggleEffect(arg)
  else return false
  return true
}

// ── The console plugin ───────────────────────────────────────────────────────

export function layoutTiles(available) {
  return TILES.map(tile => {
    if (tile.id==='white' && available?.includes('noWhite')) return {...tile,id:'unused:white',label:'Unused',action:''}
    if (!tile.id.startsWith('layer:')) return tile
    const key = tile.id.slice(6)
    if (available && !available.includes(key)) return { ...tile, id: `unused:${key}`, label: 'Unused', action: '' }
    return tile
  })
}

// One empty macro backs all read-only cells. Never append MA objects from Lua.
export const layoutMacroCount = available => 1 + layoutTiles(available).filter(t => t.action).length
const layerMask = available => LAYERS.map(key => !available || available.includes(key) ? 1 : 0).join('')

// Each plugin embeds a fixed set of macros. A changed set needs its own
// objects, while another install of the same set must reconnect in place.
export function layoutIdentity(available) {
  if (!Array.isArray(available)) return { plugin: PLUGIN_NAME, layout: 'Disco Pilot Dinner', prefix: 'DPD ' }
  const noWhite = available.includes('noWhite')
  const mask = layerMask(available) + (noWhite ? 'N' : '')
  const initials = LAYERS.filter(k => available.includes(k)).map(k => k[0].toUpperCase()).join('')
  return { plugin: PLUGIN_NAME + mask, layout: 'Disco Pilot ' + (initials || 'Base') + (noWhite ? ' No White' : ''), prefix: 'DPD' + mask + ' ' }
}

function luaTiles(available) {
  const rows = layoutTiles(available).map((t) => `{'${t.id}','${t.label}','${t.action}',${t.x},${t.y},${t.w},${t.h}}`)
  return `{${rows.join(',')}}`
}

// `current()`: between refreshes the checked layout stays valid while every handle still points at the same objects.
// Contents are read in full on pairing and before removal, and per changed tile before it is painted: reading all of
// them on every 1.5 s refresh cost 47 hashes with nothing changed. No comments inside: it goes out as one command line.
const PLUGIN_LUA = String.raw`
${ownershipLua}
local HOST, PORT = '@HOST@', @PORT@
local TILES = @TILES@
local COLORS = @COLORS@
local LAYOUT_NAME, PREFIX = '@LAYOUT@', '@PREFIX@'
local QT, NUL = string.char(39), string.char(0)
local lastSeen, watching, session, frame, press = 0, false, nil, 0, 0

local function pad(s) return s .. string.rep(NUL, 4 - s:len() % 4) end
local function send(address, text, host, port)
  local udp = assert(require('socket').udp())
  local n, err = udp:sendto(pad(address) .. pad(',s') .. pad(text), host or HOST, port or PORT)
  udp:close()
  assert(n, err)
end

local GENERATION = '@TOKEN@'
local function guard()
  assert(Programmer():Parent().Name == 'Normal' and SelectionCount() == 0,'Leave Preview and clear selection')
  assert(DPContext_@TOKEN@ and DPContext_@TOKEN@(),'Show, pool or plugin changed. Reconnect in Setup.')
end
local function approved(...) return DPApprove_@TOKEN@(...) end
local function signature(o)
  local parts = {}
  local function value(v)
    local s = tostring(v)
    table.insert(parts,tostring(s:len()) .. ':' .. s)
  end
  local function walk(h)
    value(HandleToStr(h))
    value(h.Name)
    value(h.APPEARANCE)
    if h.Children then for _,child in ipairs(h:Children()) do walk(child) end end
  end
  walk(o)
  return table.concat(parts)
end
DPJournal_@TOKEN@ = DPJournal_@TOKEN@ or {}
local receipts, report = DPJournal_@TOKEN@, nil
local function verified(kind,n,o)
  local _,k = address(kind,n)
  return GetVar(vars,k)==stamp(o,GENERATION) and (not receipts[kind .. n] or receipts[kind .. n]==signature(o))
end
local function receipt(kind,n,o,silent)
  receipts[kind .. n] = signature(o)
  assert(DPRegister(kind,n,GENERATION),'Ownership journal unavailable')
  if report and not silent then report('step ' .. kind .. ' ' .. n) end
end

local function run(command)
  guard()
  local result = Cmd(command)
  assert(result == 'OK', command .. ': ' .. tostring(result))
end

local function number(o) return o and tonumber(tostring(o.No)) end
local function handle(h)
  if type(h) == 'string' then h = StrToHandle(h) end
  if h and IsObjectValid(h) then return h end
end

local function lookup(kind, no)
  local h = GetObject(kind .. ' ' .. no)
  if h and IsObjectValid(h) then
    assert(number(h) == no, 'Unexpected ' .. kind .. ' number')
    return h
  end
end

local function store(kind, no)
  local addr = kind .. ' ' .. no
  assert(not lookup(kind, no), addr .. ' occupied')
  run('Store ' .. addr .. ' /NoConfirmation')
  return assert(lookup(kind, no), 'Missing ' .. addr)
end

local function check(pool, names, deleting)
  local seen = {}
  for _, o in ipairs(pool:Children()) do
    if names[o.Name] then
      assert(deleting and not seen[o.Name] and names[o.Name] == number(o), 'Object conflict: ' .. o.Name)
      seen[o.Name] = true
    end
  end
  if deleting then
    for name in pairs(names) do assert(seen[name], 'Missing: ' .. name) end
  end
end

local function preflight(existing, L, M, A)
  local macroNames, appNames = { [PREFIX .. 'display'] = M }, {}
  local nextMacro = M + 1
  for i, t in ipairs(TILES) do
    appNames[PREFIX .. 'tile ' .. i] = A + i - 1
    if t[3] ~= '' then macroNames[PREFIX .. t[1]] = nextMacro nextMacro = nextMacro + 1 end
  end
  check(DataPool().Layouts, { [LAYOUT_NAME] = L }, existing)
  check(DataPool().Macros, macroNames, existing)
  check(ShowData().Appearances, appNames, existing)
  return nextMacro - 1, A + rawlen(TILES) - 1
end

local function command(action)
  return 'Lua ' .. string.char(34) .. 'DPPanel_@TOKEN@(' .. QT .. 'p @TOKEN@ ' .. action .. QT .. ')' .. string.char(34)
end

local function verifyMacro(m, t)
  local lines = m:Children()
  if t[3] == '' then
    assert(m.Name == PREFIX .. 'display' and rawlen(lines) == 0, 'Display macro changed')
  else
    assert(m.Name == PREFIX .. t[1] and rawlen(lines) == 1 and lines[1]:Get('Command') == command(t[3]), 'Macro changed: ' .. t[1])
  end
end

local function find()
  local layout
  for _, o in ipairs(DataPool().Layouts:Children()) do
    if o.Name == LAYOUT_NAME then assert(not layout, 'Duplicate layout name') layout = o end
  end
  if not layout then return end
  local kids = layout:Children()
  assert(rawlen(kids) == rawlen(TILES), 'Unexpected layout element count')
  local found = {layout = layout, elements = {}, apps = {}, macros = {}}
  for _, e in ipairs(kids) do
    local a = assert(handle(e.APPEARANCE), 'Missing appearance at element ' .. number(e))
    local i = tonumber(a.Name:match('^' .. PREFIX .. 'tile (%d+)$'))
    assert(i and TILES[i] and not found.elements[i], 'Unexpected appearance: ' .. a.Name)
    local m = assert(handle(e.OBJECT), 'Missing macro at tile ' .. i)
    local t = TILES[i]
    assert(tonumber(e.POSX)==t[4] and tonumber(e.POSY)==t[5] and tonumber(e.WIDTH)==t[6] and tonumber(e.HEIGHT)==t[7] and e.VISIBLE ~= false and e.ACTION ~= 'Edit','Tile moved, hidden or disabled: ' .. i)
    assert(verified('Appearance',number(a),a) and verified('Macro',number(m),m),'Tile dependency changed: ' .. i)
    verifyMacro(m,TILES[i])
    found.elements[i], found.apps[i], found.macros[i] = e, a, m
  end
  local M, A = number(found.macros[1]), number(found.apps[1])
  local nextMacro = M
  for i, t in ipairs(TILES) do
    if t[3] ~= '' then nextMacro = nextMacro + 1 end
    assert(number(found.macros[i]) == (t[3] == '' and M or nextMacro) and number(found.apps[i]) == A + i - 1, 'Tile assignment changed: ' .. t[1])
  end
  assert(verified('Layout',number(layout),layout),'Layout content changed')
  found.L, found.M, found.A, found.checked = number(layout), M, A, true
  return found
end

local cached
local function current()
  local f = cached
  local ok = f and IsObjectValid(f.layout) and f.layout.Name == LAYOUT_NAME and number(f.layout) == f.L
  local kids = ok and f.layout:Children()
  ok = ok and rawlen(kids) == rawlen(TILES)
  if ok then
    for i in ipairs(TILES) do
      local e,a,m = f.elements[i],f.apps[i],f.macros[i]
      if not (IsObjectValid(e) and IsObjectValid(a) and IsObjectValid(m) and handle(e.APPEARANCE) == a and handle(e.OBJECT) == m) then ok = false break end
    end
  end
  if not ok then cached = find() end
  return cached
end

local function paint(found, i, color, text)
  local a, e, rgb = found.apps[i], found.elements[i], COLORS[color]
  if not text or text == '' then text = TILES[i][2] end
  if e.CUSTOMTEXTTEXT == text and tonumber(a.BACKR) == rgb[1] and tonumber(a.BACKG) == rgb[2] and tonumber(a.BACKB) == rgb[3] and tonumber(a.BACKALPHA) == 255 then return end
  assert(DPContext_@TOKEN@ and DPContext_@TOKEN@(),'Panel context changed')
  if not found.checked then assert(verified('Layout',found.L,found.layout),'Layout content changed') found.checked = true end
  assert(verified('Appearance',number(a),a),'Tile dependency changed: ' .. i)
  if e.CUSTOMTEXTTEXT ~= text then e.CUSTOMTEXTTEXT = text end
  if a.BACKR ~= rgb[1] then a.BACKR = rgb[1] end
  if a.BACKG ~= rgb[2] then a.BACKG = rgb[2] end
  if a.BACKB ~= rgb[3] then a.BACKB = rgb[3] end
  if a.BACKALPHA ~= 255 then a.BACKALPHA = 255 end
  receipt('Layout',found.L,found.layout,true)
  receipt('Appearance',number(a),a,true)
  assert(e.CUSTOMTEXTTEXT == text and tonumber(a.BACKR) == rgb[1] and tonumber(a.BACKG) == rgb[2] and tonumber(a.BACKB) == rgb[3] and tonumber(a.BACKALPHA) == 255, 'Could not paint tile ' .. i)
end

local boot, pending, ticket, diagnostic, pendingPress
local function challenge()
  return tostring(math.random(10000000,99999999)) .. tostring(math.random(10000000,99999999))
end
local function fresh()
  return session and os.time() >= lastSeen and os.time() - lastSeen < 4
end
local function watch()
  if not watching then return end
  if not fresh() then
    watching, session, diagnostic, pendingPress = false, nil, nil, nil
    local found = find()
    if found then
      for i in ipairs(TILES) do paint(found, i, 4, 'STALE') end
    end
    return
  end
  Timer(watch, 0.5, 1)
end
local function display(list, full)
  if full then cached = nil end
  local found = assert(current(), 'Layout missing')
  if not full then found.checked = nil end
  local updates = {}
  for entry in list:gmatch('[^|]+') do
    local i, color, text = entry:match('^(%d+)%.(%d+)%.(.*)$')
    i, color = tonumber(i), tonumber(color)
    assert(TILES[i] and COLORS[color] and not updates[i], 'Invalid tile')
    updates[i] = {color, text}
  end
  for i in ipairs(TILES) do
    local u = assert(updates[i], 'Incomplete sync')
    paint(found, i, u[1], u[2])
  end
end

local function remove(L,M,A)
  local found = assert(find(), 'Layout missing')
  assert(found.L == L and found.M == M and found.A == A, 'Layout numbers changed')
  local lastM, lastA = preflight(true, L, M, A)
  local kept = {}
  local function drop(kind,n)
    guard()
    local ok,why = DPRemove(kind,n,'@TOKEN@')
    if not ok then table.insert(kept,kind .. ' ' .. n .. ' ' .. tostring(why)) end
    return ok
  end
  if drop('Layout',L) then
    for i = M,lastM do drop('Macro',i) end
    for i = A,lastA do drop('Appearance',i) end
  end
  return rawlen(kept) == 0 and 'removed' or ('retained ' .. table.concat(kept,', '))
end

local function build(M,A,L)
  guard()
  local _,layoutKey = address('Layout',L)
  local progress = layoutKey .. 'Step'
  local function inspect(kind,first,last)
    for no=first,last do
      local o = lookup(kind,no)
      local _,k = address(kind,no)
      assert(o and verified(kind,no,o) or not o and not GetVar(vars,k) and not receipts[kind .. no], 'Conflict at ' .. kind .. ' ' .. no)
    end
  end
  local lastMacro=M
  for _,t in ipairs(TILES) do if t[3]~='' then lastMacro=lastMacro+1 end end
  inspect('Layout',L,L)
  inspect('Macro',M,lastMacro)
  inspect('Appearance',A,A+rawlen(TILES)-1)
  local function ensure(kind,no,name,init)
    local obj = lookup(kind,no)
    if obj then
      assert(verified(kind,no,obj) and obj.Name == name,'Conflict at ' .. kind .. ' ' .. no)
    else
      local _,k=address(kind,no)
      assert(not GetVar(vars,k) and not receipts[kind .. no], 'Missing confirmed ' .. kind .. ' ' .. no)
      obj = store(kind,no)
      obj.Name = name
      if init then init(obj) end
      receipt(kind,no,obj)
    end
    return obj
  end
  local layout = ensure('Layout',L,LAYOUT_NAME)
  local displayMacro = ensure('Macro',M,PREFIX .. 'display')
  local macroNo = M
  for i,t in ipairs(TILES) do
    guard()
    local appNo = A+i-1
    local app = ensure('Appearance',appNo,PREFIX .. 'tile ' .. i,function(o)
      local rgb = COLORS[1]
      o.BACKR,o.BACKG,o.BACKB,o.BACKALPHA = rgb[1],rgb[2],rgb[3],255
    end)
    local m = displayMacro
    if t[3] ~= '' then
      macroNo = macroNo + 1
      m = ensure('Macro',macroNo,PREFIX .. t[1],function(o)
        if rawlen(o:Children()) == 0 then run('Store Macro ' .. macroNo .. ' /NoConfirmation') end
        local line = assert(o:Children()[1],'Missing macro line ' .. macroNo)
        line:Set('Command',command(t[3]))
      end)
    end
    verifyMacro(m,t)
    if rawlen(layout:Children()) < i then
      run('Assign Macro ' .. number(m) .. ' At Layout ' .. L)
      local kids = layout:Children()
      local e = kids[i]
      assert(rawlen(kids) == i and e and number(handle(e.OBJECT)) == number(m), 'Macro not assigned at tile ' .. i)
      e.POSX,e.POSY,e.WIDTH,e.HEIGHT = t[4],t[5],t[6],t[7]
      e.CUSTOMTEXTTEXT = t[2]
      e.CUSTOMTEXTSIZE,e.CUSTOMTEXTALIGNMENTH,e.CUSTOMTEXTALIGNMENTV = '14','Center','Center'
      e.VISIBILITYOBJECTNAME,e.VISIBILITYBAR,e.VISIBILITYVALUE,e.VISIBILITYINDICATORBAR = false,false,false,false
      receipt('Layout',L,layout)
      write(progress,GENERATION .. ':' .. i)
    end
    if GetVar(vars,progress)==GENERATION .. ':' .. i then
      local kids=layout:Children()
      local e=kids[i]
      assert(rawlen(kids)==i and e and number(handle(e.OBJECT))==number(m) and not handle(e.APPEARANCE),'Partial tile changed: ' .. i)
      run('Assign Appearance ' .. appNo .. ' At Layout ' .. L .. '.' .. number(e))
      assert(number(handle(e.APPEARANCE)) == appNo, 'Appearance not assigned at tile ' .. i)
      receipt('Layout',L,layout)
      DelVar(vars,progress)
    end
  end
  return assert(find(),'Missing layout')
end

local function Main(displayHandle,argument)
  local verb,rest = tostring(argument or ''):match('^(%S+)%s*(.*)$')
  if not verb then Printf('Disco Pilot @LAYOUT@. %s',fresh() and 'Connected' or 'Offline. Install or reconnect from Setup.') return end
  local ok,problem = pcall(function()
    if verb == 'p' then
      local action = rest:match('^@TOKEN@ (.+)$')
      if action and fresh() and current() then
        if diagnostic then send('@BUILT@',diagnostic .. ' key ' .. action) return end
        if pendingPress and action ~= 'blackout' then return end
        press = press+1
        pendingPress = press
        send('@PRESS@',session .. ' ' .. boot .. ' ' .. frame .. ' ' .. press .. ' ' .. action)
      end
    elseif verb == 'hello' then
      local id,host,port = rest:match('^(%w+) ([%d.]+) (9124)$')
      if not id then return end
      if fresh() and (session ~= id or HOST ~= host) then
        send('@SYNC@',id .. ' 0 0 error Controller busy',host,tonumber(port))
        return
      end
      if not pending or pending.id ~= id or pending.host ~= host or os.time() - pending.at >= 2 then
        pending = {id=id,host=host,boot=challenge(),at=os.time()}
      end
      send('@SYNC@',id .. ' ' .. pending.boot .. ' 0 challenge',host,tonumber(port))
    elseif verb == 'sync' then
      local id,key,seq,serial,result,list = rest:match('^(%w+) (%d+) (%d+) (%d+) ([aynr]) (.+)$')
      if not id then return end
      seq = tonumber(seq)
      if pending and pending.id == id and pending.boot == key and os.time()-pending.at < 2 and seq == 1 then
        if fresh() and (id ~= session or HOST ~= pending.host) then return end
        HOST,PORT,session,boot,frame,press,pending,pendingPress,diagnostic = pending.host,9124,id,key,0,0,nil,nil,nil
      elseif not fresh() or id ~= session or key ~= boot or seq <= frame then return end
      frame = seq
      lastSeen = 0
      local success,why = pcall(display,list,seq == 1)
      local ack = id .. ' ' .. key .. ' ' .. seq
      if not success then send('@SYNC@',ack .. ' error ' .. tostring(why)) return end
      if pendingPress then
        local accepted = tonumber(serial)==pendingPress and result=='y'
        paint(current(),@APP_TILE@,accepted and 2 or 3,accepted and 'ACCEPTED' or 'REJECTED')
      end
      pendingPress = nil
      lastSeen = os.time()
      if not watching then watching = true Timer(watch,0.5,1) end
      send('@SYNC@',ack .. ' ok')
    elseif verb == 'test' or verb == 'review' or verb == 'remove' or verb == 'build' then
      local request,host,port,M,A,L,proof = rest:match('^(%w+) ([%d.]+) (%d+) (%d+) (%d+) (%d+)%s*(%w*)$')
      if not request then return end
      local function reply(text) send('@BUILT@',request .. ' ' .. text,host,tonumber(port)) end
      local success,why = pcall(function()
        assert(not fresh(),'Disarm the active controller and wait four seconds')
        guard()
        M,A,L = tonumber(M),tonumber(A),tonumber(L)
        if verb == 'build' then
          assert(approved and approved(request,M,A,L),'Install from Disco Pilot Setup')
          report = reply
          local found = build(M,A,L)
          preflight(true,L,M,A)
          paint(found,@APP_TILE@,3,'WAITING FOR APP')
          reply('installed')
        else
          local found = assert(find(),'Layout missing')
          assert(found.L == L and found.M == M and found.A == A,'Layout moved')
          if verb == 'test' then
            HOST,PORT,session,diagnostic,lastSeen = host,tonumber(port),request,request,os.time()
            for i,t in ipairs(TILES) do paint(found,i,3,i == @APP_TILE@ and 'TEST ONLY' or t[2]) end
            if not watching then watching = true Timer(watch,0.5,1) end
            reply('display')
          elseif verb == 'review' then
            ticket = {id=challenge(),at=os.time(),host=host}
            reply('ticket ' .. ticket.id)
          else
            local t = ticket
            ticket = nil
            assert(t and t.id == proof and t.host == host and os.time()-t.at >= 0 and os.time()-t.at < 30,'Expired removal')
            reply(remove(L,M,A))
          end
        end
      end)
      if not success then reply('error ' .. tostring(why)) end
    else
      Printf('Disco Pilot. Open Setup for installation.')
    end
  end)
  if not ok then ErrPrintf('Disco Pilot: %s',tostring(problem)) end
end
return Main

`

function checkHost(host) {
  if (!/^[\w.:-]{1,64}$/.test(String(host))) throw new Error('The reply address must be plain text.')
  return String(host)
}

/** The plugin's Lua source. `host`/`port` are where presses are sent (this computer). */
export function pluginSource({ host = '127.0.0.1', port = LIVE_PORT, config = {} } = {}) {
  const live = { ...DEFAULT_LIVE_CONFIG, ...config }
  const identity = layoutIdentity(live.available)
  const values = {
    TOKEN: live.token && /^\w{1,40}$/.test(live.token) ? live.token : 'manual',
    HOST: checkHost(host),
    PORT: Number(port) || LIVE_PORT,
    TILES: luaTiles(live.available),
    COLORS: `{${COLOR_RGB.map((c) => `{${c.join(',')}}`).join(',')}}`,
    NAME: identity.plugin,
    LAYOUT: identity.layout,
    PREFIX: identity.prefix,
    PRESS: PRESS_ADDRESS,
    SYNC: SYNC_ADDRESS,
    APP_TILE: TILES.findIndex(t => t.id === 'app') + 1,
    MASK: layerMask(live.available),
    BUILT: BUILT_ADDRESS,
    MACROSTART: Math.max(1, Math.floor(Number(live.macroStart) || DEFAULT_LIVE_CONFIG.macroStart)),
    APPSTART: Math.max(1, Math.floor(Number(live.appearanceStart) || DEFAULT_LIVE_CONFIG.appearanceStart)),
  }
  return `${PLUGIN_LUA.trim().replace(/@(\w+)@/g, (_, key) => String(values[key]))}\n`
}

const installedName = (plugin,token) => token ? plugin+'_'+token.slice(0,8) : plugin
export function pluginXml(token, available) {
  const { plugin } = layoutIdentity(available)
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<GMA3 DataVersion="3.0.0.0">',
    `  <UserPlugin Name="${installedName(plugin,token)}" Author="Disco Pilot" Version="3.0.0.0">`,
    `    <ComponentLua Name="${installedName(plugin,token)}" FileName="${pluginFile(token, plugin)}.lua" />`,
    '  </UserPlugin>',
    '</GMA3>',
    '',
  ].join('\n')
}

export function buildCommand(config = {}) {
  const live = { ...DEFAULT_LIVE_CONFIG, ...config }
  const n = value => {
    const number = Number(value)
    if (!Number.isInteger(number) || number < 0 || number > 9999) throw Error('Use whole layout pool numbers from 0 to 9999.')
    return number
  }
  return `Plugin ${layoutIdentity(live.available).plugin} "build ${n(live.macroStart) || 1} ${n(live.appearanceStart) || 1} ${n(live.layout)}"`
}

export function removeCommand() {
  throw Error('Legacy layout removal is disabled. Review this generation in Setup.')
}

const INSTALLER_LUA = String.raw`
${ownershipLua}
local src,file,xml,request = ...
local pool = DataPool()
local function context()
  return Root().ManetSocket.Showfile == @SHOW@ and DataPool() == pool and tonumber(DataPool().No) == @POOL@
end
assert(context(),'Show or data pool changed')
assert(Programmer():Parent().Name == 'Normal' and SelectionCount() == 0,'Leave Preview and clear selection')
local plugins = pool.Plugins
local slot,L,M,A = @SLOT@,@L@,@M@,@A@
local q = string.char(34)
local function compatible(p)
  if not p or p.Name ~= '@NAME@' or p.Author ~= 'Disco Pilot' or p.Version ~= '3.0.0.0' or rawlen(p:Children()) ~= 1 then return false end
  local c = p:Children()[1]
  return c.Name == '@NAME@' and c:Get('Source') == src
end
for _,p in ipairs(plugins:Children()) do
  if p.Name:lower() == string.lower('@NAME@') then assert(tonumber(p.No) == slot,'Plugin name conflict') end
end
local existing = GetObject('Plugin ' .. slot)
if existing then assert(compatible(existing),'Plugin changed or source unavailable. No invocation.')
else
  assert(DPJournal_@TOKEN@ == nil,'Missing previously installed plugin')
  for _,range in ipairs({{'Layout',L,L},{'Macro',M,M+@MC@-1},{'Appearance',A,A+@AC@-1}}) do
    for i=range[2],range[3] do assert(not GetObject(range[1] .. ' ' .. i),'Occupied ' .. range[1] .. ' ' .. i) end
  end
  assert(slot <= plugins:MaxCount(),'No free plugin slot')
  assert(load(src))
  local dir = GetPath(Enums.PathType.CustomPluginLibrary,true) .. GetPathSeparator()
  local function write(ext,text)
    local path = dir .. file .. ext
    local old = io.open(path,'r')
    if old then
      local same = old:read('*a') == text
      old:close()
      assert(same,'File already exists')
    else
      local f = assert(io.open(path,'w'))
      assert(f:write(text)) assert(f:close())
    end
  end
  write('.lua',src)
  write('.xml',(xml:gsub(string.char(39),q)))
  assert(context() and not GetObject('Plugin ' .. slot),'Plugin destination changed')
  assert(Cmd('Import Plugin Library ' .. q .. file .. '.xml' .. q .. ' At Plugin ' .. slot) == 'OK','Plugin import failed')
end
local installed = GetObject('Plugin ' .. slot)
if not existing then assert(DPRegister('Plugin',slot,'@TOKEN@'),'Plugin receipt failed') end
assert(compatible(installed),'Plugin source changed or unreadable. No invocation.')
local _,pluginKey = address('Plugin',slot)
assert(GetVar(vars,pluginKey)==stamp(installed,'@TOKEN@'),'No exact plugin ownership receipt')
DPContext_@TOKEN@ = function()
  return context() and GetObject('Plugin ' .. slot) == installed and compatible(installed)
end
local active = true
DPApprove_@TOKEN@ = function(id,m,a,l)
  if not active or id ~= '@ID@' or m ~= M or a ~= A or l ~= L then return false end
  active = false
  return true
end
DPPanel_@TOKEN@ = function(arg)
  assert(DPContext_@TOKEN@(),'Plugin changed or source unavailable')
  assert(Cmd('Plugin ' .. slot .. ' ' .. q .. arg .. q) == 'OK','Could not invoke layout plugin')
end
DPPanel_@TOKEN@(request)
`
const flatten = lua => lua.trim().replace(/\s*\n\s*/g,' ')
const bytes = s => new TextEncoder().encode(s)
function transfer({ host, port, id, lua }) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.split('.').some(n => +n > 255) ||
      !Number.isInteger(port) || port < 1 || port > 65535 || !/^[a-f0-9]{32}$/.test(id)) throw Error('Invalid layout route or request.')
  const source = flatten(lua)
  if (/["\\]/.test(source) || source.includes(']===]')) throw Error('Unsafe layout transfer.')
  const buffer = 'DP_LAYOUT_' + id
  const commands = [`Lua "${buffer}={}"`]
  for (let i=0;i<source.length;i+=900) {
    commands.push(`Lua "${buffer}[${1+i/900}]=[===[${source.slice(i,i+900)}]===]"`)
  }
  const finish = flatten(`
    local function reply(text)
      local function pad(s) return s .. string.rep(string.char(0),4-s:len()%4) end
      local udp=require('socket').udp()
      udp:sendto(pad('${BUILT_ADDRESS}') .. pad(',s') .. pad('${id} ' .. text), '${host}', ${port})
      udp:close()
    end
    local ok,err=pcall(function()
      local t=table.concat(${buffer})
      assert(t:len()==${bytes(source).length},'Incomplete layout transfer. Try again.')
      assert(load(t))(reply)
    end)
    ${buffer}=nil
    if not ok then reply('error ' .. tostring(err)) end
  `)
  commands.push(`Lua "${finish}"`)
  if (commands.some(c => bytes(c).length > 1500)) throw Error('Layout command too long.')
  return commands
}

export function previewLayout({ host, port = LIVE_PORT, config, show, id }) {
  const identity = layoutIdentity(config.available)
  const [,m,a,l] = buildCommand(config).match(/build (\d+) (\d+) (\d+)/)
  return transfer({host,port,id,lua:`
    local reply = ...
    assert(Root().ManetSocket.Showfile == string.char(${bytes(show).join(',')}),'Show changed')
    local pool = DataPool()
    local function free(p,start,count,name)
      local used = {}
      for _,o in ipairs(p:Children()) do
        assert(not name or o.Name:lower() ~= name:lower(),'Name occupied. Reconnect the matching generation.')
        used[tonumber(o.No)] = true
      end
      local i = start
      while i < start+count do
        if used[i] then start = i+1 end
        i = i+1
      end
      assert(i-1 <= p:MaxCount() and i <= 10000,'No free block ahead in ' .. p.Name)
      return start
    end
    local M = free(pool.Macros,${m},${layoutMacroCount(config.available)})
    local A = free(ShowData().Appearances,${a},${TILES.length})
    local L = free(pool.Layouts,${Math.max(+l,1)},1,'${identity.layout}')
    local P = free(pool.Plugins,1,1,nil)
    for _,p in ipairs({pool.Macros,ShowData().Appearances}) do
      for _,o in ipairs(p:Children()) do assert(o.Name:sub(1,${identity.prefix.length}) ~= '${identity.prefix}','Name conflict at ' .. o.Name) end
    end
    reply('plan ' .. pool.No .. ' ' .. P .. ' ' .. L .. ' ' .. M .. ' ' .. A)
  `})
}
export function parsePreview(text,config) {
  const [verb,pool,slot,layout,m,a,...extra] = text.split(' ')
  if (verb !== 'plan' || extra.length || ![pool,slot,layout,m,a].every(n=>/^[1-9]\d{0,3}$/.test(n))) throw Error('Invalid layout preview.')
  const {available,token} = config
  if (+m+layoutMacroCount(available)>10000 || +a+TILES.length>10000) throw Error('Layout block exceeds the pool range.')
  return {protocol:3,token,available,slot:+slot,pool:+pool,plugin:layoutIdentity(available).plugin,layout:+layout,
    macros:[+m,+m+layoutMacroCount(available)-1], appearances:[+a,+a+TILES.length-1], status:'planned',steps:[]}
}

export function installCommands({host,port=LIVE_PORT,config,show,id,record}) {
  if (!record || record.token !== config.token || !/^[a-f0-9]{32}$/.test(record.token) ||
    ![record.slot,record.layout,record.macros[0],record.appearances[0],record.pool].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=9999)) {
    throw Error('Preview the layout before installation.')
  }
  const {token,slot,pool,layout,macros,appearances,available} = record
  const identity = layoutIdentity(available)
  const file = pluginFile(token,identity.plugin)
  const source = flatten(pluginSource({config:{available,token}}))
  const xml = pluginXml(token,available).replace(/"/g,"'").replace(/\n/g,' ')
  const values = {NAME:installedName(identity.plugin,token),TOKEN:token,ID:id,POOL:pool,SHOW:`string.char(${bytes(show).join(',')})`,
    SLOT:slot,L:layout,M:macros[0],A:appearances[0],MC:layoutMacroCount(available),AC:TILES.length}
  const installer = INSTALLER_LUA.replace(/@(\w+)@/g,(_,key)=>String(values[key]))
  const request = `build ${id} ${checkHost(host)} ${port} ${macros[0]} ${appearances[0]} ${layout}`
  return transfer({host,port,id,lua:`
    local function install(...)
      ${installer}
    end
    install([==[${source}]==],'${file}',[==[${xml}]==],'${request}')
  `})
}
/** `/dp/built` answer → the numbers the plugin chose. */
export function parseBuilt(text) {
  const n = String(text ?? '').trim().split(/\s+/).map(Number)
  if (n.length !== 5 || n.some((x) => !Number.isSafeInteger(x) || x < 1)) return null
  if (n[2] < n[1] || n[4] < n[3]) return null
  return { layout: n[0], macros: [n[1], n[2]], appearances: [n[3], n[4]] }
}
