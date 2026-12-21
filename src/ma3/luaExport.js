/**
 * Optional export of the build script as a grandMA3 Lua plugin, for consoles
 * that are not reachable over OSC during prep. The script is the same list of
 * command-line commands the app would otherwise send itself.
 *
 * The app cannot check a console it cannot reach, so the plugin runs the same
 * clobber check (clobber.js) on the console before its first command, and
 * refuses to build if anything of the operator's is in the way.
 */

import { BUILD_PART_MAX, BUILD_PART_PAUSE_MS, splitParts } from './buildParts.js'
import { PRESET_LABELS, scriptProblems, scriptTargets } from './clobber.js'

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
  // The same Preview blocks the app sends: one block of thousands of commands is what onPC did not survive.
  const { parts, warnings } = splitParts(commands)
  if (warnings.length) throw new Error(`Too large to export safely. ${warnings.join(' ')} Reduce the fixture groups or library size.`)
  const total = parts.reduce((n, part) => n + part.commands.length, 0)
  const lines = [
    '-- Disco Pilot — builds the Disco Pilot sequences in this show file.',
    `-- Generated ${new Date().toISOString()}`,
    '',
    '-- Create only. An existing DP label is also occupied.',
    'local function own(name, label)',
    "  return label ~= nil and string.sub(label, 1, 3) == 'DP ' and (name == label or (string.sub(name, 1, #label + 1) == label .. '#' and string.match(string.sub(name, #label + 2), '^%d+$') ~= nil))",
    'end',
    '',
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
    'local function clashes()',
    '  local found = {}',
    `  for _, t in ipairs(${luaTargets(targets.sequences)}) do`,
    '    local s = DataPool().Sequences[t[1]]',
    "    if s then found[#found + 1] = 'Sequence ' .. t[1] .. ' holds ' .. tostring(s.Name) end",
    '  end',
    ...(targets.matricks.length ? [
      '  local mats = DataPool().MAtricks',
      "  if not mats then found[#found + 1] = 'the MAtricks pool could not be read' else",
      `    for _, t in ipairs(${luaTargets(targets.matricks)}) do`,
      '      local m = mats[t[1]]',
    '      local ok, limit = pcall(function() return mats:MaxCount() end)',
    "      if not ok or type(limit) ~= 'number' or limit < 1 then found[#found + 1] = 'MAtricks capacity is unavailable'",
      "      elseif t[1] > limit then found[#found + 1] = 'MAtricks ' .. t[1] .. ' is past the end of the MAtricks pool'",
      "      elseif m then found[#found + 1] = 'MAtricks ' .. t[1] .. ' holds ' .. tostring(m.Name) end",
      '    end',
      '  end',
    ] : []),
    ...targets.presetRefs.map(ref => {
      const [pool, no] = ref.split('.')
      return `  do local pools = DataPool().PresetPools local pool = pools and pools[${pool}] local p = pool and pool[${no}] if not p or type(p.Name) ~= 'string' or ownPreset(p.Name) then found[#found + 1] = 'Preset ${ref} must be an operator preset' end end`
    }),
    ...targets.presets.map((t) => {
      const [pool, no] = t.no.split('.')
      return `  do local pools = DataPool().PresetPools local pool = pools and pools[${pool}] local p = pool and pool[${no}] if not pool then found[#found + 1] = 'preset pool ${pool} could not be read' elseif p then found[#found + 1] = 'Preset ${t.no} holds ' .. tostring(p.Name) end end`
    }),
    `  for _, t in ipairs(${luaTargets(targets.speedMasters.filter(t => t.label))}) do`,
    '    local m = ShowData().Masters.Speed[t[1]]',
    "    local refs = m and rawlen(m:GetReferences() or {}) or 0",
    '    local _, level = pcall(function() return m:GetFader({}) end)',
    "    local default = m and string.match(string.lower(m.Name), '^speed%s*%d+$') and refs == 0 and type(level) == 'number' and math.abs(level - 50) < 0.01",
    "    if not m then found[#found + 1] = 'Speed master ' .. t[1] .. ' not found'",
    "    elseif not default then found[#found + 1] = 'Speed master ' .. t[1] .. ' is in use (' .. m.Name .. ')' end",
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
    '  local sequences = {}',
    '  local function checkedCmd(command)',
    "    local n = command:match('^Store MAtricks (%d+)')",
    "    if n then assert(not DataPool().MAtricks[tonumber(n)], 'MAtricks slot changed') end",
    "    local pool, preset = command:match('^Store Preset (%d+)%.(%d+)')",
    "    if pool then assert(not DataPool().PresetPools[tonumber(pool)][tonumber(preset)], 'Preset slot changed') end",
    "    local seq, cue = command:match('^Store Sequence (%d+) Cue (%d+)')",
    "    if seq then",
    "      local target = DataPool().Sequences[tonumber(seq)]",
    "      assert(target == sequences[seq], 'Sequence slot changed')",
    "      if target then assert(rawlen(ObjectList('Sequence '..seq..' Cue '..cue) or {}) == 0, 'Cue slot changed') end",
    "    end",
    '    local status = Cmd(command)',
    "    assert(status == 'OK', command .. ': ' .. tostring(status))",
    "    if seq then sequences[seq] = DataPool().Sequences[tonumber(seq)] end",
    "    if command == 'EditRecipe' then editing = not editing end",
    "    if command ~= 'Preview Off' then assert(inPreview(), 'Preview did not start or ended early') end",
    '  end',
    '  -- Between blocks the console gets time to finish. The show must still be the same one afterwards.',
    '  local pool, showfile = DataPool(), Root().ManetSocket.Showfile',
    '  local function rest()',
    "    assert(not inPreview(), 'Preview still active')",
    `    if coroutine.isyieldable() then coroutine.yield(${BUILD_PART_PAUSE_MS / 1000}) end`,
    "    assert(not inPreview(), 'Preview was entered during the build')",
    "    assert(DataPool() == pool and Root().ManetSocket.Showfile == showfile, 'The show changed during the build')",
    '  end',
    '  local parts = {}',
    '  local inside = false',
    ...parts.flatMap(({ commands: part }, i) => [
      `  parts[${i + 1}] = function() -- ${part.length} commands, at most ${BUILD_PART_MAX}`,
      ...part.map((command) => `    checkedCmd(${luaString(command)})`),
      '  end',
    ]),
    '  local ok, problem = pcall(function()',
    '    for i, part in ipairs(parts) do',
    '      if i > 1 then rest() end',
    '      inside = true',
    '      part()',
    '      inside = false',
    `      Printf('Disco Pilot: part ' .. i .. ' of ${parts.length} done')`,
    '    end',
    "    assert(not inPreview(), 'Preview still active')",
    '  end)',
    '  if not ok then',
    "    if editing then pcall(Cmd, 'EditRecipe') end",
    "    if inside then pcall(Cmd, 'Preview Off') end",
    "    Printf('Disco Pilot stopped. Verify Preview and EditRecipe: ' .. tostring(problem))",
    '    return',
    '  end',
    `  Printf('Disco Pilot: ${total} commands sent')`,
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
