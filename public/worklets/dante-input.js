// Feed the analyser at the sender's sample rate. Network and audio clocks
// can drift. Bound latency, prime for two blocks, and underrun to silence.
class DanteInput extends AudioWorkletProcessor {
  constructor() {
    super()
    this.queue = new Float32Array(Math.round(sampleRate * 0.08))
    this.prime = Math.round(sampleRate * 0.02)
    this.reset()
    this.port.onmessage = ({ data }) => {
      if (data === null) return this.reset()
      if (!(data instanceof Float32Array) || data.length !== sampleRate / 100) return
      if (this.count + data.length > this.queue.length) {
        this.read = (this.read + this.count - this.prime) % this.queue.length
        this.count = this.prime
      }
      const at = (this.read + this.count) % this.queue.length
      // Queue length and write cursor are exact multiples of 10 ms.
      this.queue.set(data, at)
      this.count += data.length
    }
  }
  reset() {
    this.read = this.count = 0
    this.playing = false
  }
  process(_, outputs) {
    const out = outputs[0][0]
    if (this.count >= this.prime) this.playing = true
    if (!this.playing) return true
    const frames = Math.min(out.length, this.count)
    for (let i = 0; i < frames; i++) {
      out[i] = this.queue[this.read++]
      if (this.read === this.queue.length) this.read = 0
    }
    this.count -= frames
    if (frames < out.length) this.playing = false
    return true
  }
}
registerProcessor('dante-input', DanteInput)
