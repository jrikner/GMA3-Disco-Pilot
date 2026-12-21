/**
 * The reply port: where the console answers (show import, console check, live layout).
 *
 * node-osc binds with reuseAddr and reports a bind failure later, as an event, so a second
 * app on the same port binds too and then hears nothing. A plain bind first tells "in use"
 * apart; the answer comes only once the port listens or has failed.
 */
const dgram = require('dgram')

function portError(port, err) {
  return err?.code === 'EADDRINUSE'
    ? `Reply port ${port} is in use: another Disco Pilot or another program is listening on it. Close it and try again.`
    : `Could not listen on reply port ${port}: ${err?.message || err}`
}

/** Resolves `{ success: true, server }` once listening, or `{ success: false, error }`. */
function openReceive(port, { createServer, createSocket = dgram.createSocket, timeoutMs = 3000, onBad = () => {} }) {
  return new Promise((resolve) => {
    const probe = createSocket({ type: 'udp4', reuseAddr: false })
    probe.once('error', (err) => {
      try { probe.close() } catch { /* never bound */ }
      resolve({ success: false, error: portError(port, err) })
    })
    probe.once('listening', () => probe.close(() => {
      let server
      try { server = createServer(port) } catch (err) { resolve({ success: false, error: portError(port, err) }); return }
      // Anything on the network can send junk to this port. node-osc reports a packet it cannot decode
      // as an "error" event, which would end the main process if nobody listened.
      let bad = 0
      server.on('error', (err) => { onBad(++bad, err) })
      const timer = setTimeout(() => resolve({ success: false, error: `Reply port ${port} did not open.` }), timeoutMs)
      // ponytail: node-osc keeps its socket private; this is the only way to hear a bind that fails in
      // the moment between the probe and the server. Replace with a public error event if node-osc adds one.
      server._sock?.once?.('error', (err) => { clearTimeout(timer); resolve({ success: false, error: portError(port, err) }) })
      server.once('listening', () => { clearTimeout(timer); resolve({ success: true, server }) })
    }))
    probe.bind(port, '0.0.0.0')
  })
}

module.exports = { openReceive, portError }
