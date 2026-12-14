/**
 * Observe the engine's send callback before queueing. Keep the emitted values,
 * including same-frame rewrites, separate from the detector and held base BPM.
 */
import assert from 'node:assert/strict'

export function isOctave(a, b) {
  return a > 0 && b > 0 && [0.5, 2].some(r => Math.abs(b / (a * r) - 1) < 0.04)
}

const median = values => values.sort((a,b) => a - b)[values.length >> 1] ?? null

export function speedTrace(masters) {
  const commands = [], baseChanges = [], detectorFlips = []
  const current = { beat: null, move: null }
  const samples = { base: [], beat: [], move: [] }
  let previousDetector = null, previousBase = null, cursor = 0

  return {
    command(time, command, action) {
      if (!['bpm', 'bpm:move'].includes(action)) return
      const layer = action === 'bpm' ? 'beat' : 'move'
      const match = /^Master 3\.(\d+) At BPM ([\d.]+)$/.exec(command)
      assert(match && Number(match[1]) === masters[layer], command)
      const value = Number(match[2])
      assert(value > 0 && value <= 225)
      commands.push({ time, layer, command, before: current[layer], value })
      current[layer] = value
    },
    frame(time, frame, state) {
      const base = state.bpmSent
      const raw = frame.rms > 0 && !frame.isSilent && frame.bpm > 0 ? frame.bpm : null
      if (isOctave(previousDetector, raw)) detectorFlips.push({ time, before: previousDetector, value: raw })
      const baseFlip = isOctave(previousBase, base)
      if (base !== previousBase) baseChanges.push({ time, before: previousBase, value: base, raw, baseFlip })
      while (cursor < commands.length) {
        const c = commands[cursor++]
        // A send occurs before the engine updates its last tempo. Attach the
        // state observed at frame end, not the previous state in the callback.
        c.baseAtFrameEnd = base
        c.baseOctaveInFrame = baseFlip
        c.section = state.section
        c.rateAtFrameEnd = (c.layer === 'beat' ? state.layers?.dimmer : state.layers?.movement)?.rate ?? 1
        c.layerActiveAtFrameEnd = Boolean(state.active[c.layer === 'beat' ? 'dimmer' : 'movement'])
      }
      if (raw != null && base != null) {
        samples.base.push(base)
        for (const layer of ['beat','move']) if (current[layer] != null) samples[layer].push(current[layer])
      }
      previousBase = base
      previousDetector = raw
    },
    finish() {
      assert.equal(cursor, commands.length)
      const summary = {}
      for (const layer of ['beat','move']) {
        const writes = commands.filter(c => c.layer === layer && c.time > 0)
        const changes = writes.filter(c => c.before !== c.value)
        const jumps = changes.filter(c => isOctave(c.before, c.value))
        assert(writes.length && samples[layer].length)
        summary[layer] = {
          master: masters[layer], median: median(samples[layer]),
          writes: writes.length, changes: changes.length, octaveJumps: jumps.length,
          withBaseOctave: jumps.filter(c => c.baseOctaveInFrame).length,
          activeOctaves: jumps.filter(c => c.layerActiveAtFrameEnd).length,
        }
      }
      summary.base = { median: median(samples.base), octaveJumps: baseChanges.filter(c => c.baseFlip).length }
      summary.detectorOctaves = detectorFlips.length
      return { summary, commands, baseChanges, detectorFlips }
    },
  }
}
