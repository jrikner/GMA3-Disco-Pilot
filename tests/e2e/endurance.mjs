import assert from 'node:assert/strict'
import {performance} from 'node:perf_hooks'

export async function endure(page, button, errors, seconds) {
  const started = performance.now()
  const interval = Number(process.env.E2E_HANDOVERS || 0)
  let switches = 0
  let previous = started, total = 0, peakGap = 0
  // The caller clears the build transcript before ARM. Keep the first look
  // and every subsequent handover, including the final release.
  const audit = commands => commands.filter(c =>
    /\bSequence\s+90[78]\b/i.test(c) && !/^Off Sequence 90[78]$/i.test(c))
  let lastPlayback = started
  while (performance.now() - started < seconds*1000) {
    await page.waitForTimeout(Math.min(interval ? Math.min(interval*1000,60000) : 60000, Math.max(1000, seconds*1000 - performance.now()+started)))
    const sample = await page.evaluate(() => {
      const cmds = window.__osc.splice(0).map(m => m.args[0])
      return {time:new Date().toISOString(), count:cmds.length, heap:performance.memory?.usedJSHeapSize,
        bpm:document.querySelector('[class*="bpmDisplay"]')?.innerText,
        cmds}
    })
    sample.prohibited = audit(sample.cmds)
    sample.playback = sample.cmds.filter(c=>/Sequence|SpeedMaster/i.test(c)).length
    if (sample.playback) lastPlayback = performance.now()
    assert.ok(performance.now()-lastPlayback < 300000, 'no playback recorded in five minutes')
    delete sample.cmds
    if (interval && performance.now()-started >= (switches+1)*interval*1000 && performance.now()-started < seconds*1000-10000) {
      await button('Take Over').click()
      await button('Resume Preview').waitFor()
      await page.waitForTimeout(1000)
      const mark = await page.evaluate(()=>window.__osc.length)
      await page.waitForTimeout(3500)
      sample.returnTo = ++switches%2 ? 'DJ' : 'Band'
      await button(sample.returnTo).click()
      await button('Resume Preview').click()
      await button('Verify Console').waitFor()
      assert.equal(await button('ARM').isDisabled(),true)
      await page.waitForTimeout(350)
      assert.equal(await page.evaluate(()=>window.__osc.length),mark,'manual and offline preview are silent')
      await button('Verify Console').click()
      await button('ARM').click()
      await button('DISARM').waitFor()
      for (const name of ['Strobe','Automatic drops']) {
        assert.equal(await page.getByRole('switch',{name,exact:true}).isChecked(),false)
      }
    }
    total += sample.count
    const now = performance.now()
    peakGap = Math.max(peakGap, now - previous)
    previous = now
    console.log(JSON.stringify({...sample, total, peakGap, elapsed:(now-started)/1000}))
    assert.deepEqual(sample.prohibited, [])
    assert.ok(peakGap < 90000)
    assert.ok(await button('DISARM').isVisible())
    assert.deepEqual(errors.filter(e => !/models\/|Failed to load resource|GenreDetector/.test(e)), [])
  }
  assert.ok(total > 0)
  await button('DISARM').click()
  await page.waitForTimeout(1200)
  const tail = await page.evaluate(() => window.__osc.splice(0).map(m => m.args[0]))
  assert.deepEqual(audit(tail), [])
  console.log('Release checked', tail.length, 'messages')
  await page.waitForTimeout(5000)
  assert.equal(await page.evaluate(() => window.__osc.length), 0)
  console.log('ENDURANCE PASS', seconds, total)
}
