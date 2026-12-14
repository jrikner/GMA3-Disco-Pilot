/**
 * The generated proof track (planted verse, breakdown, build and drop at 128 BPM), shared by
 * pipelineProof.test.mjs and the app end-to-end test, which plays it as a WAV.
 */
export const SR = 44100, BPM = 128, BEAT = 60 / BPM, BAR = 4 * BEAT
export const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
// planted section starts, in seconds: 16 bars verse, 8 breakdown, 8 build, then 16 of drop
export const AT = { breakdown: 16 * BAR, build: 24 * BAR, drop: 32 * BAR }

/**
 * EDM-style: verse (kick + bass + hat), breakdown (pad only), build (riser noise + snare roll
 * doubling to 16ths), drop (kick + bass back, louder, with a lead). withDrop false: the build ends into the pad again.
 */
export function track({ withDrop = true } = {}) {
  const out = new Float32Array(Math.floor(48 * BAR * SR)), r = rng(9)
  for (let i = 0; i < out.length; i++) {
    const t = i / SR, b = t / BEAT, ph = (b % 1) * BEAT
    let s = 0.05 * Math.sin(2 * Math.PI * 440 * t) + 0.04 * Math.sin(2 * Math.PI * 660 * t) // pad
    if (t < AT.breakdown || (withDrop && t >= AT.drop)) {
      const g = t < AT.breakdown ? 0.6 : 1 // the drop is the loudest part
      if (t >= AT.drop) s += 0.06 * Math.sign(Math.sin(2 * Math.PI * 330 * t)) // lead
      s += g * 0.8 * Math.exp(-ph * 18) * Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-ph * 30)) * ph) // kick
      s += g * 0.25 * Math.sin(2 * Math.PI * 55 * t) * (1 - Math.exp(-ph * 20)) // sidechained bass
      if (b % 1 >= 0.5 && b % 1 < 0.55) s += 0.1 * (r() * 2 - 1) // offbeat hat
    } else if (t >= AT.build && t < AT.drop) {
      const p = (t - AT.build) / (AT.drop - AT.build), div = p < 0.5 ? 1 : p < 0.75 ? 2 : 4
      s += 0.08 * p * (r() * 2 - 1) // riser
      s += 0.12 * Math.exp(-(((b * div) % 1) * BEAT / div) * 40) * (r() * 2 - 1) // snare roll
    }
    out[i] = s
  }
  return out
}

/** 16-bit mono WAV bytes of samples. */
export function wav(samples) {
  const data = Buffer.alloc(samples.length * 2)
  for (let i = 0; i < samples.length; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), i * 2)
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(SR, 24); h.writeUInt32LE(SR * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34)
  h.write('data', 36); h.writeUInt32LE(data.length, 40)
  return Buffer.concat([h, data])
}
