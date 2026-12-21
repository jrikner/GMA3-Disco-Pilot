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
  // The main process can stop a failed or superseded stream before its
  // renderer sees the error. Keep that stream's release result for Stop.
  const releases = new Map()
  let catalog = [], endpoints = [], scannedAt = 0
  // A level sweep opens many muted checks on one device. Confirm that device once per sweep, not per channel.
  // Every check still re-reads the receiver patch, and a started input always looks again.
  let confirmed = null
  function stopScan() {
    const old = scan
    scan = null
    old?.abort.abort()
    old?.browser.stop()
  }
  function stopAudio(slot, requested=false) {
    const old = sessions.get(slot)
    sessions.delete(slot)
    clearTimeout(old?.timeout)
    old?.abort.abort()
    old?.browser?.stop()
    const cleanup = old?.receiver?.stop()
    if (cleanup && !requested) {
      releases.set(old.id,cleanup)
      if (releases.size>32) releases.delete(releases.keys().next().value)
    }
    return cleanup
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
      return {flows,receivers,limited:Boolean(discovered.limited)}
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
  ipc.handle('dante:stop', async (event,id) => {
    if (!currentFrame(event)) return
    for (const [slot,job] of sessions) if (job.id === id) {
      // Stop audio first. Never publish a muted RX reading under an old
      // route if the patch moved during the measurement.
      const cleanup = stopAudio(slot,true)
      if (slot==='meter' && job.checkPatch && job.ready) {
        const [result,error] = await Promise.all([cleanup,job.checkPatch()])
        return {...result,routeError:error}
      }
      return cleanup
    }
    const cleanup=releases.get(id)
    releases.delete(id)
    return cleanup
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
      if (age < 0 || !first || first.name !== input.name || first.sampleRate !== input.sampleRate ||
          first.bits !== input.bits || first.channels !== input.channels || String(first.fpp)!==String(input.fpp) ||
          (input.secondChannel != null && (!second || second === first || second.name!==input.secondName ||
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
    if (route.kind==='unicast') {
      // The picker is only a starting point. Repeat discovery before opening
      // any saved TX, preview or muted check, including both sides of a mix.
      const devices = JSON.stringify([route.address,route.device,receiver?.device,scannedAt])
      let fresh
      if (slot==='meter' && confirmed?.devices===devices && Date.now()-confirmed.at<60000) fresh=confirmed.rows
      else {
        const browser = job.browser = createDanteDiscovery()
        try { fresh = await browser.scan(route.address,!!receiver,[route.device,receiver?.device]) } catch { fresh=[] }
        finally { browser.stop(); job.browser=null }
        confirmed = fresh.length ? {devices,at:Date.now(),rows:fresh} : null
      }
      if (sessions.get(slot)!==job) return {error:'Dante input cancelled.'}
      const verify=(channel,name)=>{
        const matches=fresh.filter(r=>r.kind==='unicast' && !r.disabled && r.address===route.address &&
          r.device===route.device && r.channel===channel)
        return matches.length===1 && matches[0].name===name &&
          ['bits','sampleRate','port','source','dbcp','dbcp1','channels'].every(key=>matches[0][key]===route[key]) &&
          String(matches[0].fpp)===String(route.fpp)
      }
      if (!verify(route.channel,input.name) || route.secondChannel && !verify(route.secondChannel,input.secondName) ||
          receiver && !fresh.some(r=>r.kind==='receiver' && r.device===receiver.device && r.source===receiver.source && r.address===receiver.address)) {
        stopAudio(slot)
        confirmed=null
        // Absent is not changed: during a reconnect the renderer may ask again until it is back.
        const absent=(list,kind,want)=>want && !list.some(r=>r.kind===kind && r.device===want.device)
        if (absent(fresh,'unicast',route) || absent(fresh,'receiver',receiver)) {
          return {invalid:true,missing:true,error:route.device+' is not on the Dante network. Check its power and cable.'}
        }
        return {invalid:true,error:'Transmitter or receiver changed. Scan again and reselect the source.'}
      }
      job.channels=fresh.filter(r=>r.kind==='unicast' && !r.disabled)
    }
    if (receiver) {
      // Re-read the selected output before every connection. A stale selection
      // must not silently open an unrelated channel after a desk repatch.
      job.checkPatch=async signal=>{
        let current='unavailable'
        try {
          const rows=await readPatch(receiver,signal)
          const selected=resolvePatch(receiver,rows,job.channels).find(row=>row.rx===input.receiver.rx)
          const match=selected?.tx
          if (selected) current=selected.txDevice ? selected.txDevice+' '+selected.txLabel : 'unpatched'
          if (match && selected.txLabel===input.receiver.txLabel && selected.label===input.receiver.label &&
              match.source===route.source && match.channel===route.channel && match.device===route.device) return
        } catch { /* fail closed */ }
        return 'Receiver patch changed or unavailable. '+receiver.device+' RX '+input.receiver.rx+
          ' expected '+route.device+' '+input.receiver.txLabel+', now '+current+'. Refresh and select again.'
      }
      const error=await job.checkPatch(job.abort.signal)
      if (sessions.get(slot)!==job) return {error:'Dante input cancelled.'}
      if (error) {
        stopAudio(slot)
        return {error,invalid:true}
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
      onLevel:level=>{send({level:job.skipped?{...level,health:'incomplete'}:level});job.skipped=false},
      onAudio:slot==='meter' ? null : samples => {
        // At most eight blocks in flight, even when the renderer is stalled.
        if (job.pending >= 8) {job.skipped=true;return}
        job.pending++
        send({samples, at:Date.now()})
      },
    })
    try {
      await job.receiver.start(route)
      job.ready=true
      return sessions.get(slot) === job ? {success:true} : {error:'Dante input cancelled.'}
    } catch (e) {
      if (sessions.get(slot) === job) stopAudio(slot)
      return {error:e.message}
    }
  })
  return () => { stopMeters(); stopScan(); stopAudio('analysis'); stopAudio('preview'); stopAudio('meter'); releases.clear(); catalog = []; endpoints = [] }
}
module.exports = { registerDante }
