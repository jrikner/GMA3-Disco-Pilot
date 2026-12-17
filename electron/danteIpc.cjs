const { createDanteReceiver, interfaces, validateRoute } = require('./danteAudio.cjs')
const { createDanteDiscovery } = require('./danteDiscovery.cjs')

// Only the current main frame can open a receiver. Distinct tokens keep a
// delayed Stop or an old scan from owning a replacement input.
function registerDante(ipc, currentFrame) {
  let scan, active
  function stopScan() {
    const old = scan
    scan = null
    old?.browser.stop()
  }
  function stopAudio() {
    const old = active
    active = null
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
      return { flows:scan === job ? flows : [] }
    } catch (e) { return {error:e.message} }
    finally { if (scan === job) stopScan() }
  })
  ipc.handle('dante:cancel', (event,id) => {
    if (currentFrame(event) && scan?.id === id) stopScan()
  })
  ipc.handle('dante:stop', (event,id) => {
    if (currentFrame(event) && active?.id === id) stopAudio()
  })
  ipc.on('dante:ack', (event,id) => {
    if (currentFrame(event) && active?.id === id && active.pending) active.pending--
  })
  ipc.handle('dante:start', async (event,id,input) => {
    if (!currentFrame(event) || !tokenOk(id)) return {error:'Invalid audio session.'}
    const route = validateRoute(input)
    if (!route) return {error:'Check the multicast address, channels and format.',invalid:true}
    stopAudio()
    const sender = event.sender
    const job = active = {id, pending:0}
    const send = payload => {
      if (active !== job || sender.isDestroyed()) return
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
      return active === job ? {success:true} : {error:'Dante input cancelled.'}
    } catch (e) {
      if (active === job) stopAudio()
      return {error:e.message}
    }
  })
  return () => { stopScan(); stopAudio() }
}
module.exports = { registerDante }
