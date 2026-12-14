/**
 * Live layout — a Layout on the console that shows what Disco Pilot is doing
 * and lets the operator steer it from the console screen.
 *
 * Console side: one plugin ("DiscoPilot") stored in the show. It builds a
 * Layout of tiles; every tile has its own appearance (its colour) and custom
 * text. Press tiles are macros that call the plugin, which sends the press
 * straight to the app as an OSC message over UDP (`/dp/press`), so the
 * console needs no OSC output line.
 *
 * App side: the dashboard sends the tile states as one command
 * (`Plugin DiscoPilot "s …"`), only when something changed, plus the whole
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
const pluginFile = token => {
  if (!token) return PLUGIN_NAME
  if (!/^\w{1,40}$/.test(token)) throw Error('Invalid layout identifier.')
  return PLUGIN_NAME + '_' + token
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
  return String(text ?? '').replace(/[^\x20-\x7e\xa0-\xff]/g, '').replace(/["|\\]/g, '').trim().slice(0, 24)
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
  const [kind, arg] = String(action ?? '').trim().split(':')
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

function luaTiles(available) {
  const rows = layoutTiles(available).map((t) => `{'${t.id}','${t.label}','${t.action}',${t.x},${t.y},${t.w},${t.h}}`)
  return `{${rows.join(',')}}`
}

const PLUGIN_LUA = String.raw`
local HOST, PORT = '@HOST@', @PORT@
local TILES = @TILES@
local COLORS = @COLORS@
local LAYOUT_NAME, PREFIX = 'Disco Pilot Dinner', 'DPD '
local QT, NUL = string.char(34), string.char(0)
local cache = nil
local lastSeen, watching = 0, false

local function pad(s) return s .. string.rep(NUL, 4 - s:len() % 4) end

local function send(address, text)
  local ok, socket = pcall(require, 'socket')
  if not ok then ErrPrintf('Disco Pilot: no network library on this console') return end
  local udp = socket.udp()
  udp:sendto(pad(address) .. pad(',s') .. pad(text), HOST, PORT)
  udp:close()
end

local function byName(pool, name)
  for _, o in ipairs(pool:Children()) do
    if o.Name == name then return o end
  end
  return nil
end

local function find()
  if cache and IsObjectValid(cache.layout) then return cache end
  cache = nil
  local layout = byName(DataPool().Layouts, LAYOUT_NAME)
  if not layout then return nil end
  local found = { layout = layout, elements = layout:Children(), apps = {} }
  local wanted = {}
  for i = 1, rawlen(TILES) do wanted[PREFIX .. 'tile ' .. i] = i end
  for _, a in ipairs(ShowData().Appearances:Children()) do
    local i = wanted[a.Name]
    if i then found.apps[i] = a end
  end
  cache = found
  return found
end

local function paint(found, i, color, text)
  local app, element, rgb = found.apps[i], found.elements[i], COLORS[color]
  if app and rgb then
    app.BackR, app.BackG, app.BackB, app.BackAlpha = rgb[1], rgb[2], rgb[3], 255
  end
  if element and text and text ~= '' then element.CustomTextText = text end
end

local function appTile()
  for i, t in ipairs(TILES) do
    if t[1] == 'app' then return i end
  end
end

local function watch()
  if os.time() - lastSeen > 25 then
    watching = false
    local found = find()
    if found then paint(found, appTile(), 4, 'APP LOST') end
    return
  end
  Timer(watch, 5, 1)
end

local function status(list)
  lastSeen = os.time()
  if not watching then
    watching = true
    Timer(watch, 5, 1)
  end
  local found = find()
  if not found then return end
  for entry in list:gmatch('[^|]+') do
    local i, color, text = entry:match('^(%d+)%.(%d+)%.(.*)$')
    if i then paint(found, tonumber(i), tonumber(color), text) end
  end
end

local function freeBlock(pool, from, count)
  local used = {}
  for _, o in ipairs(pool:Children()) do used[o.No] = true end
  local start = math.max(1, from)
  local i = start
  while i < start + count do
    if used[i] then
      start = i + 1
      i = start
    else
      i = i + 1
    end
  end
  return start
end

local function run(command)
  local result = Cmd(command)
  if result ~= 'OK' then error(command .. ': ' .. tostring(result)) end
end

local function check(pool, names, deleting)
  local seen = {}
  for _, o in ipairs(pool:Children()) do
    if names[o.Name] then
      assert(deleting and not seen[o.Name] and names[o.Name] == o.No, 'Object conflict: ' .. o.Name)
      seen[o.Name] = true
    end
  end
  if deleting then
    for name in pairs(names) do assert(seen[name], 'Missing: ' .. name) end
  end
end

local function preflight(deleting, L, M, A)
  local macroNames, appNames = {}, {}
  local nextMacro = M
  for i, t in ipairs(TILES) do
    appNames[PREFIX .. 'tile ' .. i] = A + i - 1
    if t[3] ~= '' then macroNames[PREFIX .. t[1]] = nextMacro nextMacro = nextMacro + 1 end
  end
  check(DataPool().Layouts, { [LAYOUT_NAME] = L }, deleting)
  check(DataPool().Macros, macroNames, deleting)
  check(ShowData().Appearances, appNames, deleting)
  return nextMacro - 1, A + rawlen(TILES) - 1
end

local function remove(L, M, A)
  assert(L and M and A, 'Removal needs a build record')
  local lastM, lastA = preflight(true, L, M, A)
  cache = nil
  run('Delete Layout ' .. L .. ' /NoConfirmation')
  for i = M, lastM do run('Delete Macro ' .. i .. ' /NoConfirmation') end
  for i = A, lastA do run('Delete Appearance ' .. i .. ' /NoConfirmation') end
  preflight(false, L, M, A)
  send('@BUILT@', '@TOKEN@ removed ' .. L .. ' ' .. M .. ' ' .. A)
end

local function build(macroStart, appStart, layoutNo)
  preflight(false, layoutNo, macroStart, appStart)
  local count, presses = rawlen(TILES), 0
  for _, t in ipairs(TILES) do
    if t[3] ~= '' then presses = presses + 1 end
  end
  local macros, apps = DataPool().Macros, ShowData().Appearances
  local M = freeBlock(macros, macroStart, presses)
  local A = freeBlock(apps, appStart, count)
  local L = layoutNo
  if L < 1 or DataPool().Layouts[L] then L = freeBlock(DataPool().Layouts, 1, 1) end

  run('Store Layout ' .. L)
  local layout = DataPool().Layouts[L]
  layout.Name = LAYOUT_NAME
  local macroNo = M
  for i, t in ipairs(TILES) do
    local appNo = A + i - 1
    run('Store Appearance ' .. appNo)
    local app, rgb = apps[appNo], COLORS[1]
    app.Name = PREFIX .. 'tile ' .. i
    app.BackR, app.BackG, app.BackB, app.BackAlpha = rgb[1], rgb[2], rgb[3], 255

    local element
    if t[3] == '' then
      element = layout:Append()
    else
      run('Store Macro ' .. macroNo)
      local macro = macros[macroNo]
      macro.Name = PREFIX .. t[1]
      macro:Append().Command = 'Plugin @NAME@ ' .. QT .. 'p ' .. t[3] .. QT
      run('Assign Macro ' .. macroNo .. ' At Layout ' .. L)
      element = layout:Children()[i]
      macroNo = macroNo + 1
    end
    element.PosX, element.PosY, element.Width, element.Height = t[4], t[5], t[6], t[7]
    element.CustomTextText = t[2]
    element.VisibilityObjectName = 'Hidden'
    element.VisibilityBar = 'Hidden'
    element.VisibilityValue = 'Hidden'
    element.VisibilityIndicatorBar = 'Hidden'
    run('Assign Appearance ' .. appNo .. ' At Layout ' .. L .. '.' .. i)
  end
  preflight(true, L, M, A)
  local summary = string.format('%d %d %d %d %d', L, M, M + presses - 1, A, A + count - 1)
  Printf('Disco Pilot: Layout %d, Macros %d-%d, Appearances %d-%d', L, M, M + presses - 1, A, A + count - 1)
  send('@BUILT@', '@TOKEN@ ' .. summary)
end

local function Main(display, argument)
  local verb, rest = tostring(argument or 'build'):match('^(%S+)%s*(.*)$')
  local ok, problem = pcall(function()
    if verb == 'p' then
      send('@PRESS@', rest)
    elseif verb == 's' then
      status(rest)
    elseif verb == 'f' then
      local host, port, list = rest:match('^(%S+) (%d+) (.*)$')
      if host then
        HOST, PORT = host, tonumber(port)
        status(list)
      end
    elseif verb == 'build' then
      local m, a, l = rest:match('^(%d+) (%d+) (%d+)')
      build(tonumber(m) or @MACROSTART@, tonumber(a) or @APPSTART@, tonumber(l) or 0)
    elseif verb == 'remove_@TOKEN@' then
      local L, M, A = rest:match('^(%d+) (%d+) (%d+)$')
      remove(tonumber(L), tonumber(M), tonumber(A))
    else
      ErrPrintf('Disco Pilot: unknown request %s', tostring(verb))
    end
  end)
  if not ok then
    ErrPrintf('Disco Pilot: %s', tostring(problem))
    if verb == 'build' or verb == 'remove_@TOKEN@' then send('@BUILT@', '@TOKEN@ error ' .. tostring(problem)) end
  end
end

return Main
`

function checkHost(host) {
  if (!/^[\w.:-]+$/.test(String(host))) throw new Error('The reply address must be plain text.')
  return String(host)
}

/** The plugin's Lua source. `host`/`port` are where presses are sent (this computer). */
export function pluginSource({ host = '127.0.0.1', port = LIVE_PORT, config = {} } = {}) {
  const live = { ...DEFAULT_LIVE_CONFIG, ...config }
  const values = {
    TOKEN: live.token && /^\w{1,40}$/.test(live.token) ? live.token : 'manual',
    HOST: checkHost(host),
    PORT: Number(port) || LIVE_PORT,
    TILES: luaTiles(live.available),
    COLORS: `{${COLOR_RGB.map((c) => `{${c.join(',')}}`).join(',')}}`,
    NAME: PLUGIN_NAME,
    PRESS: PRESS_ADDRESS,
    BUILT: BUILT_ADDRESS,
    MACROSTART: Math.max(1, Math.floor(Number(live.macroStart) || DEFAULT_LIVE_CONFIG.macroStart)),
    APPSTART: Math.max(1, Math.floor(Number(live.appearanceStart) || DEFAULT_LIVE_CONFIG.appearanceStart)),
  }
  return `${PLUGIN_LUA.trim().replace(/@(\w+)@/g, (_, key) => String(values[key]))}\n`
}

export function pluginXml(token) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<GMA3 DataVersion="2.0.0.0">',
    `  <UserPlugin Name="${PLUGIN_NAME}" Author="Disco Pilot" Version="1.0.0.0">`,
    `    <ComponentLua Name="${PLUGIN_NAME}" FileName="${pluginFile(token)}.lua" />`,
    '  </UserPlugin>',
    '</GMA3>',
    '',
  ].join('\n')
}

export function buildCommand(config = {}) {
  const live = { ...DEFAULT_LIVE_CONFIG, ...config }
  const n = (value) => Math.max(0, Math.floor(Number(value) || 0))
  return `Plugin ${PLUGIN_NAME} "build ${n(live.macroStart) || 1} ${n(live.appearanceStart) || 1} ${n(live.layout)}"`
}

export function removeCommand(record) {
  const numbers = [record?.layout, record?.macros?.[0], record?.appearances?.[0]]
  if (!numbers.every((n) => Number.isSafeInteger(n) && n > 0)) throw Error('Missing layout build record.')
  if (!/^\w{1,40}$/.test(record.token)) throw Error('Missing layout identifier.')
  return `Plugin ${record.plugin === PLUGIN_NAME ? PLUGIN_NAME : 'DiscoPilot'} "remove_${record.token} ${numbers.join(' ')}"`
}

/**
 * Lua that runs on the console once the plugin source has arrived in DP_SRC:
 * writes the two plugin files into the console's plugin folder and imports
 * them only when no previous plugin or files exist.
 */
const INSTALLER_LUA = String.raw`
local src = table.concat(DP_SRC) DP_SRC = nil
assert(string.len(src) == @SIZE@)
local dir = GetPath(Enums.PathType.CustomPluginLibrary, true) .. GetPathSeparator()
local slot, used = 1, {}
for _, p in ipairs(DataPool().Plugins:Children()) do
  assert(p.Name ~= '@NAME@', 'Plugin already installed')
  used[p.No] = true
end
while used[slot] do slot = slot + 1 end
for _, ext in ipairs({'.lua','.xml'}) do
  local f = io.open(dir .. '@FILE@' .. ext, 'r')
  if f then f:close() error('File already exists') end
end
local function write(ext, text)
  local f = assert(io.open(dir .. '@FILE@' .. ext, 'w'))
  assert(f:write(text)) assert(f:close())
end
local q = string.char(34)
write('.lua', src)
write('.xml', ([[@XML@]]):gsub(string.char(39), q))
assert(Cmd('Import Plugin Library ' .. q .. '@FILE@.xml' .. q .. ' At Plugin ' .. slot) == 'OK')
assert(DataPool().Plugins[slot].Name == '@NAME@')
Cmd('Plugin ' .. slot .. ' ' .. q .. '@BUILD@' .. q)
`

const flatten = (lua) => lua.trim().replace(/\s*\n\s*/g, ' ')
const SOURCE_PIECE = 900

/**
 * Command-line commands that install the plugin on the console and build the
 * layout. Same transport as the show reader: the source goes over in pieces.
 */
export function installCommands({ host, port = LIVE_PORT, config = {} } = {}) {
  const source = flatten(pluginSource({ host, port, config }))
  const xml = pluginXml(config.token).replace(/"/g, "'").replace(/\n/g, ' ')
  const installer = flatten(INSTALLER_LUA).replace(/@FILE@/g, pluginFile(config.token)).replace(/@NAME@/g, PLUGIN_NAME).replace('@XML@', xml)
    .replace('@SIZE@', String(new TextEncoder().encode(source).length))
    .replace('@BUILD@', buildCommand(config).split('"')[1])
  const token = config.token || 'manual'
  // Keep the error reporter separate so each command fits on the console.
  const report = flatten(`
    DP_SRC={}
    DP_FAIL=function(reason)
      local z=string.char(0)
      local function pad(s) return s .. string.rep(z,4-s:len()%4) end
      local udp=require('socket').udp()
      udp:sendto(pad('${BUILT_ADDRESS}') .. pad(',s') .. pad('${token} error ' .. tostring(reason)), '${checkHost(host ?? '127.0.0.1')}', ${Number(port) || LIVE_PORT})
      udp:close()
    end
  `)
  const commands = [`Lua "${report}"`]
  for (let i = 0; i < source.length; i += SOURCE_PIECE) {
    commands.push(`Lua "DP_SRC[${1 + i / SOURCE_PIECE}]=[==[${source.slice(i, i + SOURCE_PIECE)}]==]"`)
  }
  commands.push(`Lua "local ok,e=pcall(function() ${installer} end) if not ok then DP_FAIL(e) end DP_FAIL=nil"`)
  return commands
}

/** `/dp/built` answer → the numbers the plugin chose. */
export function parseBuilt(text) {
  const n = String(text ?? '').trim().split(/\s+/).map(Number)
  if (n.length !== 5 || n.some((x) => !Number.isSafeInteger(x) || x < 1)) return null
  if (n[2] < n[1] || n[4] < n[3]) return null
  return { layout: n[0], macros: [n[1], n[2]], appearances: [n[3], n[4]] }
}
