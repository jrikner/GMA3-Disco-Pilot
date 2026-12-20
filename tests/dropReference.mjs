import fs from 'node:fs'
import { startOfflineBPMDetector, feedBPMDetector, stopBPMDetector } from '../src/audio/bpmDetector.js'
const audio = new URL('../public/test-audio/', import.meta.url)
export const { expectedDropTimesSec } = JSON.parse(fs.readFileSync(new URL('bpm125-drop-validation.cues.json', audio))).dropValidation
// ponytail: the section detector reports none of this recording's drops (their dips are too short to be
// a breakdown). The old drop detector caught two, but it may no longer strobe or hit by itself (only a
// confirmed drop does), so this clip now plays without a hit. Assert the hits again once the section detector catches them.

function readWavMono(file) {
  const buf = fs.readFileSync(file)
  let offset = 12
  let fmt = null
  while (offset < buf.length) {
    const id = buf.toString('ascii', offset, offset + 4)
    const size = buf.readUInt32LE(offset + 4)
    if (id === 'fmt ') fmt = { channels: buf.readUInt16LE(offset + 10), sampleRate: buf.readUInt32LE(offset + 12) }
    if (id === 'data') {
      const frames = size / (fmt.channels * 2)
      const out = new Float32Array(frames)
      for (let i = 0; i < frames; i++) {
        let sum = 0
        for (let c = 0; c < fmt.channels; c++) sum += buf.readInt16LE(offset + 8 + (i * fmt.channels + c) * 2)
        out[i] = sum / fmt.channels / 32768
      }
      return { samples: out, sampleRate: fmt.sampleRate }
    }
    offset += 8 + size
  }
  throw new Error('no data chunk')
}

/** Detector frames with their time in seconds, driven from the sample clock. */
export function detectorFrames() {
  const { samples, sampleRate } = readWavMono(new URL('bpm125-drop-validation.wav', audio))
  let fed = 0
  const frames = []
  startOfflineBPMDetector(sampleRate, (frame) => frames.push({ t: fed / sampleRate, frame }))
  for (let i = 0; i + 128 <= samples.length; i += 128) {
    fed = i + 128
    feedBPMDetector(samples.subarray(i, i + 128))
  }
  stopBPMDetector()
  return frames
}

