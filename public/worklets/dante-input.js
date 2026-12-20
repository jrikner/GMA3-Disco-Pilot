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
        this.port.postMessage?.('gap')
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
    if (frames < out.length) { this.playing = false; this.port.postMessage?.('gap') }
    return true
  }
}
registerProcessor('dante-input', DanteInput)

// Local audition only. Measure samples actually rendered in this graph after
// independent trim, boost and peak limiting. No connection to analysis.
class DanteMonitorOutput extends AudioWorkletProcessor {
  constructor() {
    super()
    this.frames = this.power = this.peak = this.gain = 0
    this.ceiling = 0.79
    this.reduction = 1
    this.target = 0
    this.port.onmessage = ({ data }) => {
      if (Number.isFinite(data)) this.target = 10 ** (Math.max(-60, Math.min(42,data))/20)
    }
  }
  process(inputs,outputs) {
    const samples = inputs[0]?.[0]
    const output = outputs[0][0]
    for (let i=0;i<output.length;i++) {
      this.gain += (this.target-this.gain) * 0.005
      const x = (samples?.[i] || 0) * this.gain
      this.reduction = Math.min(1,this.reduction + 1/(sampleRate*0.25),this.ceiling/(Math.abs(x)||1e-12))
      output[i] = x*this.reduction
      this.power+=output[i]*output[i]
      this.peak = Math.max(this.peak,Math.abs(output[i]))
      if (this.reduction<0.999) this.limited = true
    }
    this.frames += output.length
    if (this.frames >= sampleRate/10) {
      this.port.postMessage({peak:this.peak,rms:Math.sqrt(this.power/this.frames),limited:!!this.limited})
      this.frames = this.power = this.peak = 0
      this.limited=false
    }
    return true
  }
}
registerProcessor('dante-monitor-output',DanteMonitorOutput)
