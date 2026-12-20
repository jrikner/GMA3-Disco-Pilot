import { getAppAssetUrl } from '../utils/appAssetUrl.js'

// Take a copy before analysis gain. Keep the output clock and device separate
// so changing the listener's mix cannot move or interrupt the detector graph.
export async function startMonitor(source, sinkId, signal, report, lost) {
  if (!source || !sinkId || !AudioContext.prototype.setSinkId) throw Error('Choose an available monitor output.')
  signal.throwIfAborted()
  const ctx=new AudioContext({sinkId})
  let bus, output
  const stop=()=>{
    if(bus){
      try { source.disconnect(bus) } catch {}
      bus.stream.getTracks().forEach(track=>track.stop())
    }
    output?.disconnect?.()
    output?.port.close()
    void ctx.close().catch(()=>{})
  }
  signal.addEventListener('abort',stop,{once:true})
  try {
    await ctx.setSinkId(sinkId)
    signal.throwIfAborted()
    if(ctx.sinkId!==sinkId) throw Error('Monitor output unavailable.')
    ctx.addEventListener?.('sinkchange',()=>{if(!signal.aborted && ctx.sinkId!==sinkId)lost?.()})
    ctx.addEventListener?.('error',()=>{if(!signal.aborted)lost?.()})
    await ctx.audioWorklet.addModule(getAppAssetUrl('worklets/dante-input.js'))
    signal.throwIfAborted()
    bus=source.context.createMediaStreamDestination()
    bus.channelCount=1
    source.connect(bus)
    output=new AudioWorkletNode(ctx,'dante-monitor-output',{outputChannelCount:[1]})
    output.port.onmessage=({data})=>{if(!signal.aborted)report(data)}
    ctx.createMediaStreamSource(bus.stream).connect(output).connect(ctx.destination)
    await ctx.resume()
    signal.throwIfAborted()
    return value=>{if(!signal.aborted)output.port.postMessage(value)}
  } catch(error) {
    signal.removeEventListener('abort',stop)
    if(!signal.aborted)stop()
    throw error
  }
}
