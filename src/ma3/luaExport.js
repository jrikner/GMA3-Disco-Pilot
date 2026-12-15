/**
 * Optional export of the build script as a grandMA3 Lua plugin, for consoles
 * that are not reachable over OSC during prep. The script is the same list of
 * command-line commands the app would otherwise send itself.
 *
 * The app cannot check a console it cannot reach, so the plugin runs the same
 * clobber check (clobber.js) on the console before its first command, and
 * refuses to build if anything of the operator's is in the way.
 */

import { PRESET_USERS_LUA } from './reader.js'
import { PRESET_LABELS, isOwnPresetName, scriptProblems, scriptTargets } from './clobber.js'

function luaString(text) {
  // Single-quoted Lua string: MA3 commands contain double quotes, never newlines.
  return `'${String(text).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

function luaTargets(list) {
  return `{ ${list.map((t) => `{ ${t.no}, ${t.label == null ? 'nil' : luaString(t.label)} }`).join(', ')} }`
}

export function generateLuaPlugin(commands = []) {
  const problems = scriptProblems(commands)
  if (problems.length) throw new Error(problems.join(' '))
  const targets = scriptTargets(commands)
  const lines = [
    '-- Disco Pilot — builds the Disco Pilot sequences in this show file.',
    `-- Generated ${new Date().toISOString()}`,
    '',
    '-- Same rule as the app: a sequence or MAtricks must be empty or carry our label; a speed',
    '-- master must be unused with its default name and level, or carry our label.',
    "-- Our label, or our label with the '#2' grandMA3 adds when the name is taken.",
    'local function own(name, label)',
    "  return label ~= nil and string.sub(label, 1, 3) == 'DP ' and (name == label or (string.sub(name, 1, #label + 1) == label .. '#' and string.match(string.sub(name, #label + 2), '^%d+$') ~= nil))",
    'end',
    '',
    '-- Any label the app gives a preset (clobber.js isOwnPresetName), so a changed palette rebuilds over its own.',
    `local PRESET_LABELS = { ${PRESET_LABELS.map(luaString).join(', ')} }`,
    'local function ownPreset(name)',
    "  if type(name) ~= 'string' then return false end",
    '  for _, label in ipairs(PRESET_LABELS) do if own(name, label) then return true end end',
    "  local rgb = string.match(name, '^DP RGB %d+/%d+/%d+ mix')",
    '  return rgb ~= nil and own(name, rgb)',
    'end',
    '',
    "local function inPreview() return Programmer():Parent().Name == 'Preview' end",
    '',
    PRESET_USERS_LUA,
    'local function clashes()',
    '  local replacing = {}',
    '  local found = {}',
    `  for _, t in ipairs(${luaTargets(targets.sequences)}) do`,
    '    local s = DataPool().Sequences[t[1]]',
    '    if s and own(s.Name, t[2]) then replacing[t[1]] = true end',
    "    if s and not own(s.Name, t[2]) then found[#found + 1] = 'Sequence ' .. t[1] .. ' holds ' .. tostring(s.Name) end",
    '  end',
    ...(targets.matricks.length ? [
      '  local mats = DataPool().MAtricks',
      "  if not mats then found[#found + 1] = 'the MAtricks pool could not be read' else",
      `    for _, t in ipairs(${luaTargets(targets.matricks)}) do`,
      '      local m = mats[t[1]]',
      "      if t[1] > (mats.Count and mats:Count() or 1000) then found[#found + 1] = 'MAtricks ' .. t[1] .. ' is past the end of the MAtricks pool'",
      "      elseif m and not own(m.Name, t[2]) then found[#found + 1] = 'MAtricks ' .. t[1] .. ' holds ' .. tostring(m.Name) end",
      '    end',
      '  end',
    ] : []),
    ...targets.presetRefs.map(ref => {
      const [pool, no] = ref.split('.')
      return `  do local pools = DataPool().PresetPools local pool = pools and pools[${pool}] local p = pool and pool[${no}] if not p or type(p.Name) ~= 'string' or ownPreset(p.Name) then found[#found + 1] = 'Preset ${ref} must be an operator preset' end end`
    }),
    '  local function privatePreset(p)',
    '    local users = presetUsers(p)',
    '    if not users then return false end',
    '    for _, n in ipairs(users) do if not replacing[n] then return false end end',
    '    return true',
    '  end',
    ...targets.presets.map((t) => {
      const [pool, no] = t.no.split('.')
      const users = pool === '2' || pool === '4' ? ` elseif p and not privatePreset(p) then found[#found + 1] = 'Preset ${t.no} has shared or unreadable references'` : ''
      return `  do local pools = DataPool().PresetPools local pool = pools and pools[${pool}] local p = pool and pool[${no}] if not pool then found[#found + 1] = 'preset pool ${pool} could not be read' elseif p and not (own(p.Name, ${t.label == null ? 'nil' : luaString(t.label)})${t.label != null && isOwnPresetName(t.label) ? ' or ownPreset(p.Name)' : ''}) then found[#found + 1] = 'Preset ${t.no} holds ' .. tostring(p.Name)${users} end end`
    }),
    `  for _, t in ipairs(${luaTargets(targets.speedMasters)}) do`,
    '    local m = ShowData().Masters.Speed[t[1]]',
    "    local refs = m and rawlen(m:GetReferences() or {}) or 0",
    '    local _, level = pcall(function() return m:GetFader({}) end)',
    "    local default = m and string.match(string.lower(m.Name), '^speed%s*%d+$') and refs == 0 and type(level) == 'number' and math.abs(level - 50) < 0.01",
    "    if not m then found[#found + 1] = 'Speed master ' .. t[1] .. ' not found'",
    "    elseif not own(m.Name, t[2]) and not default then found[#found + 1] = 'Speed master ' .. t[1] .. ' is in use (' .. m.Name .. ')' end",
    '  end',
    "  if inPreview() then found[#found + 1] = 'the console is in Preview; leave Preview first' end",
    '  return found',
    'end',
    '',
    'local function main()',
    '  local found = clashes()',
    '  if #found > 0 then',
    "    Printf('Disco Pilot: nothing built. ' .. table.concat(found, '; '))",
    '    return',
    '  end',
    '  local editing = false',
    '  local function checkedCmd(command)',
    '    local status = Cmd(command)',
    "    assert(status == 'OK', command .. ': ' .. tostring(status))",
    "    if command == 'EditRecipe' then editing = not editing end",
    "    if command ~= 'Preview Off' then assert(inPreview(), 'Preview did not start or ended early') end",
    '  end',
    '  local ok, problem = pcall(function()',
    ...commands.map((command) => `    checkedCmd(${luaString(command)})`),
    "    assert(not inPreview(), 'Preview still active')",
    '  end)',
    '  if not ok then',
    "    if editing then pcall(Cmd, 'EditRecipe') end",
    "    pcall(Cmd, 'Preview Off')",
    "    Printf('Disco Pilot stopped. Verify Preview and EditRecipe: ' .. tostring(problem))",
    '    return',
    '  end',
    `  Printf('Disco Pilot: ${commands.length} commands sent')`,
    'end',
    '',
    'return main',
    '',
  ]
  return lines.join('\n')
}

function escapeXml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Import wrapper: put the .xml and the .lua together in the plugins folder. */
// The build export's files. The live layout plugin is "DiscoPilot" (liveLayout.js): the two must
// never share a file name, or one replaces the other and importing the wrong one runs a build.
export const BUILD_PLUGIN_FILE = 'DiscoPilotBuild'

export function generatePluginXml({ pluginName = 'Disco Pilot Build', luaFileName = `${BUILD_PLUGIN_FILE}.lua` } = {}) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<GMA3 DataVersion="2.0.0.0">',
    `  <UserPlugin Name="${escapeXml(pluginName)}" Author="Disco Pilot" Version="1.0.0.0">`,
    `    <ComponentLua FileName="${escapeXml(luaFileName)}" />`,
    '  </UserPlugin>',
    '</GMA3>',
    '',
  ].join('\n')
}
