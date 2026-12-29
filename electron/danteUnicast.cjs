// One temporary receive flow, created only for an explicitly selected,
// discovered transmitter. No subscription updates, device settings or ARC.
// Wire-format reference: teodly/inferno, protocol/flows_control.rs.
const { randomBytes, randomInt } = require('node:crypto')
const VERSION = 0x1102 // Our flow-control dialect. The peer may advertise dbcp1=0x1200.
const CREATE = 0x0100
const RELEASE = 0x0101
const KEEPALIVE = Buffer.from([0x13, 0x37])
const TIMEOUT = 3000

function header(size, sequence, operation) {
  const b = Buffer.alloc(size)
  b.writeUInt16BE(VERSION, 0)
  b.writeUInt16BE(size, 2)
  b.writeUInt16BE(sequence, 4)
  b.writeUInt16BE(operation, 6)
  return b
}

function request(route, mediaPort, sequence) {
  const ids = route.secondChannel ? [route.channel, route.secondChannel] : [route.channel]
  // Names identify this receiver only. Never reuse a previous route's name.
  const key = randomBytes(6).toString('hex')
  const host = 'DiscoPilot-' + key
  const name = 'DP-' + key
  const endIds = 26 + 2 * ids.length
  const hostAt = endIds + 22
  const nameAt = hostAt + host.length + 1
  const endpoint = Math.ceil((nameAt + name.length + 1) / 8) * 8
  const b = header(endpoint + 8, sequence, CREATE)
  b.writeUInt16BE(hostAt, 10)
  b.writeUInt32BE(route.sampleRate, 12)
  b.writeUInt32BE(route.bits, 16)
  b.writeUInt16BE(1, 20)
  b.writeUInt16BE(ids.length, 22)
  b.writeUInt16BE(endpoint, 24)
  ids.forEach((id, i) => b.writeUInt16BE(id, 26 + 2 * i))
  b.writeUInt16BE(endIds + 2, endIds)
  b.writeUInt16BE(0x0a00, endIds + 2)
  b.writeUInt16BE(2, endIds + 4)
  b.writeUInt16BE(route.fpp[0], endIds + 6)
  b.writeUInt16BE(nameAt, endIds + 8)
  b.write(host, hostAt, 'ascii')
  b.write(name, nameAt, 'ascii')
  b.writeUInt16BE(0x0802, endpoint)
  b.writeUInt16BE(mediaPort, endpoint + 2)
  b.set(route.address.split('.').map(Number), endpoint + 4)
  return b
}

const errors = {
  0x0103: 'The Dante flow expired.',
  0x0301: 'Sample rate mismatch. Refresh the Dante channels.',
  0x0302: 'The transmitter rejected the selected channels or format.',
  0x0315: 'No free transmit flows on this Dante device.',
}

function createUnicastFlow(route, media, { createSocket, every, cancel, now }, fail) {
  const control = createSocket({ type: 'udp4' })
  const sequence = randomInt(1, 65534)
  let timer, handle, packet, resent = false, senderPort, lastAudio, requestedAt, releaseDeadline
  let closed = false, finish
  const released = new Promise(resolve=>{finish=resolve})
  function complete(confirmed,reason) {
    if (!finish) return
    const done=finish
    finish=null
    closeControl()
    done({confirmed,handle:handle?.toString('hex'),source:route.source,reason})
  }
  function closeControl() {
    if (releaseDeadline) clearTimeout(releaseDeadline)
    try { control.close() } catch { /* never bound or disconnected */ }
  }
  function stop() {
    if (closed) return released
    closed = true
    if (timer != null) cancel(timer)
    // Only the opaque handle in the matched success reply can be released.
    // If the request was cancelled before it arrived, the sender expires
    // the unconfirmed flow because no keepalives are ever sent.
    if (!handle) {
      complete(false,'Subscription was never acknowledged. No release sent.')
      return released
    }
    const release = releaseOf(handle)
    // Let the datagram leave before closing, even on a route switch.
    // Never hold the socket open indefinitely for a failed send.
    releaseDeadline = setTimeout(()=>complete(false,'Release unconfirmed'), 300)
    try { control.send(release, route.port, route.source, e=>{if(e)complete(false,'Release failed. '+e.message)}) }
    catch (e) { complete(false,'Release failed. '+e.message) }
    return released
  }
  function failure(error) {
    if (!closed) fail(error)
    else if(handle)complete(false,'Release failed. '+error.message)
  }
  function tick() {
    if (closed) return
    const time = now()
    if (time - (lastAudio ?? requestedAt) >= TIMEOUT) {
      failure(Error(handle ? 'No Dante audio. Check the transmitter and select the input again.' : 'No response from the Dante transmitter.'))
    } else if (!handle && !resent && time - requestedAt >= 500) {
      resent = true
      ask()
    } else if (senderPort && time - lastAudio < 500) {
      try { media.send(KEEPALIVE, senderPort, route.source, e => { if (e) failure(e) }) }
      catch (e) { failure(e) }
    }
  }
  // The same request again, same sequence: one lost packet must not fail the start.
  const ask = () => {
    try { control.send(packet ??= request(route, media.address().port, sequence), route.port, route.source, error => { if (error) failure(error) }) }
    catch (error) { failure(error) }
  }
  const releaseOf = (held, number = sequence + 1) => {
    const release = header(16, number, RELEASE)
    release.set(held, 10)
    return release
  }
  function start(ready) {
    control.on('error', failure)
    control.on('close', () => failure(Error('The Dante control socket closed.')))
    control.on('message', (b, from) => {
      if (closed && handle && from.address===route.source && from.port===route.port &&
          b.length>=10 && b.length<=1500 && b.readUInt16BE(2)===b.length &&
          [VERSION,route.dbcp1,route.dbcp].includes(b.readUInt16BE(0)) &&
          b.readUInt16BE(4)===sequence+1 && b.readUInt16BE(6)===RELEASE) {
        const ok=b.readUInt16BE(8)===1
        return complete(ok,ok?'Released':'Release rejected')
      }
      // Both requests arrived and the transmitter opened two flows: give the second one back.
      if (!closed && handle && resent && from.address === route.source && from.port === route.port && b.length >= 16 && b.length <= 1500 &&
          b.readUInt16BE(2) === b.length && b.readUInt16BE(4) === sequence && b.readUInt16BE(6) === CREATE && b.readUInt16BE(8) === 1 &&
          !handle.equals(b.subarray(10, 16))) {
        control.send(releaseOf(b.subarray(10, 16), sequence + 2), route.port, route.source, () => {})
        return
      }
      if (closed || handle || requestedAt == null ||
          from.address !== route.source || from.port !== route.port ||
          b.length < 10 || b.length > 1500 || b.readUInt16BE(2) !== b.length ||
          b.readUInt16BE(4) !== sequence || b.readUInt16BE(6) !== CREATE) return
      const version = b.readUInt16BE(0)
      if (version !== VERSION && version !== route.dbcp1 && version !== route.dbcp) return
      const code = b.readUInt16BE(8)
      if (code !== 1) return failure(Error(errors[code] || 'Dante subscription rejected (0x' + code.toString(16) + ').'))
      if (b.length < 16) return failure(Error('Incomplete Dante flow acknowledgement.'))
      handle = Buffer.from(b.subarray(10, 16))
      requestedAt = now()
      try { ready() } catch (error) { failure(error) }
    })
    control.bind(0, route.address, () => {
      if (closed) return
      try {
        requestedAt = now()
        timer = every(tick, 250)
        ask()
      } catch (error) { failure(error) }
    })
  }
  return {
    start, stop,
    accepts(from) {
      return !closed && !!handle && from.address === route.source &&
        Number.isInteger(from.port) && from.port >= 1024 && from.port <= 65535 &&
        from.port !== route.port && (!senderPort || from.port === senderPort)
    },
    received(port, time) {
      // Only a valid, accepted PCM packet can select a keepalive endpoint.
      senderPort = port
      lastAudio = time
    },
  }
}

module.exports = { createUnicastFlow }
