const { meterBank } = require('./danteMeters.cjs')
const { readReceivers, readPatch, resolvePatch } = require('./dantePatch.cjs')
const { createDanteReceiver, interfaces, validateRoute } = require('./danteAudio.cjs')
const { createDanteDiscovery } = require('./danteDiscovery.cjs')

// Chromium may hide device labels until microphone access is granted.
// Read only the default Core Audio output name without opening a microphone.
let defaultOutput
function playbackName() {
  if(process.platform!=='darwin')return ''
  if(!defaultOutput){
    defaultOutput=new Promise(resolve=>{
      require('node:child_process').execFile('/usr/sbin/system_profiler',['SPAudioDataType','-json'],
        {timeout:4000,maxBuffer:512*1024},(error,text)=>{
          try {
            const devices=JSON.parse(text).SPAudioDataType.flatMap(d=>d._items||[])
            resolve(devices.find(d=>d.coreaudio_default_audio_output_device==='spaudio_yes')?._name || '')
          } catch {resolve('')}
        })
    })
    setTimeout(()=>{defaultOutput=null},5000).unref()
  }
  return defaultOutput
}

// Only the current main frame can open a receiver. Distinct tokens keep a
// delayed Stop or an old scan from owning a replacement input.
function registerDante(ipc, currentFrame) {
  let scan, meters
  function stopMeters() {
    meters?.bank.stop()
    meters=undefined
  }
  const sessions = new Map()
  let catalog = [], endpoints = [], scannedAt = 0
  function stopScan() {
    const old = scan
    scan = null
    old?.abort.abort()
    old?.browser.stop()
  }
  function stopAudio(slot) {
    const old = sessions.get(slot)
    sessions.delete(slot)
    clearTimeout(old?.timeout)
    old?.abort.abort()
    old?.receiver?.stop()
  }
  const tokenOk = id => typeof id === 'string' && id.length > 0 && id.length <= 64
  ipc.handle('dante:output', event=>currentFrame(event)?playbackName():'')
  ipc.handle('dante:interfaces', event => currentFrame(event) ? interfaces() : [])
  ipc.handle('dante:scan', async (event, id, address) => {
    if (!currentFrame(event) || !tokenOk(id) || !interfaces().some(n => n.address === address)) {
      return {error:'Choose an available Dante network.'}
    }
    stopScan()
    stopMeters()
    const job = scan = { id, browser:createDanteDiscovery(), abort:new AbortController() }
    catalog = []
    endpoints = []
    try {
      const discovered = await job.browser.scan(address,true)
      const flows = discovered.filter(r=>r.kind!=='receiver' && r.kind!=='meter')
      const devices = discovered.filter(r=>r.kind==='receiver')
      const receivers = await readReceivers(devices,flows.filter(r=>r.kind==='unicast'),job.abort.signal)
      if (scan !== job) return {flows:[]}
      catalog = flows.filter(row => row.kind === 'unicast' && !row.disabled)
      scannedAt = Date.now()
      endpoints = devices
      const targets=discovered.filter(r=>r.kind==='meter')
      if(targets.length && currentFrame(event)) {
        const bank=meterBank(targets,frames=>{
          if(event.sender.isDestroyed() || !currentFrame(event))return stopMeters()
          event.sender.send('dante:input',id,{frames})
        })
        meters={id,bank}
      }
      return {flows,receivers}
    } catch (e) { return {error:e.message} }
    finally { if (scan === job) stopScan() }
  })
  ipc.on('dante:renew',(event,id)=>{
    if (meters?.id===id && currentFrame(event))meters?.bank.renew()
  })
  ipc.handle('dante:cancel', (event,id) => {
    if (!currentFrame(event))return
    if (scan?.id===id) stopScan()
    if (meters?.id===id) stopMeters()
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
    let receiver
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
      if (input.receiver) {
        receiver = endpoints.find(d=>d.address===first.address && d.device===input.receiver.device && d.source===input.receiver.source)
        if (!receiver || second || !Number.isInteger(input.receiver.rx)) return {error:'Refresh the receiver patch.',invalid:true}
      }
    }
    const route = validateRoute(candidate)
    if (!route) return {error:'Check the Dante address, channels and format.',invalid:true}
    const slot = id.startsWith('meter-') ? 'meter' : id.startsWith('preview-') ? 'preview' : 'analysis'
    stopAudio(slot)
    const sender = event.sender
    const job = {id, pending:0, abort:new AbortController()}
    sessions.set(slot, job)
    const send = payload => {
      if (sessions.get(slot) !== job || sender.isDestroyed()) return
      sender.send('dante:input', id, payload)
    }
    if (receiver) {
      // Re-read the selected output before every connection. A stale selection
      // must not silently open an unrelated channel after a desk repatch.
      let match
      try {
        const rows=await readPatch(receiver,job.abort.signal)
        match=resolvePatch(receiver,rows,catalog).find(row=>row.rx===input.receiver.rx)?.tx
      } catch { /* fail closed */ }
      if (sessions.get(slot)!==job) return {error:'Dante input cancelled.'}
      if (!match || match.source!==route.source || match.channel!==route.channel || match.device!==route.device) {
        stopAudio(slot)
        return {error:'Receiver patch changed or unavailable. Refresh the patch and select the output again.',invalid:true}
      }
    }
    if (slot==='meter') {
      job.timeout=setTimeout(()=>{
        if (sessions.get(slot)!==job) return
        send({status:{state:'error',message:'Signal check ended.'}})
        stopAudio(slot)
      },5000)
    }
    job.receiver = createDanteReceiver({
      onStatus:status => send({status}),
      onLevel:level=>send({level}),
      onAudio:slot==='meter' ? null : samples => {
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
  return () => { stopMeters(); stopScan(); stopAudio('analysis'); stopAudio('preview'); stopAudio('meter'); catalog = []; endpoints = [] }
}
module.exports = { registerDante }
