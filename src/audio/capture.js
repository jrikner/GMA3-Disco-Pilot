import {clampInputGain} from './inputGain.js'
/**
 * Audio capture via Web Audio API
 * Provides a shared AudioContext and mic stream for BPM and genre detectors.
 */

import { connectDante, DANTE_INPUT, RATES } from './dante.js'

let pending = null
let audioContext = null
let micStream = null
let sourceNode = null
let inputGainNode = null
let silentMonitorNode = null
let currentDeviceId = null
let currentInputGain = 1.6

export function getRawInput() {
  return sourceNode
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

export async function startCapture(deviceId = null, { route, onStatus, onLevel, onGap, gain } = {}) {
  if (audioContext && sourceNode && currentDeviceId !== deviceId) {
    await stopCapture()
  }

  if (audioContext && sourceNode) {
    if (audioContext.state === 'suspended') {
      await audioContext.resume()
    }
    return { audioContext, sourceNode: inputGainNode, rawSourceNode: sourceNode, stream: micStream }
  }

  const controller = pending = new AbortController()
  const { signal } = controller
  const network = deviceId === DANTE_INPUT
  let stream = null
  if (!network) {
    const allow = window.electronAPI?.requestMicrophone
    if (allow && !(await allow())) throw new DOMException('Microphone access denied.', 'NotAllowedError')
    signal.throwIfAborted()
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    if (deviceId) audio.deviceId = { exact: deviceId }
    stream = await navigator.mediaDevices.getUserMedia({ audio })
    if (signal.aborted) {
      stream.getTracks().forEach(t => t.stop())
      signal.throwIfAborted()
    }
    micStream = stream
  }
  const context = audioContext = new AudioContext(network && RATES.includes(route?.sampleRate)
    ? { sampleRate:route.sampleRate } : {})
  if (context.state === 'suspended') await context.resume()
  signal.throwIfAborted()
  const input = network ? await connectDante(context, route, onStatus, signal, false, onLevel, onGap) : context.createMediaStreamSource(stream)
  signal.throwIfAborted()
  sourceNode = input
  inputGainNode = audioContext.createGain()
  currentInputGain = clampInputGain(gain ?? currentInputGain,deviceId)
  inputGainNode.gain.value = currentInputGain
  currentDeviceId = deviceId

  // Keep the graph alive while remaining silent in local monitors.
  // Some browsers/drivers only run analyzers when an output path exists.
  silentMonitorNode = audioContext.createGain()
  silentMonitorNode.gain.value = 0
  sourceNode.connect(inputGainNode)
  inputGainNode.connect(silentMonitorNode)
  silentMonitorNode.connect(audioContext.destination)

  return { audioContext, sourceNode: inputGainNode, rawSourceNode: sourceNode, stream }
}

export async function stopCapture() {
  pending?.abort()
  pending = null
  if (micStream) {
    micStream.getTracks().forEach(t => t.stop())
    micStream = null
  }
  if (audioContext) {
    const closing = audioContext
    audioContext = null
    sourceNode = null
    inputGainNode = null
    silentMonitorNode = null
    currentDeviceId = null
    if (closing.state !== 'closed') await closing.close()
  }
}

export function getAudioContext() {
  return audioContext
}

export function getSourceNode() {
  return inputGainNode || sourceNode
}

export function setInputGain(value, { immediate = false } = {}) {
  currentInputGain = clampInputGain(value,currentDeviceId)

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

/** `reconnecting`: this input was running and dropped out, so an absent device may still come back. */
export function captureFailure(error, { reconnecting = false } = {}) {
  if (reconnecting && error?.missing) return {retry:true, message:error.message+' Retrying…'}
  if (error?.retry === false) return {retry:false, message:error.message}
  if (error?.name === 'NotSupportedError') {
    return { retry:false, message:'Audio capture unavailable. Check your input or open the Mac app, then press Start Listening.' }
  }
  if (['SecurityError','NotAllowedError'].includes(error?.name)) {
    return { retry:false, message:'Microphone access denied. Allow access in System Settings, then press Start Listening.' }
  }
  return { retry:true, message:error?.message || 'Unable to start audio capture.' }
}
