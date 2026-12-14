import test from 'node:test'
import assert from 'node:assert/strict'
import { createLightingEngine } from '../src/engine/lightingEngine.js'
import { buildShowPlan } from '../src/ma3/showPlan.js'
import { DEFAULT_PERFORMANCE, mergePerformance } from '../src/engine/performance.js'
import { directions } from '../src/engine/direction.js'

function instrument(type, looks = 'layers') {
  const timers = new Set(), sent = []
  let t = 0
  const engine = createLightingEngine({
    now: () => t, random: () => 0.1,
    setTimer(fn) { timers.add(fn); return fn },
    clearTimer(fn) { timers.delete(fn) },
    createSections: () => ({ update: frame => frame }),
    send: (_, action) => sent.push(action),
  })
  const plan = buildShowPlan({
    fixtureGroups: [{ maGroupName: '1', attributes: { rgb: true, pt: true } }],
    show: { looks, library: 'compact' },
  })
  engine.configure({ plan, actions: { drop:'CUSTOM DROP', sectionChanged:'CUSTOM SECTION' },
    fallbackGenre: looks === 'layers' ? 'edm' : 'hiphop' })
  engine.setPerformance({ type })
  engine.start()
  function frame(section, extra = {}) {
    t += 100
    engine.onFrame({ section, confidence:1, bpm:120, dropConfirmed:section === 'drop',
      buildProgress:0, ...extra })
    return engine.getState().layers
  }
  frame('verse')
  sent.length = 0
  return {engine,frame,sent,timers}
}

test('type is validated independently of genre, direction and effects', () => {
  assert.equal(mergePerformance(DEFAULT_PERFORMANCE,{}).type,'classic')
  const band = mergePerformance(DEFAULT_PERFORMANCE,{type:'band',noStrobe:true,direction:directions[0]})
  assert.deepEqual(mergePerformance(band,{type:'unsupported'}),band)
  const dj = mergePerformance(band,{type:'dj'})
  assert.deepEqual({...dj,type:'band'},band)
  assert.deepEqual(mergePerformance(dj,DEFAULT_PERFORMANCE),DEFAULT_PERFORMANCE)
})

test('band keeps the subject steady but the chorus still lifts, with explicit manual accents', () => {
  const {engine,frame,sent} = instrument('band')
  const verse = frame('verse')
  assert.equal(verse.movement.size,18)
  const chorus = frame('drop')
  assert(chorus.movement.size > verse.movement.size)
  assert.equal(chorus.movement.size,65)
  assert.equal(chorus.dimmer.intensity,80)
  assert.equal(chorus.movement.rate,1)
  assert(!sent.some(a => ['drop','on:hit','on:strobe','off:base'].includes(a)))
  engine.setPerformance({type:'dj'})
  frame('drop')
  assert(!sent.some(a => ['drop','on:hit','on:strobe'].includes(a)))
  engine.setPerformance({type:'band'})
  engine.triggerDrop()
  for (const action of ['drop','on:hit','on:strobe']) assert(sent.includes(action))
  engine.stop()
})

test('DJ leaves headroom through a low direction ceiling, preserves mutes and locks', () => {
  const {engine,frame,sent} = instrument('dj')
  engine.setPerformance({direction:directions[1],noFlash:true,noStrobe:true})
  const levels = [0,.25,.5,.75,1].map(buildProgress => frame('build',{buildProgress}).movement.size)
  assert.deepEqual(levels,[33,36,39,41,44])
  engine.setPerformance({locks:{dimmer:true}})
  const drop = frame('drop')
  assert.equal(drop.movement.size,55)
  assert.equal(drop.dimmer.intensity,44)
  assert.equal(drop.colour,'deep-blue')
  assert(!sent.includes('on:hit') && !sent.includes('on:strobe'))
  engine.setDisabled('movement',true)
  engine.setPerformance({type:'band'})
  assert.equal(engine.getState().active.movement,false)
})

for (const looks of ['layers','cues']) {
  test(looks+' listen-only cancels effects, follows audio without output and consumes missed drops', () => {
    const {engine,frame,sent,timers} = instrument('dj',looks)
    engine.triggerDrop()
    assert(timers.size)
    sent.length = 0
    engine.setListening(true)
    assert.equal(timers.size,0)
    assert.equal(engine.getState().inDrop,false)
    frame('build')
    frame('drop')
    engine.triggerDrop()
    assert.equal(engine.triggerAccent(),false)
    assert.equal(engine.setHit(true),false)
    engine.resync()
    assert.equal(engine.getState().section,'drop')
    assert.equal(engine.getState().listening,true)
    assert.equal(engine.getState().dropConfirmed,false)
    engine.setListening(false)
    assert.deepEqual(sent,[])
    engine.resync()
    frame('drop')
    assert(!sent.some(a => ['drop','on:hit','on:strobe','on:pulse'].includes(a)))
    engine.setListening(true)
    engine.resetSession()
    assert.equal(engine.getState().listening,false)
  })
}

test('band waits twice as long as DJ at trusted boundaries, leaving manual Next available', () => {
  const firstChange = type => {
    const {engine,frame} = instrument(type)
    for (let second=1; second<=40; second++) {
      for (let i=0; i<10; i++) frame('verse',{downbeatConfidence:1,phraseStartMs:second*1000})
      if (engine.getState().restraintStats.lookAgeMs < 1000) {
        frame('verse')
        engine.nextLook()
        assert.equal(engine.getState().restraintStats.lookAgeMs,0)
        return second
      }
    }
    assert.fail('No change at trusted phrase')
  }
  // Existing phrase tolerance accepts a boundary up to four beats early.
  assert.equal(firstChange('band') + 1, 2 * (firstChange('dj') + 1))
})
