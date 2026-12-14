import React, { useEffect, useMemo, useRef, useState } from 'react'
import useStore from '../store/appState.js'
import * as oscClient from '../osc/client.js'
import {
  buildShowPlan, NAMED_COLORS, parseScriptText, REMOVAL_INTERVAL_MS, removalCommands, scriptToText,
} from '../ma3/showPlan.js'
import { BUILD_PLUGIN_FILE, generateLuaPlugin, generatePluginXml } from '../ma3/luaExport.js'
import { importShow, pickReplyAddress, pingConsole } from '../ma3/importShow.js'
import { buildGate, checkTargets, connectionKey, keepCheck, scriptTargets, sendChecked, targetsKey } from '../ma3/clobber.js'
import { sendInParts, splitParts } from '../ma3/buildParts.js'
import { consoleKey, forgetChecks, recordPassed } from '../ma3/sendGate.js'
import {
  BUILT_ADDRESS, LIVE_PORT, PLUGIN_NAME, TILES, buildCommand, installCommands, liveConfig, parseBuilt,
  pluginSource, pluginXml, removeCommand,
} from '../ma3/liveLayout.js'
import styles from './Wizard.module.css'

// The last clobber check this session: kept across steps, never persisted.
let lastCheck = null
// The build script that was cut short this session, with the segments that passed their read-back:
// sending exactly it again skips only those. Never persisted.
let interrupted = null // { script, passed }

export default function BuildShow() {
  const { session, updateShow, updateSession, osc } = useStore()
  const show = session.show
  const plan = useMemo(() => buildShowPlan(session), [session])
  const generated = useMemo(() => scriptToText(plan.script), [plan])
  const [text, setText] = useState(generated)
  const [edited, setEdited] = useState(false)
  const [progress, setProgress] = useState(null) // { sent, total, done, error, part, parts }
  const [inPreviewNow, setInPreviewNow] = useState(false) // the console said it is in Preview before a build
  const stopRef = useRef(false)
  const [layoutState, setLayoutState] = useState(null) // { busy } | { built } | { error }
  const [check, setCheckState] = useState(lastCheck) // { host, key, result, dump }
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState('')
  const [exportError, setExportError] = useState('')

  useEffect(() => {
    if (!edited) setText(generated)
  }, [generated, edited])

  const commands = parseScriptText(text)
  // Other numbers or an edited script: the check no longer counts, even if they are changed back.
  useEffect(() => {
    const kept = keepCheck(lastCheck, commands)
    if (kept !== lastCheck) { lastCheck = kept; setCheckState(kept) }
  }, [text]) // eslint-disable-line react-hooks/exhaustive-deps
  const warnings = [...plan.warnings, ...splitParts(commands).warnings]
  const last = plan.seqStart + plan.slots.length - 1
  const matricksNos = Object.values(plan.matricks)
  const running = progress && !progress.done
  // The check belongs to the live connection, not to what the host field says now.
  const consoleId = connectionKey(oscClient.getStatus())
  const gate = buildGate({ commands, check, host: consoleId })
  const removal = check?.host === consoleId ? removalCommands(plan, check.dump) : []

  // Reads the console, covering the sequences and MAtricks these commands name.
  const readFor = (list) => {
    const { sequences, matricks } = scriptTargets(list)
    const numbers = [...sequences, ...matricks].map((t) => t.no)
    return importShow(numbers.length ? { seqFrom: Math.min(...numbers), seqTo: Math.max(...numbers) } : {})
  }

  const checkConsole = async () => {
    setChecking(true)
    setCheckError('')
    const targets = scriptTargets(commands)
    const result = await readFor(commands)
    setChecking(false)
    if (!result.success) { setCheckError(result.error); return }
    lastCheck = { host: consoleId, key: targetsKey(targets), result: checkTargets(result.dump, targets), dump: result.dump }
    setCheckState(lastCheck)
    // The dashboard may drive these numbers for the rest of the session (sendGate.js).
    if (lastCheck.result.status === 'passed') recordPassed(consoleKey(oscClient.getStatus()), targets)
  }

  const push = async (list, { intervalMs } = {}) => {
    stopRef.current = false
    setProgress({ sent: 0, total: list.length, done: false })
    let base = 0
    let partLabel = null
    // ponytail: test hook for the end-to-end test's instant fake console: no pacing between commands or
    // parts. The read-back before and between parts is unchanged.
    const fast = Boolean(window.__dpFastBuild)
    const run = (part, offset) => oscClient.runScript(part, {
      intervalMs: fast ? 1 : intervalMs,
      onProgress: (sent) => setProgress({ sent: base + offset + sent, total: list.length, done: false, part: partLabel }),
      shouldStop: () => stopRef.current,
    })
    const inPreview = async () => { const ping = await pingConsole({ action: 'build' }); return ping.success ? ping.preview : null }
    const send = (command) => oscClient.sendCmd(command, { action: 'build' }) // not cancelled by Stop
    const io = { readConsole: readFor, run, inPreview, send, sendOff: () => send('Preview Off') }
    // The console is read again right before sending (and between parts): a check from before the
    // operator stored or loaded something must not let a build or removal through.
    const result = list[0] === 'Preview On'
      ? await sendInParts(list, {
        ...io,
        passed: interrupted?.script === list.join('\n') ? interrupted.passed : [],
        pause: (ms) => new Promise((resolve) => setTimeout(resolve, fast ? 0 : ms)),
        onPart: (i, n, sentSoFar) => { base = sentSoFar; partLabel = n > 1 ? `part ${i + 1} of ${n}` : null },
      })
      : await sendChecked(list, { ...io, allowedRemoval: (dump) => removalCommands(plan, dump) })
    setInPreviewNow(Boolean(result.preview))
    if (list[0] === 'Preview On' && !result.preview) interrupted = result.success ? null : { script: list.join('\n'), passed: result.passed ?? [] }
    // What was checked has now changed: the next send needs a new check. Once anything went out the
    // dashboard reads the console again before it drives these numbers (a removal leaves them empty).
    lastCheck = null
    setCheckState(null)
    if (result.sent > 0) forgetChecks()
    setProgress({ sent: result.sent, total: Math.max(list.length, result.sent), done: true, error: result.error || (stopRef.current ? 'Stopped' : null), parts: result.parts })
    // The engine picks only MAtricks variants that were built, so it follows the size sent, not the setting now.
    if (result.success && list[0] === 'Preview On') updateSession({ builtAt: Date.now(), builtLibrary: show.library === 'compact' ? 'compact' : 'full' })
  }

  // One explicit operator action: a build cut short (or onPC back at an autosave) can leave the console in Preview.
  const leavePreview = async () => {
    await oscClient.sendCmd('Preview Off', { action: 'build' })
    setInPreviewNow(false)
    lastCheck = null
    setCheckState(null)
  }

  const saveFile = async (defaultName, content, fileType) => {
    const result = await window.electronAPI?.fileSave({ defaultName, content, fileType })
    if (result) return
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = defaultName
    a.click()
    URL.revokeObjectURL(url)
  }

  const exportPlugin = async () => {
    let lua
    try { lua = generateLuaPlugin(commands) } catch (error) { setExportError(error.message); return }
    setExportError('')
    await saveFile(`${BUILD_PLUGIN_FILE}.lua`, lua, 'lua')
    await saveFile(`${BUILD_PLUGIN_FILE}.xml`, generatePluginXml(), 'xml')
  }

  // ── Live layout on the console ────────────────────────────────────────────

  const replyHost = () => {
    const status = oscClient.getStatus()
    return pickReplyAddress(status.host, status.localAddresses) || '127.0.0.1'
  }

  const installLayout = async () => {
    const api = window.electronAPI
    if (!api?.oscStartReceive) return
    setLayoutState({ busy: true })
    const listening = await api.oscStartReceive({ port: LIVE_PORT })
    if (!listening?.success) { setLayoutState({ error: listening?.error || `Could not listen on port ${LIVE_PORT}.` }); return }
    let settle
    const answer = new Promise((resolve) => { settle = resolve })
    const stopListening = api.onOscReceived(({ address, args }) => {
      if (address === BUILT_ADDRESS) settle(parseBuilt(args?.[0]))
    })
    const sent = await oscClient.runScript(
      installCommands({ host: replyHost(), config: liveConfig(show) }),
      { intervalMs: 120 },
    )
    const timer = setTimeout(() => settle(null), 6000)
    const built = sent.success ? await answer : null
    clearTimeout(timer)
    stopListening?.()
    if (built) {
      updateShow({ liveLayout: true })
      setLayoutState({ built })
    } else {
      setLayoutState({
        error: sent.success
          ? "The console did not confirm the layout. Check its Command Line History for red lines, and that this computer's firewall lets the console answer."
          : (sent.error || 'Could not send to the console.'),
      })
    }
  }

  const exportLayoutPlugin = async () => {
    await saveFile(`${PLUGIN_NAME}.lua`, pluginSource({ host: replyHost(), config: liveConfig(show) }), 'lua')
    await saveFile(`${PLUGIN_NAME}.xml`, pluginXml(), 'xml')
  }

  const pressTiles = TILES.filter((tile) => tile.action).length

  const field = { flex: 1, minWidth: 140 }

  const pct = progress ? Math.round((progress.sent / Math.max(progress.total, 1)) * 100) : 0

  return (
    <div>
      <h2 className={styles.stepTitle}>Build the show</h2>
      <p className={styles.stepDesc}>
        Disco Pilot stores its looks on your console in sequences {plan.seqStart}–{last}
        {matricksNos.length ? `, MAtricks ${Math.min(...matricksNos)}–${Math.max(...matricksNos)}` : ''}
        {plan.presets.length ? ` and ${plan.presets.length} presets in your preset pools` : ''}.
        {` It also sets speed masters ${Object.values(plan.speedMasters || {}).join(' and ')}, and the console layout below adds a plugin and macros when you build it. It does not touch your executors, pages or anything else in your show.`}
      </p>

      <div className={styles.card}>
        <div className={styles.label}>How should colours be set?</div>
        <div style={{ display: 'grid', gap: 6 }}>
          <label className={styles.checkboxLabel}>
            <input type="radio" checked={show.colorMode === 'rgb'} onChange={() => updateShow({ colorMode: 'rgb' })} />
            Mix RGB directly (LED fixtures)
          </label>
          <label className={styles.checkboxLabel}>
            <input type="radio" checked={show.colorMode === 'presets'} onChange={() => updateShow({ colorMode: 'presets' })} />
            Use my colour presets (any fixture, including colour wheels)
          </label>
        </div>
        {show.colorMode === 'presets' && (
          <>
            <p className={styles.hint} style={{ margin: '12px 0 8px' }}>
              Enter the preset for each colour you have (pool.number, for example 4.3). Leave the rest
              empty: the nearest colour you filled in is used.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 }}>
              {NAMED_COLORS.map((color) => (
                <label key={color.key} style={{ fontSize: 12, display: 'grid', gap: 4 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className={styles.swatch} style={{ background: `hsl(${color.h} ${color.s}% ${color.l}%)` }} />
                    {color.label}
                  </span>
                  <input
                    className={styles.input}
                    placeholder="4.x"
                    value={show.colorPresets?.[color.key] ?? ''}
                    onChange={(e) => updateShow({ colorPresets: { ...show.colorPresets, [color.key]: e.target.value } })}
                  />
                </label>
              ))}
            </div>
          </>
        )}
        <label className={styles.checkboxLabel} style={{ marginTop: 14 }}>
          <input type="checkbox" checked={show.buildPhasers} onChange={(e) => updateShow({ buildPhasers: e.target.checked })} />
          Add movement and a dimmer pulse that follow the beat
        </label>
        <div className={styles.label} style={{ marginTop: 14 }}>How should looks be built?</div>
        <label className={styles.checkboxLabel}>
          <input type="radio" checked={show.looks !== 'cues'} onChange={() => updateShow({ looks: 'layers' })} />
          In layers: colour, position, movement, dimmer effect and beam combine live, one palette per song
        </label>
        <label className={styles.checkboxLabel}>
          <input type="radio" checked={show.looks === 'cues'} onChange={() => updateShow({ looks: 'cues' })} />
          As 24 fixed look cues (the earlier build)
        </label>
        {show.looks !== 'cues' && (
          <>
            <div className={styles.label} style={{ marginTop: 14 }}>Library size</div>
            <label className={styles.checkboxLabel}>
              <input type="radio" checked={show.library !== 'compact'} onChange={() => updateShow({ library: 'full' })} />
              Full: every effect in all 9 ways of spreading it over the fixtures
            </label>
            <label className={styles.checkboxLabel}>
              <input type="radio" checked={show.library === 'compact'} onChange={() => updateShow({ library: 'compact' })} />
              Compact: 4 of the 9 ways, a shorter build
            </label>
          </>
        )}
      </div>

      <details className={styles.advanced}>
        <summary>Advanced: sequence numbers, speed masters, build script</summary>
        <div className={styles.card}>
          <div className={styles.row} style={{ flexWrap: 'wrap' }}>
            <div style={field}>
              <div className={styles.label}>First sequence</div>
              <input
                type="number" min={1} className={styles.input} value={show.seqStart}
                onChange={(e) => updateShow({ seqStart: Number(e.target.value) })}
              />
            </div>
            <div style={field}>
              <div className={styles.label}>Speed master: beat</div>
              <input
                type="number" min={1} max={16} className={styles.input} value={show.beatSpeedMaster}
                onChange={(e) => updateShow({ beatSpeedMaster: Number(e.target.value) })}
              />
            </div>
            <div style={field}>
              <div className={styles.label}>Speed master: movement</div>
              <input
                type="number" min={1} max={16} className={styles.input} value={show.moveSpeedMaster}
                onChange={(e) => updateShow({ moveSpeedMaster: Number(e.target.value) })}
              />
            </div>
            <div style={field}>
              <div className={styles.label}>Position presets for movers (looks cycle through them)</div>
              <input
                className={styles.input} placeholder="e.g. 2.1, 2.4, 2.7" value={show.positionPreset}
                onChange={(e) => updateShow({ positionPreset: e.target.value })}
              />
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '14px 0 6px' }}>
            <span className={styles.label} style={{ margin: 0 }}>Build script: {commands.length} commands</span>
            <div style={{ flex: 1 }} />
            {edited && (
              <button className={styles.addBtn} onClick={() => { setEdited(false); setText(generated) }}>
                Discard My Edits
              </button>
            )}
          </div>
          <textarea
            className={styles.script}
            value={text}
            onChange={(e) => { setText(e.target.value); setEdited(true) }}
            spellCheck={false}
            aria-label="Build script"
          />

          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button className={styles.btnSecondary} disabled={!commands.length} onClick={exportPlugin}>
              Export as Lua Plugin…
            </button>
            <button
              className={`${styles.btnSecondary} ${styles.btnDestructive}`}
              disabled={running || !oscClient.isReady() || removal.length === 0}
              title={removal.length ? '' : 'Check the console first: only sequences it names as Disco Pilot\'s are removed.'}
              onClick={() => {
                const objects = removal.filter((c) => c.startsWith('Delete')).map((c) => c.split(' ').slice(1, 3).join(' '))
                if (window.confirm(`Delete ${objects.join(', ')} on the console? Only objects labelled by Disco Pilot are removed.`)) push(removal, { intervalMs: REMOVAL_INTERVAL_MS })
              }}
            >
              Remove from Console…
            </button>
          </div>
          {exportError && <p className={styles.hint} style={{ color: 'var(--red)' }} role="alert">{exportError}</p>}
          <p className={styles.hint}>
            Already have your own looks? Skip sending: in the dashboard, open <strong>Console → Commands</strong>
            {' '}and enter the command for each genre and effect.
          </p>
        </div>
      </details>

      {warnings.length > 0 && (
        <div className={`${styles.notice} ${styles.warn}`} style={{ marginBottom: 12 }}>
          {warnings.map((warning) => <p key={warning}>{warning}</p>)}
        </div>
      )}

      <div className={styles.card}>
        <p style={{ marginBottom: 12 }}>
          Sending stores the cues in <strong>Preview</strong>, so your programmer and the stage are left as they are.
          Do it during setup, not during the show. Build first checks the console: it only writes to
          numbers that are free or already Disco Pilot&apos;s.
        </p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            className={styles.btnSecondary}
            disabled={checking || running || !oscClient.isReady()}
            onClick={checkConsole}
          >
            {checking ? 'Checking…' : 'Check Console'}
          </button>
          <button
            className={`${styles.btnPrimary} ${styles.btnLarge}`}
            disabled={running || !commands.length || !oscClient.isReady() || !gate.ok}
            onClick={() => { if (buildGate({ commands, check, host: consoleId }).ok) push(commands) }}
          >
            {running ? `Sending ${progress.sent} of ${progress.total}${progress.part ? `, ${progress.part}` : ''}…` : `Send to Console (${osc.host})`}
          </button>
          {running && (
            <button className={styles.btnSecondary} onClick={() => { stopRef.current = true }}>Stop</button>
          )}
          {!oscClient.isReady() && (
            <span style={{ color: 'var(--orange)' }}>Connect to the console in step 1 first.</span>
          )}
        </div>
        {oscClient.isReady() && (
          <div className={`${styles.notice} ${gate.ok ? styles.ok : styles.warn}`} style={{ marginTop: 12 }} role="status">
            {gate.ok ? 'Console checked: the numbers Build writes are free.' : gate.reason}
          </div>
        )}
        {(inPreviewNow || check?.dump?.preview) && !running && (
          <div className={`${styles.notice} ${styles.warn}`} style={{ marginTop: 12 }} role="alert">
            The console is in Preview, perhaps left there by a build that was cut short or by onPC coming back at
            an autosave. Nothing is sent while it is.{' '}
            <button className={styles.btnSecondary} disabled={!oscClient.isReady()} onClick={leavePreview}>Leave Preview on the Console</button>
          </div>
        )}
        {checkError && (
          <div className={`${styles.notice} ${styles.bad}`} style={{ marginTop: 12 }} role="alert">{checkError}</div>
        )}
        {running && <div className={styles.progress}><div style={{ width: `${pct}%` }} /></div>}
        {progress?.done && (
          <div className={`${styles.notice} ${progress.error ? styles.bad : styles.ok}`} style={{ marginTop: 12 }} role="status">
            {progress.error
              ? (progress.sent === progress.total ? progress.error : `Stopped after ${progress.sent} of ${progress.total}: ${progress.error}`)
              : `Sent ${progress.sent} commands${progress.parts > 1 ? ` in ${progress.parts} parts, each read back` : ''}. Check the console's Command Line History for red lines, then open the dashboard.`}
          </div>
        )}
      </div>

      <div className={styles.card}>
        <div className={styles.label}>Live layout on the console</div>
        <p style={{ marginBottom: 12 }}>
          Adds a layout called <strong>Disco Pilot</strong> to your show: tempo, genre and look at a glance, and
          tiles to lock a genre, fire a drop, black out, freeze or switch effects, right on the console screen.
          It uses one plugin, {pressTiles} macros and {TILES.length} appearances, placed in free slots.
        </p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            className={styles.btnPrimary}
            disabled={layoutState?.busy || running || !oscClient.isReady()}
            onClick={installLayout}
          >
            {layoutState?.busy ? 'Installing…' : 'Install Layout on Console'}
          </button>
          <label className={styles.checkboxLabel}>
            <input
              type="checkbox" checked={Boolean(show.liveLayout)}
              onChange={(e) => updateShow({ liveLayout: e.target.checked })}
            />
            Keep it up to date during the show
          </label>
        </div>
        {layoutState?.built && (
          <div className={`${styles.notice} ${styles.ok}`} style={{ marginTop: 12 }} role="status">
            Built Layout {layoutState.built.layout} (macros {layoutState.built.macros.join('–')},
            appearances {layoutState.built.appearances.join('–')}). On the console, add a Layout window and
            pick “Disco Pilot”.
          </div>
        )}
        {layoutState?.error && (
          <div className={`${styles.notice} ${styles.bad}`} style={{ marginTop: 12 }} role="status">
            {layoutState.error}
          </div>
        )}
        <details className={styles.advanced} style={{ marginTop: 12 }}>
          <summary>Advanced: numbers, plugin files, remove</summary>
          <div className={styles.row} style={{ flexWrap: 'wrap', marginTop: 10 }}>
            <div style={field}>
              <div className={styles.label}>Macros from</div>
              <input
                type="number" min={1} className={styles.input} value={show.liveMacroStart}
                onChange={(e) => updateShow({ liveMacroStart: Number(e.target.value) })}
              />
            </div>
            <div style={field}>
              <div className={styles.label}>Appearances from</div>
              <input
                type="number" min={1} className={styles.input} value={show.liveAppearanceStart}
                onChange={(e) => updateShow({ liveAppearanceStart: Number(e.target.value) })}
              />
            </div>
            <div style={field}>
              <div className={styles.label}>Layout number (0 = first free)</div>
              <input
                type="number" min={0} className={styles.input} value={show.liveLayoutNumber}
                onChange={(e) => updateShow({ liveLayoutNumber: Number(e.target.value) })}
              />
            </div>
          </div>
          <p className={styles.hint}>
            Slots that are already used are skipped: the first free block at or after each number is taken.
          </p>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button className={styles.btnSecondary} onClick={exportLayoutPlugin}>Export Plugin Files…</button>
            <button
              className={`${styles.btnSecondary} ${styles.btnDestructive}`}
              disabled={layoutState?.busy || !oscClient.isReady()}
              onClick={async () => {
                if (!window.confirm('Delete the Disco Pilot layout, its macros and its appearances on the console?')) return
                await oscClient.sendCmd(removeCommand(), { action: 'build' })
                updateShow({ liveLayout: false })
                setLayoutState(null)
              }}
            >
              Remove from Console…
            </button>
          </div>
          <p className={styles.hint}>
            Console not reachable from here? Export the two files into the console’s plugin folder
            (<code>gma3_library/datapools/plugins</code>), import the .xml into the Plugins pool, then
            run <code>{buildCommand(liveConfig(show))}</code>.
          </p>
        </details>
      </div>
    </div>
  )
}
