/**
 * Audio capture via Web Audio API
 * Provides a shared AudioContext and mic stream for BPM and genre detectors.
 */

let audioContext = null
let micStream = null
let sourceNode = null
let inputGainNode = null
let silentMonitorNode = null
let currentDeviceId = null
let currentInputGain = 1.6

const MIN_INPUT_GAIN = 0.25
const MAX_INPUT_GAIN = 8

function clampInputGain(value) {
  return Math.min(MAX_INPUT_GAIN, Math.max(MIN_INPUT_GAIN, value))
}

export async function listAudioDevices() {
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices.filter(d => d.kind === 'audioinput')
}

// ponytail: virtual inputs are told by name only; add a name here when one slips through.
const VIRTUAL_INPUT = /virtual|blackhole|soundflower|loopback|aggregate|zoomaudio|teams|vb-?cable|cable output|\bndi\b|\bobs\b|krisp/i

/**
 * When the system default input is silent: the input to offer instead (the
 * built-in microphone, else another physical input), or null. Never anything
 * when the operator chose an input (`chosenId`).
 */
export function silentDefaultAlternative(devices = [], chosenId = null) {
  if (chosenId) return null
  const inputs = devices.filter((d) => d.kind === 'audioinput')
  const alias = (d) => d.deviceId === 'default' || d.deviceId === 'communications'
  // Chromium lists the default twice: as "default" ("Default - <name>") and under its own id.
  const defaultEntry = inputs.find((d) => d.deviceId === 'default') || inputs[0]
  const defaultLabel = String(defaultEntry?.label || '').replace(/^Default - /, '')
  const others = inputs.filter((d) => !alias(d) && d.label !== defaultLabel && !VIRTUAL_INPUT.test(d.label || ''))
  return others.find((d) => /built-?in|internal|macbook/i.test(d.label || '')) || others[0] || null
}

export async function startCapture(deviceId = null) {
  if (audioContext && sourceNode && currentDeviceId !== deviceId) {
    await stopCapture()
  }

  if (audioContext && sourceNode) {
    if (audioContext.state === 'suspended') {
      await audioContext.resume()
    }
    return { audioContext, sourceNode }
  }

  const strictConstraints = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  }
  if (deviceId) strictConstraints.deviceId = { exact: deviceId }

  // Some drivers reject strict sample-rate/device constraints. Retry with a
  // relaxed constraint set so we still get a usable input stream.
  const relaxedConstraints = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  }
  if (deviceId) relaxedConstraints.deviceId = { exact: deviceId }

  let stream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: strictConstraints })
  } catch {
    stream = await navigator.mediaDevices.getUserMedia({ audio: relaxedConstraints })
  }

  micStream = stream
  audioContext = new AudioContext()
  if (audioContext.state === 'suspended') {
    await audioContext.resume()
  }
  sourceNode = audioContext.createMediaStreamSource(stream)
  inputGainNode = audioContext.createGain()
  currentInputGain = clampInputGain(currentInputGain)
  inputGainNode.gain.value = currentInputGain
  currentDeviceId = deviceId

  // Keep the graph alive while remaining silent in local monitors.
  // Some browsers/drivers only run analyzers when an output path exists.
  silentMonitorNode = audioContext.createGain()
  silentMonitorNode.gain.value = 0
  sourceNode.connect(inputGainNode)
  inputGainNode.connect(silentMonitorNode)
  silentMonitorNode.connect(audioContext.destination)

  return { audioContext, sourceNode: inputGainNode, rawSourceNode: sourceNode }
}

export async function stopCapture() {
  if (micStream) {
    micStream.getTracks().forEach(t => t.stop())
    micStream = null
  }
  if (audioContext) {
    await audioContext.close()
    audioContext = null
    sourceNode = null
    inputGainNode = null
    silentMonitorNode = null
    currentDeviceId = null
  }
}

export function getAudioContext() {
  return audioContext
}

export function getSourceNode() {
  return inputGainNode || sourceNode
}

export function setInputGain(value, { immediate = false } = {}) {
  currentInputGain = clampInputGain(value)

  if (!audioContext || !inputGainNode) {
    return currentInputGain
  }

  const at = audioContext.currentTime
  inputGainNode.gain.cancelScheduledValues(at)
  if (!immediate) {
    inputGainNode.gain.setValueAtTime(inputGainNode.gain.value, at)
    inputGainNode.gain.linearRampToValueAtTime(currentInputGain, at + 0.12)
  } else {
    inputGainNode.gain.setValueAtTime(currentInputGain, at)
  }

  return currentInputGain
}

export function getInputGain() {
  return currentInputGain
}
