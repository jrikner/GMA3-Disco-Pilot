/** Build the offline side-by-side rehearsal report from overnight.mjs. */
import assert from 'node:assert/strict'
import { isOctave } from './overnight-speed.mjs'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const directory = 'release/music'
const { records, complete, flags } = JSON.parse(readFileSync(directory + '/analysis.json', 'utf8'))
assert(complete && flags.noFlash && flags.noStrobe)
const runs = records.flatMap(record => record.results)
const listeners = runs.filter(r => r.listening)
const active = runs.filter(r => !r.listening)
const music = records.filter(record => ['band','dj'].includes(record.kind))
const sum = numbers => numbers.reduce((a,b) => a + b, 0)
const max = results => Math.max(...results.map(r => r.maxMovement))
const duration = seconds => Math.floor(seconds / 60) + 'm ' + String(Math.floor(seconds % 60)).padStart(2,'0') + 's'
const label = { band:'Band rehearsal', dj:'DJ mix', speech:'Speech test', applause:'Crowd applause', silence:'Silence' }
const title = record => label[record.kind] + (['dj','silence'].includes(record.kind) ? '' : ' ' + record.source)
const clock = seconds => [Math.floor(seconds/60), Math.floor(seconds%60)].map(n => String(n).padStart(2,'0')).join(':')
assert.deepEqual(music.map(r => r.round), Array.from({length:10}, (_,i) => i + 1))
assert.equal(records.length, 15)
assert.equal(listeners.length, 30)
assert.equal(active.length, 30)
assert(listeners.every(r => r.commands === 0) && active.every(r => r.effectStarts === 0))
for (const record of music) {
  const pair = record.results.filter(r => !r.listening)
  assert.deepEqual(pair.map(r => r.direction), ['Cinematic','Architectural'])
  assert(pair.every(r => r.maxMovement === maxValue(r.movementBySecond)))
}
function maxValue(trace) {
  assert(trace.length > 0 && trace.every(n => Number.isFinite(n) && n >= 0 && n <= 100))
  return Math.max(...trace)
}
const peak = (type, index) => Math.max(...music.filter(r => r.kind === type).map(r => r.results[index].maxMovement))

function panel(r) {
  const cinematic = r.direction === 'Cinematic'
  const points = r.movementBySecond.map((level, i, data) =>
    (i * 480 / Math.max(data.length - 1, 1)).toFixed(1) + ',' + (100 - level))
  return `<article class="${cinematic ? 'cinematic' : 'architectural'}">
    <strong>${cinematic ? 'Cinematic' : 'Architectural'}</strong>
    <div class="big">${r.maxMovement}% <small>peak movement</small></div>
    <svg viewBox="0 -2 480 105" role="img" aria-label="${r.direction} movement peaked at ${r.maxMovement}% on a scale from zero to one hundred percent">
      <path d="M0 0H480 M0 50H480 M0 100H480" stroke="#424c5c"/>
      <polygon points="0,100 ${points.join(' ')} 480,100" fill="currentColor" opacity=".18"/>
      <polyline points="${points.join(' ')}" fill="none" stroke="currentColor" stroke-width="1.5"/>
    </svg>
    <div>${cinematic ? 'Deep blue' : 'Cold split'} · ${!r.maxMovement ? 'Still' : cinematic ? 'Drift' : 'Square'} · ${r.maxDimmer}% peak dimmer FX</div>
    <div>${r.audioCommands} commands · ${r.automaticDrops} automatic drop event${r.automaticDrops === 1 ? '' : 's'}</div>
  </article>`
}

const djRounds = music.filter(r => r.kind === 'dj')
assert.equal(djRounds.length, 4)
const speedRows = djRounds.flatMap(r => {
  const pair = r.results.filter(x => !x.listening)
  const [a,b] = pair.map(x => x.speed)
  assert(a && b)
  const shared = JSON.stringify(a) === JSON.stringify(b)
  return (shared ? pair.slice(0,1) : pair).map(x => ({
    round: r.round, direction: shared ? 'Both' : x.direction,
    raw: r.medianDetectedBpm, trace: x.speed, ...x.speed.summary,
  }))
})
const speedTable = speedRows.map(row =>
  `<tr><td><a href="#r${row.round}">${row.round} · ${row.direction}</a></td><td>${row.raw}</td><td>${row.base.median}</td><td>${row.beat.median}</td><td>${row.move.median}</td><td>${row.detectorOctaves}</td><td>${row.base.octaveJumps}</td></tr>`).join('')
const masterStats = (key, name) => {
  const total = field => sum(speedRows.map(row => row[key][field]))
  return `<tr><td>${name} · 3.${speedRows[0][key].master}</td><td>${total('writes')}</td><td>${total('changes')}</td><td>${total('octaveJumps')}</td><td>${total('withBaseOctave')}</td></tr>`
}
const accepted = speedRows.flatMap(row => {
  const { baseChanges, detectorFlips, commands } = row.trace
  return baseChanges.filter(c => c.baseFlip).map(base => {
    const source = detectorFlips.findLast(c => c.time <= base.time && c.before === base.before && c.value === base.value)
    const matching = commands.filter(c => c.time === base.time && isOctave(c.before, c.value))
    return { base, source, matching, round: row.round }
  })
})
const coincident = (layer, activeOnly = false) => accepted.filter(c =>
  c.matching.some(m => m.layer === layer && (!activeOnly || m.layerActiveAtFrameEnd))).length
const example = accepted.find(c => c.source && c.matching.some(m => m.layer === 'move' && m.layerActiveAtFrameEnd))
const sampleCommand = example?.matching.find(m => m.layer === 'move' && m.layerActiveAtFrameEnd)
function baselineComparison() {
  const path = directory + '/before-octave/analysis.json'
  if (!existsSync(path) || !speedRows.every(r => r.direction === 'Both')) return ''
  const old = JSON.parse(readFileSync(path, 'utf8'))
  const previous = old.records.filter(r => r.kind === 'dj')
  if (previous.length !== djRounds.length || previous.some((r,i) =>
    r.pcmSha256 !== djRounds[i].pcmSha256 || r.from !== djRounds[i].from ||
    JSON.stringify(r.results[0].speed.detectorFlips) !== JSON.stringify(speedRows[i].trace.detectorFlips))) return ''
  const base = sum(previous.map(r => r.results[0].speed.summary.base.octaveJumps))
  return `<p>On the same four passages, the previous engine changed beat division ${base} times. The current engine did so ${accepted.length} times. Both runs had identical raw detector jumps. Each round began with a fresh tempo estimate.</p>`
}
const tempo = `<section id="tempo"><h2>DJ tempo and speed masters</h2>
<p><b>${sum(speedRows.map(row => row.detectorOctaves))} detector jumps · ${accepted.length} held base jump${accepted.length === 1 ? '' : 's'}</b>
${accepted.length ? `Movement speed halved or doubled on ${coincident('move')} of the held base jumps, including ${coincident('move',true)} while movement was active in the engine. Beat speed halved or doubled on ${coincident('beat')}.` : 'The lighting base stayed in its chosen beat division within each passage.'}
Check the starting tempo against the deck. A stable division can still be half or double the intended tempo.</p>
${baselineComparison()}
${example ? `<p>In round ${example.round}, the detector went from ${example.source.before} to ${example.source.value} BPM at ${example.source.time} seconds. At ${example.base.time} seconds, the engine changed the movement master from ${sampleCommand.before} to ${sampleCommand.value} BPM.</p>` : ''}
<p>Each row shows median BPM over audible frames, including the initial 120 BPM base until the engine accepts a tempo. A median can differ from the most frequent reading. “Both” means both directions produced identical speed commands and timestamps. The last two columns count jumps near half or double speed, within 4%, between consecutive values in the same round.</p>
<div class="scroll"><table><thead><tr><th>Round</th><th>Detector</th><th>Held base</th><th>Beat master</th><th>Move master</th><th>Detector jumps</th><th>Base jumps</th></tr></thead><tbody>${speedTable}</tbody></table></div>
<p>DJ mode keeps the current beat division when a new audio estimate is close to half or double. Silence or a gap of more than eight seconds without a usable or matching estimate clears the reference. Tap Tempo and DJ Link take priority over audio. Intentional section changes can also double or halve an effect rate. Movement starts from a quarter of the held base tempo before the programmed rate applies.</p>
<div class="scroll"><table><thead><tr><th>Master</th><th>Writes</th><th>Changed value</th><th>Half or double</th><th>Same frame as a base jump</th></tr></thead><tbody>${masterStats('beat','Beat')}${masterStats('move','Movement')}</tbody></table></div>
<p>Counts include repeat writes and changes while an effect was inactive. Identical pairs count once. Startup and the added silence are excluded. These commands were captured before the output queue. No console receipt or fixture timing was measured.</p></section>`
const rows = music.map(record => {
  const [cinematic, architectural] = record.results
  const cells = [cinematic, architectural].map(r =>
    `<td class="${r.direction.toLowerCase()}">${r.maxMovement}%</td>`).join('')
  return `<tr><td><a href="#r${record.round}">${record.round} · ${title(record)}</a></td><td>${clock(record.from)}</td>${cells}</tr>`
}).join('')
const quickChanges = music.flatMap(record => {
  const sections = record.results[0].sections.filter(([time]) => time < record.seconds)
  return sections.filter(([time], i) => i && time - sections[i - 1][0] < 1).map(([time]) => ({
    round: record.round, time: clock(record.from + time),
  }))
})
const comparisons = music.map(record => {
  const pair = record.results.filter(r => r.type === record.kind && !r.listening)
  assert.equal(pair.length, 2)
  return `<section id="r${record.round}"><h2><i>${String(record.round).padStart(2, '0')}</i> ${title(record)} <span>${clock(record.from)}–${clock(record.from + record.seconds)} · ${record.medianDetectedBpm} BPM estimate</span></h2>
    <div class="pair">${pair.map(panel).join('')}</div>
    ${pair.every(r => !r.maxMovement) ? '<p>Both stayed still. The detector found only verses and breakdowns, leaving colour as the visible difference in the plan.</p>' : ''}
    <a class="back" href="#index">Back to rounds</a>
  </section>`
}).join('')
const controls = records.filter(record => !music.includes(record)).map(record => {
  const matching = type => record.results.filter(r => r.type === type && !r.listening)
  return `<tr><td>${title(record)}</td><td>${record.seconds} s</td><td>${max(matching('band'))}%</td><td>${max(matching('dj'))}%</td><td>${sum(record.results.filter(r => r.listening).map(r => r.commands))}</td></tr>`
}).join('')

const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Disco Pilot · Rehearsal comparison</title>
<style>
*{box-sizing:border-box} body{margin:0 auto;background:#0b0f16;color:#f1f3f8;font:16px/1.5 system-ui,sans-serif;max-width:1120px;padding:4vw}
i{font-style:normal;color:#82e8d0;margin-right:.6em;font-size:.95em;font-variant-numeric:tabular-nums}h1,h2{line-height:1.15;letter-spacing:-.03em} h1{font-size:clamp(2rem,4vw,3rem);margin:.4em 0}
h2{font-size:1.45rem;margin-top:1.65em} h2 span{display:inline-block;font-size:1rem;font-weight:450;letter-spacing:0;margin-inline-start:.6em}
p,small,span,article div{color:#bfcbdb} b{color:#78e6c6} p{max-width:80ch}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
article{background:#151c27;border-radius:12px;padding:20px;line-height:1.7}
.cinematic{color:#8cb5ff}.architectural{color:#82e8d0}
strong{font-size:1.15rem}.big{font-size:2rem;color:#fff;font-variant-numeric:tabular-nums}small{font-size:.92rem}
a{color:#c0d8ff;text-underline-offset:.2em}a:focus-visible{outline:2px solid #82e8d0}
.back{display:inline-block;margin-top:.7em;font-size:.88rem}
section:target h2{color:#82e8d0}
svg{display:block;width:100%;margin:12px 0 18px}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}td,th{padding:.75em .4em;text-align:right;border-bottom:1px solid #293445}
td:first-child,th:first-child{text-align:left}th{font-size:.9em;color:#bfcbdb}.scroll{overflow-x:auto}
@media(max-width:670px){.pair{grid-template-columns:1fr}h2 span{display:block;margin:.4em 0}table{font-size:.87rem}}
@media print{.back{display:none}a,td.cinematic,td.architectural{color:#1b4058}body{background:white;color:black}section{break-inside:avoid}h2{margin-top:1.2em}article{padding:10px;font-size:.86em}svg{margin:4px 0}*{print-color-adjust:exact}p,span,th,b{color:#283b4c}}
</style>
<main><b>DISCO PILOT · OFFLINE REHEARSAL</b>
<h1>Cinematic and Architectural</h1>
<div class="pair">
<article class="cinematic"><strong>Band · Start with Cinematic</strong><div>Keep attention on the singer with a drift pattern and a smaller movement range. Across six rounds, Cinematic peaked at ${peak('band',0)}% movement and Architectural at ${peak('band',1)}%.</div></article>
<article class="architectural"><strong>DJ · Start with Architectural</strong><div>Use the larger square movement for a high-energy dance set. Across four rounds, Architectural peaked at ${peak('dj',1)}% movement and Cinematic at ${peak('dj',0)}%. Return to Cinematic for a restrained opening.</div></article>
</div>
<p>Ten paired rounds cover ${duration(sum(music.map(r => r.seconds)))} of music without overlap. Each pair starts fresh on identical audio frames. The charts show peak movement per second, from 0 to 100%, over the time range shown.</p>
<p><b>${sum(active.map(r => r.effectStarts))} automatic flash or strobe starts</b> across ${active.length} active runs with both effects disabled. Listen-only emitted ${sum(listeners.map(r => r.commands))} commands across ${listeners.length} runs.</p>
<h2 id="index">Peak movement by round</h2>
<p>Select a round to compare traces or <a href="#manual">open the speech and applause checks</a>.</p>
<div class="scroll"><table><thead><tr><th>Round</th><th>Start</th><th>Cinematic</th><th>Architectural</th></tr></thead><tbody>${rows}</tbody></table></div>
${tempo}
${quickChanges.length ? `<p>Check the timing in rehearsal. The detector changed sections twice within a second on ${quickChanges.length} occasions, first in <a href="#r${quickChanges[0].round}">round ${quickChanges[0].round} at ${quickChanges[0].time}</a>. The stage impact is unverified.</p>` : ''}
${comparisons}
<h2 id="manual">Dinner and speeches</h2>
<p>Take control before the first speech. Active mode can interpret speech as music. Listen-only lets the analysis continue while the engine sends no commands.</p>
<div class="scroll"><table><thead><tr><th>Input</th><th>Length</th><th>Band peak movement</th><th>DJ peak movement</th><th>Listen-only commands</th></tr></thead><tbody>${controls}</tbody></table></div>
<h2>How to read these results</h2>
<p>The live tempo and section detectors processed mono audio at 44.1 kHz on a simulated clock. We split the recordings near previously detected breakdowns. Resetting the engine at each boundary can change the result compared with playing the entire set continuously. The engine wrote commands to an in-memory recorder. This test bypassed the console connection, send queue and live microphone. There was no console playback, fixture measurement or listening assessment in this test. BPM values are medians, possibly at half or double tempo. Drop counts have no manual labels. Recommendations reflect movement range, without a visual assessment of the stage. Genre was fixed to pop for the rehearsals and EDM for the other inputs.</p>
<p>Concert rehearsal recordings used Band mode and a DJ mix used DJ mode. The control clips ran through Band with Cinematic and DJ with Architectural. Each also ran in listen-only. Every run used a simulated layered plan with an RGB mover group and an RGB wash group. Command counts in the charts exclude startup and the 24 seconds of added silence. Movement settled to zero during that silence. The EDM breakdown can retain a slow breathing dimmer effect.</p>
</main></html>`
assert.equal((html.match(/<svg /g) ?? []).length, 20)
assert(!/undefined|NaN|Infinity|<script/.test(html))
writeFileSync(directory + '/comparison.html', html)
