import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { buildShowPlan, parseScriptText, scriptToText } from '../src/ma3/showPlan.js'
import { compareRestraint, rehearsalTrace } from '../src/engine/rehearsalTrace.js'

// Original working Operator engine, seed 42, virtual clock, zero timing tolerance.
// Hash the entire ordered intent, dispatch and picture streams without publishing commands.
// D07 now omits duplicate beam results. Compared the old and new streams, only zoom-pulse → mid changed.
const reference = '43bc7de2428effafcc3ab7ecbde0a40b9bae37d41d82cab1609426f1234ef5cb'

test('original show matches feature off on the identical passage', () => {
  const trace = rehearsalTrace()
  assert.deepEqual(rehearsalTrace({ restraint: 'off' }), trace)
  const { actions, dispatched, pictures, events } = trace
  const digest = createHash('sha256').update(JSON.stringify({ actions, dispatched, pictures })).digest('hex')
  assert.equal(digest, reference)
  assert.deepEqual(events.filter(e => e.type === 'drop').map(e => [e.at, e.auto]),
    [[22000, true], [42000, false], [54000, true]])
  assert.ok(events.some(e => e.reason === 'Sustained silence'))
  assert.ok(events.some(e => e.reason === 'Audio tempo restored'))
  assert.deepEqual(dispatched.filter(d => d.action === 'on:hit').map(d => d.at),
    [18000, 18300, 22000, 42000, 54000])
})

for (const restraint of ['moderate', 'high']) {
  test(restraint + ' ignores onset jitter and ends each dispatched effect at every frame rate', () => {
    let expected
    for (const stepMs of [100, 50, 25]) {
      const { dispatched, events } = rehearsalTrace({ restraint, stepMs })
      const drops = events.filter(e => e.type === 'drop').map(e => e.at)
      // The second peak falls exactly 12 s after the manual Drop.
      assert.deepEqual(drops, restraint === 'moderate' ? [22000, 42000, 54000] : [22000, 42000])
      const active = new Set()
      const starts = []
      for (const { action, at } of dispatched) {
        const [verb, key] = action.split(':')
        if (!['hit', 'strobe'].includes(key)) continue
        if (verb === 'off') active.delete(key)
        if (verb !== 'on') continue
        assert.ok(at >= 22000, 'false transient triggered ' + key)
        assert.ok(!active.has(key), 'restarted ' + key)
        active.add(key)
        starts.push(key)
      }
      assert.equal(active.size, 0)
      assert.ok(starts.includes('hit'))
      expected ??= { drops, starts }
      assert.deepEqual({ drops, starts }, expected)
    }
  })
}

test('repeating the muted comparison preserves metrics and cannot increase flash count or strobe time', () => {
  const rows = compareRestraint()
  assert.deepEqual(rows, compareRestraint())
  assert.deepEqual(rows.map(row => row.restraint), ['off', 'moderate', 'high'])
  assert.equal(rows[0].automaticHits, 4)
  assert.equal(rows[0].strobeStarts, 2)
  assert.equal(rows[0].strobeMs, 9250)
  for (const [i, row] of rows.entries()) {
    assert.equal(row.unresolvedEffects, 0)
    assert.ok(row.oldestDispatchMs > 0 && row.peakQueueDepth > 0)
    assert.ok(row.longestHoldMs > 0 && row.layerChanges > 0)
    if (i > 0) {
      assert.ok(row.automaticHits <= rows[i - 1].automaticHits)
      assert.ok(row.strobeMs <= rows[i - 1].strobeMs)
      assert.ok(row.automaticHits < rows[0].automaticHits)
      assert.ok(row.longestHoldMs >= rows[0].longestHoldMs)
      assert.ok(row.reasons.some(reason => /unconfirmed/i.test(reason)))
    }
  }
})

test('compact colour-only rehearsal respects the built cues', () => {
  const plan = buildShowPlan({
    fixtureGroups: [{ maGroupName: '1', attributes: { rgb: true } }],
    show: { library: 'compact' },
  })
  const stored = new Set(parseScriptText(scriptToText(plan.script))
    .map(c => c.match(/^Store Sequence (\d+) Cue (\d+)/)).filter(Boolean).map(m => m[1] + '/' + m[2]))
  for (const restraint of ['off', 'moderate', 'high']) {
    const { actions, dispatched } = rehearsalTrace({ plan, restraint })
    assert.ok(dispatched.some(d => d.action.startsWith('colour:')))
    assert.ok(actions.some(a => a.action.startsWith('colour:')))
    for (const { action, command } of actions) {
      assert.doesNotMatch(action, /(^|:)(movement|position|beam)(:|$)/)
      const cue = command.match(/^Goto Sequence (\d+) Cue (\d+)/)
      if (cue) assert.ok(stored.has(cue[1] + '/' + cue[2]), action + ' requested an unbuilt cue')
    }
  }
})

test('operator comparison respects the current exclusions and excludes manual Drop', () => {
  for (const type of ['classic', 'band', 'dj']) {
    for (const row of compareRestraint({ type, noFlash: true, noStrobe: true })) {
      assert.deepEqual([row.automaticHits,row.strobeStarts,row.strobeMs,row.unresolvedEffects], [0,0,0,0])
    }
  }
  assert.ok(compareRestraint({type:'classic'}).some(row=>row.automaticHits > 0))
})
