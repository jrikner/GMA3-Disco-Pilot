const childProcess = require('node:child_process')
const os = require('node:os')
const { isIPv4 } = require('node:net')

const SERVICE = '_netaudio-bund._udp'
const TX = '_netaudio-chan._udp'
// One short dns-sd lookup per host. A network larger than this is cut, and the scan says so.
const MAX_HOSTS = 64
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

// Zone format quotes TXT values and escapes spaces and dots in instance names.
// Channel labels are editable. Only the TXT id identifies a transmitter channel.
function channelInfo(text) {
  const values = new Map()
  for (const match of text.matchAll(/"((?:\\.|[^"\\])*)"/g)) {
    const [key, value] = match[1].split(/=(.*)/s)
    if (values.has(key)) return {}
    values.set(key, value)
  }
  const int = key => /^(?:\d{1,8}|0x[\da-f]{1,8})$/i.test(values.get(key)) ? Number(values.get(key)) : null
  const channel = int('id')
  const bits = int(values.has('enc') ? 'enc' : 'en')
  const sampleRate = int('rate')
  const fpp = /^\d{1,5},\d{1,5}$/.test(values.get('fpp')) ? values.get('fpp').split(',').map(Number) : []
  const result = { defaultLabel: values.has('default') }
  if (channel > 0 && channel <= 65535) result.channel = channel
  if (rates.includes(sampleRate)) result.sampleRate = sampleRate
  if ([16, 24, 32].includes(bits)) result.bits = bits
  if (fpp[0] <= 65535 && fpp[0] >= fpp[1] && fpp[1] >= 1) result.fpp = fpp
  for (const key of ['dbcp', 'dbcp1']) {
    const value = int(key)
    if (value > 0 && value <= 65535) result[key] = value
  }
  return result
}

function channelRows(address, channels, hosts) {
  const unique = new Map()
  const spans = new Map()
  for (const item of channels.values()) {
    if (!item.present) continue
    const { defaultLabel, ...details } = item.info || {}
    const { device, name, port } = item
    const ips = hosts.get(item.host)
    const source = ips?.size === 1 ? [...ips][0] : undefined
    const row = { kind: 'unicast', address, source, port, device, name, ...details }
    const reason = !source ? 'No unique transmitter IPv4 address.' : port !== 4455 ? 'Unsupported transmitter port.'
      : !row.channel || row.channel > 64 ? 'Missing or unsupported transmitter channel ID.'
      : !row.sampleRate || !row.bits ? 'Unsupported audio format.'
      : !row.fpp || !row.dbcp || row.fpp[0] * row.bits / 8 + 9 > 1500 ? 'Unsupported flow settings.' : ''
    if (reason) Object.assign(row, { disabled: true, reason })
    const key = JSON.stringify([device, details.channel ?? name, item.host])
    // Dante may advertise both the assigned label and the default channel number.
    const rank = (reason ? 0 : 2) + (defaultLabel || /^\d+$/.test(name) ? 0 : 1)
    const previous = unique.get(key)
    const best = (previous?.rank ?? -1) < rank ? {row,rank} : previous
    if (previous && !reason && !previous.row.disabled) {
      best.row.aliases = [...new Set([...(previous.row.aliases || []),previous.row.name,name])]
    }
    unique.set(key,best)
    // nchan describes flow capacity. A 16-input Rio can advertise nchan=64.
    // Use observed IDs, including any gaps, without synthesising new rows.
    if (row.channel <= 64) spans.set(device, Math.max(spans.get(device) || 0, row.channel))
  }
  return [...unique.values()].map(({ row }) => ({ ...row, channels: spans.get(row.device) }))
    .sort((a, b) => a.device.localeCompare(b.device) || (a.channel ?? Infinity) - (b.channel ?? Infinity) || a.name.localeCompare(b.name))
}

function createDanteDiscovery({ launch = childProcess.spawn, networks = os.networkInterfaces, duration = 4000 } = {}) {
  let cancel
  function stop() { cancel?.() }

  /** `only`: device names. Starting a known source reads nothing else, so a large network cannot crowd it out. */
  async function scan(address, includeReceivers = false, only = null) {
    stop()
    const matches = Object.entries(networks()).filter(([name, entries]) =>
      /^[a-z][a-z0-9_.-]{0,31}$/i.test(name) && entries?.some(n => !n.internal && n.address === address))
    if (!isIPv4(address) || matches.length !== 1) throw Error('Select one available Dante network interface.')
    const iface = matches[0][0]
    return new Promise((resolve, reject) => {
      const tasks = new Set()
      const entries = new Map()
      const channels = new Map()
      const receivers = new Map()
      const meters = new Map()
      const hosts = new Map()
      let done = false
      let attempts = 0, limited = false
      const wanted = device => !only || only.includes(device)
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
        const found = []
        for (const { flow, host } of entries.values()) {
          if (!flow) continue
          const ips = hosts.get(host)
          found.push(ips?.size === 1 ? { ...flow, source: [...ips][0] } : flow)
        }
        const results = found.sort((a, b) => a.name.localeCompare(b.name)).concat(channelRows(address, channels, hosts))
        for (const [device,host] of receivers) {
          const ips=hosts.get(host)
          if (ips?.size===1) results.push({kind:'receiver',device,address,source:[...ips][0]})
        }
        for(const [device,{host,port,id,conflict}] of meters) {
          const ips=hosts.get(host)
          if (!conflict && ips?.size===1 && id && port && results.some(r=>r.device===device && r.source===[...ips][0])) {
            results.push({kind:'meter',device,address,source:[...ips][0],port,id})
          }
        }
        if (limited) results.limited = true
        resolve(results)
      }

      // Apple ships dns-sd with macOS. Pass all arguments separately and always
      // scope both operations to the same interface, including link-local networks.
      function run(args, onLine, onExit) {
        let child
        try {
          child = launch('/usr/bin/dns-sd', ['-i', iface, ...args],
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
          if (bytes > 4 * 1024 * 1024) return finish(Error('Too many Bonjour announcements. Try scanning again.'))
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
          if (done || tasks.size >= 7 + hosts.size || attempts >= 48) return
          if (item.started) continue
          item.started = true
          attempts++
          const release = () => {
            item.close?.()
            clearTimeout(item.timer)
            if (!done) pump()
          }
          item.close = run(['-L', item.name, SERVICE, 'local.'], line => {
            const srv = / can be reached at ([a-z0-9][a-z0-9_-]{0,62}\.local\.):\d+ \(interface \d+\)/i.exec(line)
            if (srv) {
              item.host = srv[1].toLowerCase()
              resolveHost(item.host)
              return
            }
            const flow = parseBundle(item.name, line)
            if (flow) {
              item.flow = flow
              release()
            }
          }, release)
          if (item.close) item.timer = setTimeout(release, 1100)
        }
      }

      run(['-B', SERVICE, 'local.'], line => {
        const match = /^\S+\s+(Add|Rmv|Remove)\s+\S+\s+\d+\s+local\.\s+_netaudio-bund\._udp\.?\s+(.+)$/i.exec(line)
        if (!match) return
        const name = match[2]
        if (Buffer.byteLength(name) > 63 || /[\x00-\x1f\x7f]/.test(name)) return
        const key = name.toLowerCase()
        const previous = entries.get(key)
        if (match[1].toLowerCase() === 'add') {
          if (only || previous) return
          if (entries.size >= 48) { limited = true; return }
          entries.set(key, { name })
        } else if (previous) {
          previous.close?.()
          clearTimeout(previous.timer)
          entries.delete(key)
        }
        pump()
      }, () => finish(Error(FAILURE)))

      // -Z batches channel SRV and TXT resolutions, including channel aliases.
      // Keep -B as the presence list so unresolved or withdrawn records are handled.
      function getChannel(fullName) {
        const separator = fullName.lastIndexOf('@')
        if (separator <= 0 || separator === fullName.length - 1 || Buffer.byteLength(fullName) > 63 ||
            /[\x00-\x1f\x7f]/.test(fullName)) return
        const key = fullName.toLowerCase()
        if (!wanted(fullName.slice(separator + 1))) return
        if (!channels.has(key) && channels.size >= MAX_HOSTS * 64) limited = true
        else if (!channels.has(key)) {
          channels.set(key, { name: fullName.slice(0, separator), device: fullName.slice(separator + 1) })
        }
        return channels.get(key)
      }

      function resolveHost(host) {
        if (done || hosts.has(host)) return
        if (hosts.size >= MAX_HOSTS) { limited = true; return }
        const ips = new Set()
        hosts.set(host, ips)
        run(['-G', 'v4', host], line => {
          const [, action, , , hostname, ip] = line.split(/\s+/)
          if (hostname?.toLowerCase() !== host || !isIPv4(ip) || ip === address ||
              /^(?:0|127)\./.test(ip) || Number(ip.split('.')[0]) >= 224) return
          if (action === 'Add') ips.add(ip)
          if (action === 'Rmv') ips.delete(ip)
        }, () => ips.clear())
      }

      if (done) return
      if (includeReceivers) run(['-Z','_netaudio-cmc._udp','local.'],line=>{
        const m=/^(.+?)\._netaudio-cmc\._udp\s+(SRV|TXT)\s+(.+)$/i.exec(line)
        if (!m)return
        const device=m[1].replace(/\\(\d{3}|.)/g,(_,s)=>s.length===3 ? String.fromCharCode(Number(s)) : s)
        if (Buffer.byteLength(device)>63 || /[\x00-\x1f\x7f]/.test(device) || !wanted(device) || (!meters.has(device) && meters.size>=MAX_HOSTS))return
        const item=meters.get(device)||{}
        meters.set(device,item)
        if(m[2]==='TXT'){
          const ids=[...m[3].matchAll(/"id=([a-f0-9]{16})"/gi)]
          if(ids.length!==1)return
          const id=ids[0][1].toLowerCase()
          if(item.id && item.id!==id)item.conflict=true
          item.id=id
        } else {
          const srv=/^\d+\s+\d+\s+(\d{1,5})\s+([a-z0-9][a-z0-9_-]{0,62}\.local\.)(?:\s|$)/i.exec(m[3])
          if(!srv || +srv[1]>65535)return
          const host=srv[2].toLowerCase()
          if(item.host && (item.host!==host || item.port!==+srv[1]))item.conflict=true
          Object.assign(item,{host,port:+srv[1]})
          resolveHost(host)
        }
      },()=>meters.clear())
      if (includeReceivers) run(['-Z','_netaudio-arc._udp','local.'],line=>{
        const match=/^(.+?)\._netaudio-arc\._udp\s+SRV\s+\d+\s+\d+\s+4440\s+([a-z0-9][a-z0-9_-]{0,62}\.local\.)(?:\s|$)/i.exec(line)
        if (!match) return
        if (receivers.size>=MAX_HOSTS) { limited=true; return }
        const device=match[1].replace(/\\(\d{3}|.)/g,(_,s)=>s.length===3 ? String.fromCharCode(Number(s)) : s)
        if (Buffer.byteLength(device)>63 || /[\x00-\x1f\x7f]/.test(device)) return
        if (!wanted(device)) return
        const host=match[2].toLowerCase()
        if (receivers.has(device) && receivers.get(device)!==host) receivers.set(device,null)
        else receivers.set(device,host)
        resolveHost(host)
      },()=>receivers.clear())
      if (done) return
      run(['-B', TX, 'local.'], line => {
        const match = /^\S+\s+(Add|Rmv|Remove)\s+\S+\s+\d+\s+local\.\s+_netaudio-chan\._udp\.?\s+(.+)$/i.exec(line)
        if (!match) return
        if (match[1].toLowerCase() !== 'add') return channels.delete(match[2].toLowerCase())
        const item = getChannel(match[2])
        if (item) item.present = true
      }, () => finish(Error(FAILURE)))
      if (done) return
      run(['-Z', TX, 'local.'], line => {
        const match = /^(.+?)\._netaudio-chan\._udp\s+(SRV|TXT)\s+(.+)$/i.exec(line)
        if (!match) return
        const fullName = match[1].replace(/\\(\d{3}|.)/g, (_, value) => value.length === 3 ? String.fromCharCode(Number(value)) : value)
        const item = getChannel(fullName)
        if (!item) return
        if (match[2] === 'TXT') {
          item.info = channelInfo(match[3])
          return
        }
        const srv = /^\d+\s+\d+\s+(\d{1,5})\s+([a-z0-9][a-z0-9_-]{0,62}\.local\.)(?:\s|$)/i.exec(match[3])
        if (!srv || Number(srv[1]) < 1 || Number(srv[1]) > 65535) return
        item.port = Number(srv[1])
        item.host = srv[2].toLowerCase()
        resolveHost(item.host)
      }, () => finish(Error(FAILURE)))
    })
  }
  return { scan, stop }
}

module.exports = { createDanteDiscovery }
