import test from 'node:test'
import assert from 'node:assert/strict'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'

const plan = buildShowPlan({
  fixtureGroups: [{ maGroupName: '1', attributes: { rgb: true, pt: true } }],
  show: { looks: 'layers', library: 'compact' },
})

function rig(type = 'dj') {
  let time = 0
  const masters = [], sectionTempos = []
  const engine = createLightingEngine({
    now: () => time, random: () => 0.2,
    send(command, action) {
      if (action === 'bpm' || action === 'bpm:move') masters.push(command)
    },
    createSections: () => ({ update(frame) {
      sectionTempos.push(frame.bpm)
      return { section: 'verse', buildProgress: 0, confidence: 1 }
    } }),
  })
  engine.configure({ plan, fallbackGenre: 'edm' })
  engine.setPerformance({ type, noFlash: true, noStrobe: true })
  engine.start()
  return {
    engine, masters, sectionTempos,
    gap(ms) { time += ms },
    play(bpm, seconds = 4, extra = {}) {
      for (let i = 0; i < seconds * 10; i++) {
        time += 100
        engine.onFrame({ bpm, rms: 0.1, tempoConfidence: 1, ...extra })
      }
      return engine.getState()
    },
  }
}

for (const [first, other] of [[174,87],[87,174]]) {
  test('DJ keeps ' + first + ' BPM through a sustained octave flip and resync', () => {
    const { engine, play, masters, sectionTempos } = rig()
    assert.equal(play(first).bpmSent, first)
    engine.resync()
    const original = masters.slice(-2)
    assert.equal(original.length, 2)
    masters.length = 0
    sectionTempos.length = 0
    const state = play(other, 24)
    assert.equal(state.bpmSent, first)
    assert.equal(state.bpm, first)
    assert.equal(state.rawAudioBpm, other)
    assert.equal(state.octaveAdjusted, true)
    assert(sectionTempos.every(t => t === first))
    engine.resync()
    assert.deepEqual(masters.slice(-2), original)
    assert(masters.every(command => original.includes(command)))
    assert.equal(play(first).octaveAdjusted, false)
  })
}

test('DJ follows pitch drift within a division, then a different song tempo', () => {
  const { play } = rig()
  play(174)
  for (const raw of [88, 89, 90, 91]) {
    const state = play(raw, 6)
    assert.equal(state.bpmSent, raw * 2)
    assert.equal(state.rawAudioBpm, raw)
  }
  assert.equal(play(128).bpmSent, 128)
  assert.equal(play(128).octaveAdjusted, false)
})

test('DJ audio reference is separate from taps and linked deck tempo', () => {
  const { engine, play } = rig()
  play(174)
  engine.setManualBpm(87)
  assert.equal(play(87, 12).bpmSent, 87)
  assert.equal(engine.getState().octaveAdjusted, false)
  engine.setManualBpm(null)
  assert.equal(engine.getState().bpmSent, 174)
  const link = { source: 'link', audioFrame: { bpm: 87, rms: 0.1 } }
  assert.equal(play(87, 10, link).bpmSent, 87)
  assert.equal(play(88, 2, link).bpmSent, 88)
  assert.equal(play(87, 2).bpmSent, 174)
})

test('DJ does not inherit the 120 fallback, stale input or a previous session', () => {
  const { engine, play, gap } = rig()
  assert.equal(play(60).bpmSent, 60)
  assert.equal(play(120,12).bpmSent, 60)
  assert.equal(play(null, 4, { isSilent:true, rms:0 }).rawAudioBpm, null)
  assert.equal(play(120).bpmSent, 120)
  gap(20000)
  assert.equal(play(60).bpmSent, 60)
  engine.stop()
  engine.start()
  assert.equal(play(120).bpmSent, 120)
})

for (const type of ['classic','band']) {
  test(type + ' still accepts a sustained octave after its normal hold', () => {
    const { play } = rig(type)
    play(174)
    assert.equal(play(87, 5).bpmSent, 174)
    assert.equal(play(87, 7).bpmSent, 87)
  })
}

test('switching from Classic to Band preserves the existing octave hold clock', () => {
  const { engine, play } = rig('classic')
  play(174)
  assert.equal(play(87, 5).bpmSent, 174)
  engine.setPerformance({ type: 'band' })
  assert.equal(play(87, 7).bpmSent, 87)
})

test('DJ dismisses a brief unrelated reading, then follows a deliberate tempo change', () => {
  const { play } = rig()
  play(87)
  play(174, 12)
  assert.equal(play(128, 0.3).bpm, 87)
  assert.equal(play(174).bpm, 87)
  assert.equal(play(128).bpm, 128)
  assert.equal(play(64, 15).bpm, 128)
})

test('DJ continuous low-confidence matching frames keep the division without moving the base', () => {
  const { play } = rig()
  play(87)
  play(174, 4)
  // Measured in the mix. Confidence falls for 18 seconds although music
  // continues, then the same doubled estimate regains confidence.
  assert.equal(play(174, 19, {tempoConfidence:0.1}).bpm, 87)
  assert.equal(play(174, 4).bpmSent, 87)
  assert.equal(play(178, 15, {tempoConfidence:0.1}).bpm, 87)
  assert.equal(play(178, 6).bpmSent, 89)
})
