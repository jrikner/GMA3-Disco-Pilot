const childProcess = require('node:child_process')
const os = require('node:os')
const { isIPv4 } = require('node:net')

const SERVICE = '_netaudio-bund._udp'
const FAILURE = 'Dante discovery failed. Check the network interface and Local Network access.'
const rates = [44100, 48000, 88200, 96000, 176400, 192000]

// dns-sd -L prints the TXT properties on a separate line, escaping spaces.
// The SRV host and port are for control. Only a.0 and p.0 identify primary media.
function parseBundle(name, line) {
  // A service name can itself contain strings that look like TXT attributes.
  // Never treat the lookup banner or the SRV response as media metadata.
  if (/^Looking up | can be reached at /i.test(line)) return null
  const values = new Map()
  for (const token of line.match(/(?:\\.|[^\s\\])+/g) || []) {
    const pair = /^(a\.0|p\.0|nchan|enc?|rate|fpp)=(.*)$/i.exec(token)
    if (!pair) continue
    const key = pair[1].toLowerCase()
    if (values.has(key)) return null
    values.set(key, pair[2])
  }
  const number = key => {
    const value = values.get(key)
    return /^(?:\d{1,8}|0x[\da-f]{1,8})$/i.test(value) ? Number(value) : NaN
  }
  const group = values.get('a.0')
  const channels = number('nchan')
  const bits = number(values.has('enc') ? 'enc' : 'en')
  const sampleRate = number('rate')
  if (!isIPv4(group) || !group.startsWith('239.255.') || number('p.0') !== 4321 ||
      !(channels >= 1 && channels <= 64) || !rates.includes(sampleRate) || ![16, 24, 32].includes(bits)) return null
  const bundle = { name, group, channels, sampleRate, bits }
  if (values.has('fpp')) {
    const count = number('fpp')
    if (!(count > 0 && 9 + channels * count * (bits / 8) <= 1500)) return null
    bundle.framesPerPacket = count
  }
  return bundle
}

function createDanteDiscovery({ launch = childProcess.spawn, networks = os.networkInterfaces, duration = 4000 } = {}) {
  let cancel
  function stop() { cancel?.() }

  async function scan(address) {
    stop()
    const matches = Object.entries(networks()).filter(([name, entries]) =>
      /^[a-z][a-z0-9_.-]{0,31}$/i.test(name) && entries?.some(n => !n.internal && n.address === address))
    if (!isIPv4(address) || matches.length !== 1) throw Error('Select one available Dante network interface.')
    const iface = matches[0][0]
    return new Promise((resolve, reject) => {
      const tasks = new Set()
      const entries = new Map()
      let done = false
      let attempts = 0
      const deadline = setTimeout(() => finish(), duration)
      cancel = () => finish(Object.assign(Error('Dante scan cancelled.'), { name: 'AbortError' }))

      function finish(error) {
        if (done) return
        done = true
        cancel = null
        clearTimeout(deadline)
        for (const item of entries.values()) clearTimeout(item.timer)
        for (const close of tasks) close()
        if (error) return reject(error)
        const found = [...entries.values()].map(item => item.flow).filter(Boolean)
        resolve(found.sort((a, b) => a.name.localeCompare(b.name)))
      }

      // Apple ships dns-sd with macOS. Pass all arguments separately and always
      // scope both operations to the same interface, including link-local networks.
      function run(args, onLine, onExit) {
        let child
        try {
          child = launch('/usr/bin/dns-sd', ['-i', iface, ...args, SERVICE, 'local.'],
            { shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
        } catch { finish(Error(FAILURE)); return }
        let buffer = ''
        let bytes = 0
        function close() {
          if (!tasks.delete(close)) return
          if (child.exitCode == null && child.signalCode == null) child.kill('SIGKILL')
        }
        tasks.add(close)
        child.on('error', () => { if (tasks.has(close)) finish(Error(FAILURE)) })
        child.once('close', () => { if (tasks.delete(close)) onExit() })
        child.stderr.on('data', chunk => {
          if (tasks.has(close) && /denied|not permitted|NoAuth|-65570/i.test(chunk.toString())) finish(Error(FAILURE))
        })
        child.stdout.setEncoding('utf8')
        child.stdout.on('data', chunk => {
          if (!tasks.has(close)) return
          bytes += chunk.length
          if (bytes > 256 * 1024) return finish(Error('Too many Bonjour announcements. Try scanning again.'))
          const lines = (buffer + chunk).split('\n')
          buffer = lines.pop()
          for (const line of lines) {
            if (!tasks.has(close)) return
            onLine(line.trim())
          }
        })
        return close
      }

      // Each lookup normally stays open forever. Limit simultaneous processes,
      // total launches and time spent waiting for any single transmitter.
      function pump() {
        for (const item of entries.values()) {
          if (done || tasks.size >= 5 || attempts >= 48) return
          if (item.started) continue
          item.started = true
          attempts++
          const release = () => {
            item.close?.()
            clearTimeout(item.timer)
            if (!done) pump()
          }
          item.close = run(['-L', item.name], line => {
            const flow = parseBundle(item.name, line)
            if (flow) {
              item.flow = flow
              release()
            }
          }, release)
          if (item.close) item.timer = setTimeout(release, 1100)
        }
      }

      run(['-B'], line => {
        const match = /^\S+\s+(Add|Rmv|Remove)\s+\S+\s+\d+\s+local\.\s+_netaudio-bund\._udp\.?\s+(.+)$/i.exec(line)
        if (!match) return
        const name = match[2]
        if (Buffer.byteLength(name) > 63 || /[\x00-\x1f\x7f]/.test(name)) return
        const key = name.toLowerCase()
        const previous = entries.get(key)
        if (match[1].toLowerCase() === 'add') {
          if (previous || entries.size >= 48) return
          entries.set(key, { name })
        } else if (previous) {
          previous.close?.()
          clearTimeout(previous.timer)
          entries.delete(key)
        }
        pump()
      }, () => finish(Error(FAILURE)))
    })
  }
  return { scan, stop }
}

module.exports = { createDanteDiscovery }
