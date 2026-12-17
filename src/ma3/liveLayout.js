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
export const KEEPALIVE_MS = 10000

export const DEFAULT_LIVE_CONFIG = {
  macroStart: 901, // first free block at or after this number is used
  appearanceStart: 901,
  layout: 0, // 0 = first free layout
}

/** The live-layout numbers out of the session's show settings. */
export function liveConfig(show = {}, plan) {
  return {
    macroStart: show.liveMacroStart ?? DEFAULT_LIVE_CONFIG.macroStart,
    appearanceStart: show.liveAppearanceStart ?? DEFAULT_LIVE_CONFIG.appearanceStart,
    available: plan ? Object.keys(plan.sequences).filter((key) => plan.sequences[key] != null) : null,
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
  return String(text ?? '').replace(/[^\x20-\x7e\xa0-\xff]/g, '').replace(/["|;\\]/g, '').trim().slice(0, 24)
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

// Each frame is self-contained, so dropped datagrams and queue clears cannot
// leave one tile stuck. The plugin compares each property before writing it.
function checkedPlugin(plugin = PLUGIN_NAME) {
  if (typeof plugin !== 'string' || !/^DiscoPilotDinner(?:[01]{4})?$/.test(plugin)) throw Error('Invalid layout plugin.')
  return plugin
}

export function syncCommand(states, { token, session, frame, host, port = LIVE_PORT, plugin }) {
  if (typeof token !== 'string' || !/^\w{1,40}$/.test(token) || !/^[a-f0-9]{32}$/.test(session) ||
      !Number.isSafeInteger(frame) || frame < 1 || states.length !== TILES.length ||
      !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.split('.').some(n => +n > 255) ||
      !Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid layout sync settings.')
  const list = states.map((state, index) => `${index + 1}.${state}`).join('|')
  return `Plugin '${checkedPlugin(plugin)}' "sync ${token} ${session} ${frame} ${host} ${port} ${list}"`
}

// An explicit setup check paints only a test card. It never arms the show
// or starts forwarding button presses from the console.
export function layoutTestCommand(record, host, session) {
  const states = layoutTiles(record.available).map(t => {
    if (t.id === 'app') return `${COLORS.on}.SYNC TEST OK`
    if (t.id === 'look') return `${COLORS.warn}.DISARMED`
    return `${COLORS.idle}.${t.label}`
  })
  return syncCommand(states, { token: record.token, plugin: record.plugin, session, frame: 1, host }).replace('"sync ', '"test ')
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
  const mask = layerMask(available)
  const initials = LAYERS.filter(k => available.includes(k)).map(k => k[0].toUpperCase()).join('')
  return { plugin: PLUGIN_NAME + mask, layout: 'Disco Pilot ' + (initials || 'Base'), prefix: 'DPD' + mask + ' ' }
}

function luaTiles(available) {
  const rows = layoutTiles(available).map((t) => `{'${t.id}','${t.label}','${t.action}',${t.x},${t.y},${t.w},${t.h}}`)
  return `{${rows.join(',')}}`
}

const PLUGIN_LUA = String.raw`
local HOST, PORT = '@HOST@', @PORT@
local TILES = @TILES@
local COLORS = @COLORS@
local LAYOUT_NAME, PREFIX = '@LAYOUT@', '@PREFIX@'
local QT, NUL = string.char(39), string.char(0)
local lastSeen, watching, session, frame, press = 0, false, nil, 0, 0

local function pad(s) return s .. string.rep(NUL, 4 - s:len() % 4) end
local function send(address, text)
  local udp = assert(require('socket').udp())
  local n, err = udp:sendto(pad(address) .. pad(',s') .. pad(text), HOST, PORT)
  udp:close()
  assert(n, err)
end

local function run(command)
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

local function freeBlock(pool, from, count)
  local used = {}
  for _, o in ipairs(pool:Children()) do used[number(o)] = true end
  local start = math.max(1, from)
  local i = start
  while i < start + count do
    if used[i] then start = i + 1 end
    i = i + 1
  end
  assert(i - 1 <= pool:MaxCount(), 'No free block in ' .. pool.Name)
  return start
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
  return 'Plugin ' .. QT .. '@NAME@' .. QT .. ' ' .. QT .. 'p @TOKEN@ ' .. action .. QT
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
    verifyMacro(m, TILES[i])
    found.elements[i], found.apps[i], found.macros[i] = e, a, m
  end
  local M, A = number(found.macros[1]), number(found.apps[1])
  local nextMacro = M
  for i, t in ipairs(TILES) do
    if t[3] ~= '' then nextMacro = nextMacro + 1 end
    assert(number(found.macros[i]) == (t[3] == '' and M or nextMacro) and number(found.apps[i]) == A + i - 1, 'Tile assignment changed: ' .. t[1])
  end
  found.L, found.M, found.A = number(layout), M, A
  return found
end

local function paint(found, i, color, text)
  local a, e, rgb = found.apps[i], found.elements[i], COLORS[color]
  if not text or text == '' then text = TILES[i][2] end
  if e.CUSTOMTEXTTEXT ~= text then e.CUSTOMTEXTTEXT = text end
  if a.BACKR ~= rgb[1] then a.BACKR = rgb[1] end
  if a.BACKG ~= rgb[2] then a.BACKG = rgb[2] end
  if a.BACKB ~= rgb[3] then a.BACKB = rgb[3] end
  if a.BACKALPHA ~= 255 then a.BACKALPHA = 255 end
  assert(e.CUSTOMTEXTTEXT == text and tonumber(a.BACKR) == rgb[1] and tonumber(a.BACKG) == rgb[2] and tonumber(a.BACKB) == rgb[3] and tonumber(a.BACKALPHA) == 255, 'Could not paint tile ' .. i)
end

local function watch()
  if not watching then return end
  if os.time() - lastSeen > 25 then
    watching, session = false, nil
    local found = find()
    if found then paint(found, @APP_TILE@, 4, 'APP LOST') end
    return
  end
  Timer(watch, 5, 1)
end

local function status(list, full, test)
  local found = assert(find(), 'Layout missing')
  local updates = {}
  for entry in list:gmatch('[^|]+') do
    local i, color, text = entry:match('^(%d+)%.(%d+)%.(.*)$')
    i, color = tonumber(i), tonumber(color)
    assert(TILES[i] and COLORS[color] and not updates[i], 'Invalid tile')
    updates[i] = {color, text}
  end
  for i in ipairs(TILES) do
    local u = updates[i]
    if full then assert(u, 'Incomplete sync') end
    if u then paint(found, i, u[1], u[2]) end
  end
  if test then lastSeen, watching, session = 0, false, nil return end
  lastSeen = os.time()
  if not watching then watching = true Timer(watch, 5, 1) end
end

local function remove(L, M, A)
  local found = assert(find(), 'Layout missing')
  assert(found.L == L and found.M == M and found.A == A, 'Layout numbers changed')
  local lastM, lastA = preflight(true, L, M, A)
  session, lastSeen, watching = nil, 0, false
  run('Delete Layout ' .. L .. ' /NoConfirmation')
  for i = M, lastM do run('Delete Macro ' .. i .. ' /NoConfirmation') end
  for i = A, lastA do run('Delete Appearance ' .. i .. ' /NoConfirmation') end
  preflight(false, L, M, A)
  send('@BUILT@', '@TOKEN@ removed ' .. L .. ' ' .. M .. ' ' .. A)
end

local function build(macroStart, appStart, layoutNo)
  local last = preflight(false, layoutNo, macroStart, appStart)
  local M = freeBlock(DataPool().Macros, macroStart, last - macroStart + 1)
  local A = freeBlock(ShowData().Appearances, appStart, rawlen(TILES))
  local L = layoutNo
  if L < 1 or lookup('Layout', L) then L = freeBlock(DataPool().Layouts, 1, 1) end
  assert(L <= DataPool().Layouts:MaxCount(), 'Layout number out of range')
  assert(SelectionCount() == 0, 'Clear the fixture selection before installing')
  local layout = store('Layout', L)
  assert(rawlen(layout:Children()) == 0, 'New layout is not empty')
  layout.Name = LAYOUT_NAME
  local display = store('Macro', M)
  display.Name = PREFIX .. 'display'
  local macroNo = M
  for i, t in ipairs(TILES) do
    local appNo = A + i - 1
    local app = store('Appearance', appNo)
    app.Name = PREFIX .. 'tile ' .. i
    local m = display
    if t[3] ~= '' then
      macroNo = macroNo + 1
      m = store('Macro', macroNo)
      m.Name = PREFIX .. t[1]
      if rawlen(m:Children()) == 0 then run('Store Macro ' .. macroNo .. ' /NoConfirmation') end
      local line = assert(m:Children()[1], 'Missing macro line ' .. macroNo)
      line:Set('Command', command(t[3]))
    end
    verifyMacro(m, t)
    run('Assign Macro ' .. number(m) .. ' At Layout ' .. L)
    local kids = layout:Children()
    local e = kids[i]
    assert(rawlen(kids) == i and e and number(handle(e.OBJECT)) == number(m), 'Macro not assigned at tile ' .. i)
    e.POSX, e.POSY, e.WIDTH, e.HEIGHT = t[4], t[5], t[6], t[7]
    e.CUSTOMTEXTTEXT = t[2]
    e.CUSTOMTEXTSIZE, e.CUSTOMTEXTALIGNMENTH, e.CUSTOMTEXTALIGNMENTV = '14', 'Center', 'Center'
    e.VISIBILITYOBJECTNAME, e.VISIBILITYBAR, e.VISIBILITYVALUE, e.VISIBILITYINDICATORBAR = false, false, false, false
    run('Assign Appearance ' .. appNo .. ' At Layout ' .. L .. '.' .. number(e))
    assert(number(handle(e.APPEARANCE)) == appNo, 'Appearance not assigned at tile ' .. i)
    local rgb = COLORS[1]
    app.BACKR, app.BACKG, app.BACKB, app.BACKALPHA = rgb[1], rgb[2], rgb[3], 255
  end
  return assert(find(), 'Missing layout')
end

local function Main(display, argument)
  local verb, rest = tostring(argument or 'build'):match('^(%S+)%s*(.*)$')
  local request, ack = '@TOKEN@', nil
  local ok, problem = pcall(function()
    if verb == 'p' then
      local action = rest:match('^@TOKEN@ (.+)$')
      if action and os.time() - lastSeen <= 25 then
        press = press + 1
        send('@PRESS@', session and (session .. ' ' .. press .. ' ' .. action) or action)
      end
    elseif verb == 'sync' or verb == 'test' then
      local id, seq, host, port, list = rest:match('^@TOKEN@ (%w+) (%d+) ([%d.]+) (%d+) (.+)$')
      if not id then return end
      HOST, PORT = host, tonumber(port)
      ack = id .. ' ' .. seq
      seq = tonumber(seq)
      if session == id and seq <= frame then return end
      status(list, true, verb == 'test')
      if verb == 'sync' then session, frame = id, seq end
      send('@SYNC@', ack .. ' ok')
    elseif verb == 's' then
      if not session then status(rest, false) end
    elseif verb == 'f' then
      local host, port, list = rest:match('^(%S+) (%d+) (.*)$')
      if host and not session then HOST, PORT = host, tonumber(port) status(list, true) end
    elseif verb == 'build' then
      local m, a, l, id, host, port, mask = rest:match('^(%d+) (%d+) (%d+) (%w+) ([%d.]+) (%d+) (%d+)$')
      if id then
        request, HOST, PORT = id, host, tonumber(port)
        assert(mask == '@MASK@', 'Installed layer buttons differ from this setup')
      else
        m, a, l = rest:match('^(%d+) (%d+) (%d+)$')
      end
      assert(Programmer():Parent().Name ~= 'Preview', 'Leave Preview before installing')
      local found = find()
      local state = found and 'linked' or 'built'
      if not found then found = build(tonumber(m) or @MACROSTART@, tonumber(a) or @APPSTART@, tonumber(l) or 0) end
      local L, M, A = found.L, found.M, found.A
      local lastM, lastA = preflight(true, L, M, A)
      if state == 'built' then paint(found, @APP_TILE@, 3, 'WAITING FOR APP') end
      local summary = string.format('%d %d %d %d %d', L, M, lastM, A, lastA)
      Printf('Disco Pilot: Layout %d, Macros %d-%d, Appearances %d-%d', L, M, lastM, A, lastA)
      send('@BUILT@', request .. ' ' .. state .. ' @TOKEN@ ' .. summary)
    elseif verb == 'remove_@TOKEN@' then
      local L, M, A = rest:match('^(%d+) (%d+) (%d+)$')
      remove(tonumber(L), tonumber(M), tonumber(A))
    else
      error('Unknown layout request')
    end
  end)
  if not ok then
    ErrPrintf('Disco Pilot: %s', tostring(problem))
    if ack then send('@SYNC@', ack .. ' error ' .. tostring(problem)) end
    if verb == 'build' or verb == 'remove_@TOKEN@' then send('@BUILT@', request .. ' error ' .. tostring(problem)) end
  end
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

export function pluginXml(token, available) {
  const { plugin } = layoutIdentity(available)
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<GMA3 DataVersion="2.0.0.0">',
    `  <UserPlugin Name="${plugin}" Author="Disco Pilot" Version="2.0.0.0">`,
    `    <ComponentLua Name="${plugin}" FileName="${pluginFile(token, plugin)}.lua" />`,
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

export function removeCommand(record) {
  const numbers = [record?.layout, record?.macros?.[0], record?.appearances?.[0]]
  if (!numbers.every((n) => Number.isSafeInteger(n) && n > 0)) throw Error('Missing layout build record.')
  if (!/^\w{1,40}$/.test(record.token)) throw Error('Missing layout identifier.')
  const name = record.protocol === 2 ? `'${checkedPlugin(record.plugin)}'` : record.plugin === PLUGIN_NAME ? PLUGIN_NAME : 'DiscoPilot'
  return `Plugin ${name} "remove_${record.token} ${numbers.join(' ')}"`
}

// Each upload owns a separate staging buffer. Import never reuses a filename
// or an occupied slot. A compatible plugin can re-link after lost replies,
// profile changes or explicit layout removal without importing it a second time.
const INSTALLER_LUA = String.raw`
local src, file, xml, request = ...
@SHOW_GUARD@
assert(Programmer():Parent().Name ~= 'Preview', 'Leave Preview before installing')
local plugins = DataPool().Plugins
local slot, used, existing = 1, {}, nil
local q = string.char(34)
local function compatible(p)
  return p.Name == '@NAME@' and p.Author == 'Disco Pilot' and p.Version == '2.0.0.0' and rawlen(p:Children()) == 1 and p:Children()[1].Name == '@NAME@'
end
for _, p in ipairs(plugins:Children()) do
  if p.Name:lower() == string.lower('@NAME@') then
    assert(not existing and compatible(p), 'Conflicting or older @NAME@ plugin. Existing plugin kept.')
    existing = p.No
  end
  used[p.No] = true
end
if existing then
  slot = existing
else
  assert(SelectionCount() == 0, 'Clear the fixture selection before installing')
  for _,o in ipairs(DataPool().Layouts:Children()) do assert(o.Name ~= '@LAYOUT@', 'Layout already exists without its plugin') end
  while used[slot] do slot = slot + 1 end
  assert(slot <= plugins:MaxCount() and not GetObject('Plugin ' .. slot), 'No free plugin slot')
  assert(load(src))
  local dir = GetPath(Enums.PathType.CustomPluginLibrary, true) .. GetPathSeparator()
  for _, ext in ipairs({'.lua','.xml'}) do
    local f = io.open(dir .. file .. ext, 'r')
    if f then f:close() error('File already exists') end
  end
  local function write(ext, text)
    local f = assert(io.open(dir .. file .. ext, 'w'))
    assert(f:write(text)) assert(f:close())
  end
  write('.lua', src)
  write('.xml', (xml:gsub(string.char(39), q)))
  assert(Cmd('Import Plugin Library ' .. q .. file .. '.xml' .. q .. ' At Plugin ' .. slot) == 'OK', 'Plugin import failed')
end
local imported = assert(GetObject('Plugin ' .. slot), 'Plugin did not load')
assert(compatible(imported), 'Check imported plugin in slot ' .. slot)
assert(Cmd('Plugin ' .. slot .. ' ' .. q .. request .. q) == 'OK', 'Could not start layout plugin')
`

const flatten = (lua) => lua.trim().replace(/\s*\n\s*/g, ' ')
const SOURCE_PIECE = 900
const bytes = s => new TextEncoder().encode(s)

export function installCommands({ host = '127.0.0.1', port = LIVE_PORT, config = {}, show } = {}) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.split('.').some(n => +n > 255) ||
      !Number.isInteger(port) || port < 1 || port > 65535) throw Error('Use a valid IPv4 reply address and UDP port.')
  const identity = layoutIdentity(config.available)
  const file = pluginFile(config.token, identity.plugin)
  const token = config.token || 'manual'
  const buffer = 'DP_LAYOUT_' + token
  const source = flatten(pluginSource({ host, port, config }))
  const xml = pluginXml(config.token, config.available).replace(/"/g, "'").replace(/\n/g, ' ')
  const guard = show ? `assert(Root().ManetSocket.Showfile == string.char(${bytes(show).join(',')}), 'Console show changed')` : ''
  const installer = flatten(INSTALLER_LUA).replaceAll('@NAME@', identity.plugin)
    .replace('@LAYOUT@', identity.layout).replace('@SHOW_GUARD@', guard)
  const request = `${buildCommand(config).split('"')[1]} ${token} ${checkHost(host)} ${Number(port)} ${layerMask(config.available)}`
  const commands = [`Lua "${buffer}={}"`]
  const payload = installer + source
  for (let i = 0; i < payload.length; i += SOURCE_PIECE) {
    commands.push(`Lua "${buffer}[${1 + i / SOURCE_PIECE}]=[==[${payload.slice(i, i + SOURCE_PIECE)}]==]"`)
  }
  const finish = flatten(`
    local ok,err=pcall(function()
      local t=table.concat(${buffer})
      assert(t:len()==${bytes(payload).length},'Incomplete layout transfer. Try again.')
      local n=${bytes(installer).length}
      assert(load(t:sub(1,n)))(t:sub(n+1),'${file}',[[${xml}]],'${request}')
    end)
    ${buffer}=nil
    if not ok then
      local function pad(s) return s .. string.rep(string.char(0),4-s:len()%4) end
      local udp=require('socket').udp()
      udp:sendto(pad('${BUILT_ADDRESS}') .. pad(',s') .. pad('${token} error ' .. tostring(err)), '${host}', ${Number(port)})
      udp:close()
    end
  `)
  commands.push(`Lua "${finish}"`)
  if (commands.some(c => bytes(c).length > 1500)) throw Error('Layout command too long.')
  return commands
}

/** `/dp/built` answer → the numbers the plugin chose. */
export function parseBuilt(text) {
  const n = String(text ?? '').trim().split(/\s+/).map(Number)
  if (n.length !== 5 || n.some((x) => !Number.isSafeInteger(x) || x < 1)) return null
  if (n[2] < n[1] || n[4] < n[3]) return null
  return { layout: n[0], macros: [n[1], n[2]], appearances: [n[3], n[4]] }
}

export function parseLayoutReply(payload, available) {
  const match = /^(built|linked) (\w{1,40}) (\d+ \d+ \d+ \d+ \d+)$/.exec(payload)
  if (!match) return null
  const built = parseBuilt(match[3])
  if (!built || built.macros[1] - built.macros[0] + 1 !== layoutMacroCount(available) ||
      built.appearances[1] - built.appearances[0] + 1 !== TILES.length) return null
  return { ...built, token: match[2], protocol: 2, plugin: layoutIdentity(available).plugin, available, linked: match[1] === 'linked' }
}
