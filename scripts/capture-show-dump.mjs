// Runs the show reader against a console and saves the answer as JSON.
//   node scripts/capture-show-dump.mjs [consoleHost] [oscPort] [oscPrefix] [replyHost] [outFile]
// The prefix defaults to the app's (DEFAULT_OSC_PREFIX); pass "" for a line with no prefix.
import { Client, Server } from 'node-osc'
import fs from 'node:fs'
import { buildReaderCommands, IMPORT_ADDRESS, IMPORT_PORT } from '../src/ma3/reader.js'
import { createAssembler } from '../src/ma3/importShow.js'
import { DEFAULT_OSC_PREFIX, cmdAddress } from '../src/osc/client.js'

const [host = '127.0.0.1', port = '8000', prefix = DEFAULT_OSC_PREFIX, replyHost = '127.0.0.1', outFile = 'tests/fixtures/show-dump.json'] = process.argv.slice(2)
const address = cmdAddress(prefix)
console.log(`sending to ${address}`)
const token = `t${Date.now()}`
const assembler = createAssembler(token)
const server = new Server(IMPORT_PORT, '0.0.0.0')
const client = new Client(host, Number(port))
const finish = (code, message) => { console.log(message); server.close(); client.close(); process.exit(code) }

server.on('message', (msg) => {
  if (msg[0] !== IMPORT_ADDRESS) return
  const state = assembler.add(msg.slice(1))
  if (state.error) finish(1, `console error: ${state.error}`)
  if (state.done) {
    fs.writeFileSync(outFile, JSON.stringify(state.dump))
    const d = state.dump
    finish(0, `saved ${outFile}: ${d.show}, ${d.types.length} types, ${d.groups.length} groups, ${d.color.length} colour, ${d.pos.length} position presets`)
  }
})
const commands = buildReaderCommands({ host: replyHost, token })
console.log(`${commands.length} commands, longest ${Math.max(...commands.map((c) => c.length))} chars`)
for (const command of commands) {
  await new Promise((resolve) => client.send(address, command, resolve))
  await new Promise((resolve) => setTimeout(resolve, 60))
}
setTimeout(() => finish(1, `no complete answer: ${assembler.progress()}`), 8000)
