import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import exportPair from '../electron/exportPlugin.cjs'
import { installCommands, pluginSource, pluginXml, PLUGIN_NAME, removeCommand, statusCommand } from '../src/ma3/liveLayout.js'

test('After Dinner keeps the legacy plugin and prior exports intact', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dinner-'))
  t.after(() => fs.rm(dir, {recursive:true, force:true}))
  const pair = { name: PLUGIN_NAME, lua: pluginSource(), xml: pluginXml() }
  assert.ok(pair.lua.includes("manual "))
  const first = await exportPair(dir, pair)
  const second = await exportPair(dir, pair)
  assert.notEqual(first, second)
  for (const ext of ['lua','xml']) {
    assert.equal(await fs.readFile(path.join(first, PLUGIN_NAME + '.' + ext),'utf8'), pair[ext])
  }
  assert.ok(pair.xml.includes('FileName="DiscoPilotDinner.lua"'))
  await assert.rejects(exportPair(dir, {...pair, name:'../outside'}))
  await assert.rejects(exportPair(path.join(dir,'missing'),pair))
  assert.match(statusCommand(['1.Test'],[],{legacy:true}), /^Plugin DiscoPilot "/)
  const token = 'a'.repeat(32)
  const commands = installCommands({host:'127.0.0.1',config:{token,macroStart:873,appearanceStart:986}})
  assert.ok(commands.every(c => c.length <= 1500))
  assert.ok(commands.at(-1).includes('DiscoPilotDinner_' + token + '.lua'))
  assert.ok(commands.join('').includes("file .. '.xml'"))
  assert.match(removeCommand({token, plugin:PLUGIN_NAME,layout:1,macros:[873],appearances:[986]}), /^Plugin DiscoPilotDinner "/)
})
