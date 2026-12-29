import { getAppAssetUrl } from '../utils/appAssetUrl.js'

export const DANTE_INPUT = 'dante:multicast'
export const RATES = [44100,48000,88200,96000,176400,192000]
export const BITS = [16,24,32]
export const channelLabel = route => route?.receiver
  ? 'TX ' + route.channel + ' → ' + route.receiver.device + ' RX ' + route.receiver.rx
  : route?.secondChannel
  ? 'Ch ' + route.channel + ' + ' + route.secondChannel : 'Ch ' + route?.channel

export function validGroup(group) {
  return typeof group === 'string' && /^239\.255\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/.test(group)
    && group.split('.').every(n => Number(n) <= 255)
}

async function release(api,id) {
  const result=await api.danteStop(id).catch(error=>({reason:error.message}))
  if (result && !result.confirmed) {
    const message = 'Dante cleanup · ' + (result.source || '') + ' ' + (result.handle || '') + ' · ' + result.reason
    window.dispatchEvent?.(new CustomEvent('dante-cleanup',{detail:message}))
    return result.routeError || message
  }
  return result?.routeError
}

export async function connectDante(context, route, onStatus, signal, preview = false, onLevel, onGap) {
  const api = window.electronAPI
  if (!api?.danteStart || !route || (route.kind !== 'unicast' && !validGroup(route.group))) {
    throw Object.assign(Error('Select a Dante input in the Mac app.'), {retry:false})
  }
  await context.audioWorklet.addModule(getAppAssetUrl('worklets/dante-input.js'))
  signal.throwIfAborted()
  const node = new AudioWorkletNode(context, 'dante-input', {
    numberOfInputs:0, numberOfOutputs:1, outputChannelCount:[1],
  })
  const id = (preview ? 'preview-' : '') + crypto.randomUUID()
  let incomplete = false
  node.port.onmessage = ({data})=>{if(data==='gap'){incomplete=true;onGap?.()}}
  const detach = api.onDanteInput(id, ({samples,at,status,level}) => {
    if (signal.aborted) return
    if (level) {
      onLevel?.(incomplete && level.health!=='dropout' ? {...level,health:'incomplete'} : level)
      incomplete=false
      return
    }
    if (status) {
      if (status.state !== 'receiving') node.port.postMessage(null)
      onStatus(status)
    } else if (samples instanceof Float32Array && Date.now() - at < 100) {
      node.port.postMessage(samples, [samples.buffer])
    } else { incomplete=true; onGap?.() }
  })
  signal.addEventListener('abort', () => {
    detach()
    node.disconnect()
    node.port.close()
    void release(api,id)
  }, {once:true})
  const result = await api.danteStart(id,route)
  signal.throwIfAborted()
  if (!result?.success) throw Object.assign(Error(result?.error || 'Dante input unavailable.'), {retry:!result?.invalid, missing:Boolean(result?.missing)})
  return node
}

// Muted checks receive counters only. No AudioContext or speaker is opened.
export function checkDanteLevel(route, signal, report, duration=1500) {
  const api=window.electronAPI
  const id='meter-'+crypto.randomUUID()
  return new Promise(resolve=>{
    let timer, done=false
    const peak={peak:0,a:0,b:0,packets:0}
    const detach=api.onDanteInput(id,({status,level})=>{
      if (done) return
      if (status?.state==='error') return finish(status.message)
      if (!level) return
      for (const key of ['peak','a','b','packets']) peak[key]=Math.max(peak[key],level[key])
      peak.health=level.health
      if (!route.receiver) report({...peak})
    })
    function cancel(){ finish('Cancelled') }
    async function finish(error) {
      if (done) return
      done=true
      detach()
      clearTimeout(timer)
      signal.removeEventListener('abort',cancel)
      const cleanup = await release(api,id)
      if (route.receiver && (error || cleanup)) resolve({peak:0,a:0,b:0,packets:0,error:error || cleanup})
      else resolve({...peak,error:error || cleanup})
    }
    if (signal.aborted) return cancel()
    signal.addEventListener('abort',cancel,{once:true})
    timer=setTimeout(()=>finish('No response'),10500)
    api.danteStart(id,route).then(result=>{
      if (done) return
      if (!result.success) return finish(result.error)
      clearTimeout(timer)
      timer=setTimeout(()=>finish(),duration)
    }).catch(e=>finish(e.message))
  })
}
export const peakDb = value => value>0 ? 20*Math.log10(value) : -Infinity
export const dbText = value => value>0 ? peakDb(value).toFixed(1)+' dBFS' : '−∞ dBFS'
export const levelLabel = level => !level ? 'Not checked' : level.error || (level.health==='incomplete' ? 'Incomplete audio' : level.health==='dropout' ? 'Dropout' : !level.packets || level.interval===0 ? 'No packets' :
  !level.peak ? 'Digital silence' : peakDb(level.peak)<-75 ? 'Near noise floor' : peakDb(level.peak)<-45 ? 'Very quiet' : 'Signal')
