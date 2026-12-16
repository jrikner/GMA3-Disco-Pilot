/**
 * Optional export of the build script as a grandMA3 Lua plugin, for consoles
 * that are not reachable over OSC during prep. The script is the same list of
 * command-line commands the app would otherwise send itself.
 */

function luaString(text) {
  // Single-quoted Lua string: MA3 commands contain double quotes, never newlines.
  return `'${String(text).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

export function generateLuaPlugin(commands = []) {
  const lines = [
    '-- Disco Pilot — builds the Disco Pilot sequences in this show file.',
    `-- Generated ${new Date().toISOString()}`,
    '',
    'local function main()',
    ...commands.map((command) => `  Cmd(${luaString(command)})`),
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
