import { getAppAssetUrl } from '../utils/appAssetUrl.js'

export const DANTE_INPUT = 'dante:multicast'
export const RATES = [44100,48000,88200,96000,176400,192000]
export const BITS = [16,24,32]
export const channelLabel = route => route?.secondChannel
  ? 'Ch ' + route.channel + ' + ' + route.secondChannel : 'Ch ' + route?.channel

export function validGroup(group) {
  return typeof group === 'string' && /^239\.255\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/.test(group)
    && group.split('.').every(n => Number(n) <= 255)
}

export async function connectDante(context, route, onStatus, signal, preview = false) {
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
  const detach = api.onDanteInput(id, ({samples,at,status}) => {
    if (signal.aborted) return
    if (status) {
      if (status.state !== 'receiving') node.port.postMessage(null)
      onStatus(status)
    } else if (samples instanceof Float32Array && Date.now() - at < 100) {
      node.port.postMessage(samples, [samples.buffer])
    }
  })
  signal.addEventListener('abort', () => {
    detach()
    node.port.close()
    void api.danteStop(id).catch(() => {})
  }, {once:true})
  const result = await api.danteStart(id,route)
  signal.throwIfAborted()
  if (!result?.success) throw Object.assign(Error(result?.error || 'Dante input unavailable.'), {retry:!result?.invalid})
  return node
}
