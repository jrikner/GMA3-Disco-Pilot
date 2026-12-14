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
function openReceive(port, { createServer, createSocket = dgram.createSocket, timeoutMs = 3000 }) {
  return new Promise((resolve) => {
    const probe = createSocket({ type: 'udp4', reuseAddr: false })
    probe.once('error', (err) => {
      try { probe.close() } catch { /* never bound */ }
      resolve({ success: false, error: portError(port, err) })
    })
    probe.once('listening', () => probe.close(() => {
      let server
      try { server = createServer(port) } catch (err) { resolve({ success: false, error: portError(port, err) }); return }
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
