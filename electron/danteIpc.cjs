const { createDanteReceiver, interfaces, validateRoute } = require('./danteAudio.cjs')
const { createDanteDiscovery } = require('./danteDiscovery.cjs')

// Only the current main frame can open a receiver. Distinct tokens keep a
// delayed Stop or an old scan from owning a replacement input.
function registerDante(ipc, currentFrame) {
  let scan
  const sessions = new Map()
  let catalog = [], scannedAt = 0
  function stopScan() {
    const old = scan
    scan = null
    old?.browser.stop()
  }
  function stopAudio(slot) {
    const old = sessions.get(slot)
    sessions.delete(slot)
    old?.receiver.stop()
  }
  const tokenOk = id => typeof id === 'string' && id.length > 0 && id.length <= 64
  ipc.handle('dante:interfaces', event => currentFrame(event) ? interfaces() : [])
  ipc.handle('dante:scan', async (event, id, address) => {
    if (!currentFrame(event) || !tokenOk(id) || !interfaces().some(n => n.address === address)) {
      return {error:'Choose an available Dante network.'}
    }
    stopScan()
    const job = scan = { id, browser:createDanteDiscovery() }
    try {
      const flows = await job.browser.scan(address)
      if (scan !== job) return {flows:[]}
      catalog = flows.filter(row => row.kind === 'unicast' && !row.disabled)
      scannedAt = Date.now()
      return {flows}
    } catch (e) { return {error:e.message} }
    finally { if (scan === job) stopScan() }
  })
  ipc.handle('dante:cancel', (event,id) => {
    if (currentFrame(event) && scan?.id === id) stopScan()
  })
  ipc.handle('dante:stop', (event,id) => {
    if (!currentFrame(event)) return
    for (const [slot,job] of sessions) if (job.id === id) stopAudio(slot)
  })
  ipc.on('dante:ack', (event,id) => {
    if (!currentFrame(event)) return
    for (const job of sessions.values()) if (job.id === id && job.pending) job.pending--
  })
  ipc.handle('dante:start', async (event,id,input) => {
    if (!currentFrame(event) || !tokenOk(id)) return {error:'Invalid audio session.'}
    let candidate = input
    if (input?.kind === 'unicast') {
      // Only address the device/port returned by a recent scan. Neither a saved
      // profile nor the renderer can supply an arbitrary subscription target.
      const lookup = channel => catalog.find(row => row.device === input.device &&
        row.address === input.address && row.source === input.source && row.channel === channel)
      const first = lookup(input.channel)
      const second = input.secondChannel == null ? null : lookup(input.secondChannel)
      const age = Date.now() - scannedAt
      if (age < 0 || age > 300000 || !first || first.sampleRate !== input.sampleRate ||
          (input.secondChannel != null && (!second || second === first ||
            second.fpp[0] !== first.fpp[0] || second.fpp[1] !== first.fpp[1] ||
            second.bits !== first.bits || second.sampleRate !== first.sampleRate || second.port !== first.port))) {
        return {error:'Open Dante input and scan again to confirm this transmitter and its channels.',invalid:true}
      }
      candidate = {...first, secondChannel:second?.channel ?? null}
    }
    const route = validateRoute(candidate)
    if (!route) return {error:'Check the Dante address, channels and format.',invalid:true}
    const slot = id.startsWith('preview-') ? 'preview' : 'analysis'
    stopAudio(slot)
    const sender = event.sender
    const job = {id, pending:0}
    sessions.set(slot, job)
    const send = payload => {
      if (sessions.get(slot) !== job || sender.isDestroyed()) return
      sender.send('dante:input', id, payload)
    }
    job.receiver = createDanteReceiver({
      onStatus:status => send({status}),
      onAudio:samples => {
        // At most eight blocks in flight, even when the renderer is stalled.
        if (job.pending >= 8) return
        job.pending++
        send({samples, at:Date.now()})
      },
    })
    try {
      await job.receiver.start(route)
      return sessions.get(slot) === job ? {success:true} : {error:'Dante input cancelled.'}
    } catch (e) {
      if (sessions.get(slot) === job) stopAudio(slot)
      return {error:e.message}
    }
  })
  return () => { stopScan(); stopAudio('analysis'); stopAudio('preview'); catalog = [] }
}
module.exports = { registerDante }
