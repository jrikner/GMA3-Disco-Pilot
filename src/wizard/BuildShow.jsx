import React, { useEffect, useMemo, useRef, useState } from 'react'
import useStore from '../store/appState.js'
import * as oscClient from '../osc/client.js'
import {
  buildShowPlan, NAMED_COLORS, parseScriptText, REMOVAL_INTERVAL_MS, scriptToText,
} from '../ma3/showPlan.js'
import { BUILD_PLUGIN_FILE, generateLuaPlugin, generatePluginXml } from '../ma3/luaExport.js'
import { importShow, pickReplyAddress, pingConsole } from '../ma3/importShow.js'
import { buildGate, checkTargets, connectionKey, keepCheck, readRange, scriptTargets, sendChecked, targetsKey } from '../ma3/clobber.js'
import { resumablePassed, sendInParts, splitParts } from '../ma3/buildParts.js'
import { consoleKey, forgetChecks } from '../ma3/sendGate.js'
import {
  pressFromAllowed, BUILT_ADDRESS, LIVE_PORT, PLUGIN_NAME, TILES, buildCommand, installCommands, layoutTiles, liveConfig, parseBuilt,
  pluginSource, pluginXml, removeCommand,
} from '../ma3/liveLayout.js'
import {
  captureInventory, inventoryRange, inventoryRemoval, locallyOwned, removalComplete, reserveSlots, retainedSlots, targetSnapshot, unowned,
} from '../ma3/buildInventory.js'
import { BUILD_PART_PAUSE_MS } from '../ma3/buildParts.js'
import styles from './Wizard.module.css'

// The build script that was cut short this session, with the segments that passed their read-back:
// sending exactly it again on the same connection skips only those. Never persisted.
let interrupted = null // { script, host, passed }

export default function BuildShow({ busy, setBusy }) {
  const lastCheck = useRef(null)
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
  const [check, setCheckState] = useState(null) // { host, key, result, dump }
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState('')
  const [exportError, setExportError] = useState('')

  useEffect(() => {
    if (!edited) setText(generated)
  }, [generated, edited])

  const commands = useMemo(() => parseScriptText(text), [text])
  // Other numbers or an edited script: the check no longer counts, even if they are changed back.
  useEffect(() => {
    const kept = keepCheck(lastCheck.current, commands)
    if (kept !== lastCheck.current) { lastCheck.current = kept; setCheckState(kept) }
  }, [text]) // eslint-disable-line react-hooks/exhaustive-deps
  const split = useMemo(() => splitParts(commands), [commands])
  const warnings = [...plan.warnings, ...split.warnings]
  const expanded = split.parts.reduce((sum, p) => sum + p.commands.length, 0)
  const seconds = Math.ceil((expanded * 80 + split.parts.length * BUILD_PART_PAUSE_MS) / 1000)
  const last = plan.seqStart + plan.slots.length - 1
  const matricksNos = Object.values(plan.matricks)
  const running = progress && !progress.done
  // The check belongs to the live connection, not to what the host field says now.
  const consoleId = connectionKey(oscClient.getStatus())
  const gate = useMemo(() => buildGate({ commands, check, host: consoleId }), [commands, check, consoleId])
  const ready = oscClient.matchesDestination(osc)
  const endpoint = consoleKey(oscClient.getStatus())
  const inventory = useMemo(() => {
    if (!session.buildInventory) return null
    return locallyOwned(window.localStorage, session.buildInventory) ? session.buildInventory : null
  }, [session.buildInventory, check])
  const targets = useMemo(() => scriptTargets(commands), [commands])
  const removal = check && check.host === consoleId ? inventoryRemoval(inventory, endpoint, check.dump) : []
  const conflicts = gate.ok ? unowned(inventory, endpoint, check.dump, targets) : []
  const retained = gate.ok ? retainedSlots(inventory, endpoint, check.dump, targets) : []
  const current = () => connectionKey(oscClient.getStatus()) === consoleId && oscClient.matchesDestination(osc)
  const clearCheck = () => { lastCheck.current = null; setCheckState(null) }

  useEffect(() => {
    if (!busy) return
    const warn = (event) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])
  useEffect(() => () => { stopRef.current = true }, [])

  const exclusive = async (operation) => {
    const release = current() && oscClient.beginBuild()
    if (!release) { setCheckError('Connect to the selected destination and wait for any active operation.'); return }
    setBusy(true)
    setCheckError('')
    stopRef.current = false
    try { await operation() }
    catch (error) {
      setCheckError(error.message)
      setProgress((p) => p && !p.done ? { ...p, done: true, error: error.message } : p)
      setLayoutState((l) => l?.busy ? { error: error.message } : l)
      clearCheck()
    } finally { release(); setChecking(false); setBusy(false) }
  }

  const readFor = async (expectedShow) => {
    if (!current()) return { success: false, error: 'Connection changed.' }
    const result = await importShow(readRange(inventoryRange(targets, inventory)))
    if (!result.success) return result
    if (!current() || !result.dump?.show?.trim?.() || (expectedShow && expectedShow !== result.dump.show)) {
      return { success: false, error: 'Console or show changed, or show name unavailable. Check again.' }
    }
    return result
  }

  const checkConsole = () => exclusive(async () => {
    clearCheck()
    setChecking(true)
    setProgress(null)
    const result = await readFor()
    if (!result.success) { setCheckError(result.error); return }
    const checked = { host: consoleId, key: targetsKey(targets), result: checkTargets(result.dump, targets), dump: result.dump }
    lastCheck.current = checked
    setCheckState(checked)
    setInPreviewNow(Boolean(result.dump.preview))
  })

  const push = (list, { intervalMs } = {}) => exclusive(async () => {
    const building = list[0] === 'Preview On'
    const total = building ? expanded : list.length
    const expected = check.dump.show
    const resumeKey = JSON.stringify([consoleId, expected, session.buildInventory?.id])
    const buildId = crypto.randomUUID()
    clearCheck()
    forgetChecks()
    setProgress({ sent: 0, total, done: false })
    let base = 0
    let partLabel = null
    // ponytail: test hook for the end-to-end test's instant fake console: no pacing between commands or
    // parts. The read-back before and between parts is unchanged.
    const fast = Boolean(window.__dpFastBuild)
    let reserved = false
    let lastUpdate = 0
    const run = (part, offset) => {
      if (!reserved && !stopRef.current && current()) {
        if (building) reserveSlots(window.localStorage, buildId, endpoint, expected, targets)
        else if (!locallyOwned(window.localStorage, inventory)) throw Error('Build ownership changed. Check Console again.')
        reserved = true
      }
      return oscClient.runScript(part, {
        intervalMs: fast ? 1 : intervalMs,
        onProgress: (sent) => {
          if (Date.now() - lastUpdate < 100) return
          lastUpdate = Date.now()
          setProgress({ sent: base + offset + sent, total, done: false, part: partLabel })
        },
        shouldStop: () => stopRef.current || !current(),
      })
    }
    let changed = false
    const inPreview = async () => {
      if (!current()) return null
      const ping = await pingConsole({ action: 'build' })
      if (ping.success && ping.show !== expected) changed = true
      return ping.success && !changed ? ping.preview : null
    }
    const send = (command) => current() && !changed && oscClient.sendCmd(command, { action: 'build' })
    let firstRead = true
    const readConsole = async () => {
      const result = await readFor(expected)
      if (firstRead && building && result.success && targetSnapshot(result.dump, targets) !== targetSnapshot(check.dump, targets)) {
        return { success: false, error: 'An affected object changed. Check Console again.' }
      }
      firstRead = false
      return result
    }
    const removeChecked = async (part) => {
      let sent = 0
      for (const command of part) {
        if (stopRef.current || await inPreview() !== false) return { success: false, sent, error: 'Removal stopped. Check the original console and Preview state.' }
        const result = await run([command], sent)
        sent += result.sent || 0
        if (!result.success) return { ...result, sent }
      }
      return { success: true, sent }
    }
    const io = { readConsole, run: building ? run : removeChecked, inPreview, send, sendOff: () => send('Preview Off') }
    // The console is read again right before sending (and between parts): a check from before the
    // operator stored or loaded something must not let a build or removal through.
    const result = list[0] === 'Preview On'
      ? await sendInParts(list, {
        ...io,
        passed: resumablePassed(interrupted, list.join('\n'), resumeKey),
        pause: (ms) => new Promise((resolve) => setTimeout(resolve, fast ? 0 : ms)),
        onPart: (i, n, sentSoFar) => { base = sentSoFar; partLabel = n > 1 ? `part ${i + 1} of ${n}` : null },
      })
      : await sendChecked(list, { ...io, allowedRemoval: (dump) => inventoryRemoval(inventory, endpoint, dump) })
    setInPreviewNow(Boolean(result.preview))
    if (list[0] === 'Preview On' && !result.preview) interrupted = result.success ? null : { script: list.join('\n'), host: resumeKey, passed: result.passed ?? [] }
    if (result.success && building) {
      const buildInventory = captureInventory(buildId, endpoint, result.dump, targets)
      buildInventory.retained = retained
      if (!reserved) reserveSlots(window.localStorage, buildId, endpoint, expected, targets)
      updateSession({ builtAt: Date.now(), builtLibrary: show.library === 'compact' ? 'compact' : 'full', buildInventory })
    } else if (result.success) {
      const read = await readFor(expected)
      if (read.success && removalComplete(inventory, endpoint, read.dump)) {
        updateSession({ builtAt: null, builtLibrary: null, buildInventory: null })
      } else result.error = 'Removal was incomplete or could not be verified. Kept the inventory. Check Console again.'
    }
    if (changed) result.error = 'Show changed. Stopped sending. Check Preview and EditRecipe on the original show.'
    setProgress({ sent: result.sent, removing: !building, total: Math.max(total, result.sent), done: true, error: result.error || (stopRef.current ? 'Stopped' : null), parts: result.parts })
  })

  const leavePreview = () => exclusive(async () => {
    const ping = await pingConsole({ action: 'build' })
    if (!ping.success || !ping.preview || !ping.show || (check && check.dump.show !== ping.show)) throw Error('Check Console again before leaving Preview.')
    const result = await oscClient.sendCmd('Preview Off', { action: 'build' })
    const after = await pingConsole({ action: 'build' })
    if (!result.success || !after.success || after.preview || after.show !== ping.show) throw Error('Could not confirm Preview Off. Check the console.')
    setInPreviewNow(false)
    clearCheck()
  })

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

  const changeLayout = (remove) => exclusive(async () => {
    const api = window.electronAPI
    const record = session.layoutInventory
    const config = liveConfig(show, plan)
    setLayoutState({ busy: true })
    const ping = await pingConsole({ action: 'build' })
    if (!ping.success || ping.preview !== false || !ping.show || !current()) throw Error('Confirm the show and leave Preview before changing layouts.')
    if (remove && (!record || record.endpoint !== endpoint || record.show !== ping.show)) throw Error('The saved layout belongs to a different show or destination.')
    const token = remove ? record.token : crypto.randomUUID().replaceAll('-', '')
    const list = remove ? [removeCommand(record)] : installCommands({ host: replyHost(), config: { ...config, token } })
    const listening = await api.oscStartReceive({ port: LIVE_PORT })
    if (!listening?.success) throw Error(listening?.error || `Could not listen on port ${LIVE_PORT}.`)
    let settle, timer
    const answer = new Promise((resolve) => { settle = resolve })
    const listener = api.onOscReceived(({ address, args, from }) => {
      const status = oscClient.getStatus()
      if (!current() || !pressFromAllowed(from, { consoleHost: status.host, localAddresses: status.localAddresses })) return
      const value = String(args?.[0] || '')
      if (address !== BUILT_ADDRESS || !value.startsWith(token + ' ')) return
      const payload = value.slice(token.length + 1)
      if (remove) {
        if (payload === `removed ${record.layout} ${record.macros[0]} ${record.appearances[0]}`) settle(true)
      } else {
        const built = parseBuilt(payload)
        if (built && built.macros[1] - built.macros[0] + 1 === pressTiles &&
            built.appearances[1] - built.appearances[0] + 1 === TILES.length) settle(built)
      }
    })
    try {
      const sent = await oscClient.runScript(list, { intervalMs: 120, shouldStop: () => stopRef.current || !current() })
      if (!sent.success) throw Error(sent.error || 'Stopped. Check the console before retrying.')
      timer = setTimeout(() => settle(null), 6000)
      const built = await answer
      if (!built || !current()) throw Error('No layout confirmation. Existing plugin files and objects are protected. Check the console history for conflicts.')
      updateSession({ layoutInventory: remove ? null : { ...built, token, endpoint, show: ping.show, layered: config.layered, available: config.available } })
      updateShow({ liveLayout: !remove })
      setLayoutState(remove ? null : { built })
    } finally { clearTimeout(timer); listener?.() }
  })

  const exportLayoutPlugin = async () => {
    await saveFile(`${PLUGIN_NAME}.lua`, pluginSource({ host: replyHost(), config: liveConfig(show, plan) }), 'lua')
    await saveFile(`${PLUGIN_NAME}.xml`, pluginXml(), 'xml')
  }

  const layoutConfig = liveConfig(show, plan)
  const pressTiles = layoutTiles(layoutConfig.layered, layoutConfig.available).filter((tile) => tile.action).length

  const field = { flex: 1, minWidth: 140 }

  const pct = progress ? Math.round((progress.sent / Math.max(progress.total, 1)) * 100) : 0

  return (
    <div>
      {busy && <div role="status" className={styles.notice} style={{ position: 'sticky', top: 0, zIndex: 2, background: 'var(--bg, #16181f)' }}>
        {running ? `Sending ${progress.sent} of ${progress.total}… ` : 'Waiting for console… '}
        {(running || layoutState?.busy) && <button className={styles.btnSecondary} onClick={() => { stopRef.current = true }}>Stop</button>}
      </div>}
      <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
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
              Compact keeps phase spread, unison, reverse spread and two wings. It omits half spread, two blocks, two groups, shuffle and four wings.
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
              disabled={running || !ready || removal.length === 0}
              title={removal.length ? '' : 'Check the console first: only objects matching the saved build record can be removed.'}
              onClick={() => {
                if (window.confirm(`Remove matching objects from ${inventory.show} on ${endpoint}? Missing objects will be skipped. Changed objects block removal.\n\n${removal.join('\n')}`)) push(removal, { intervalMs: REMOVAL_INTERVAL_MS })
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

      {commands.length > 0 && <p className={styles.hint}>
        {expanded.toLocaleString()} commands across {split.parts.length} parts · largest part {Math.max(0, ...split.parts.map((p) => p.commands.length))} commands ·
        {' '}about {Math.floor(seconds / 60)} min {seconds % 60} s plus console replies.
        {' '}Estimated finish if started now {new Date(Date.now() + seconds * 1000).toLocaleTimeString()}.
        {seconds > 180 && show.library !== 'compact' && ' Choose Compact for a shorter build.'}
      </p>}
      {check && session.buildInventory && !removal.length && <p className={styles.hint}>
        No verified removal available. Check the original show, destination and local build record. Changed inventory blocks removal.
      </p>}
      {check && <details className={styles.advanced}>
        <summary>{check.dump.show} · {endpoint} · {removal.length} verified removal commands · {conflicts.length} unverified replacements</summary>
        {conflicts.length > 0 && <><strong>Review before replacing</strong><pre>{conflicts.join('\n')}</pre></>}
        {retained.length > 0 && <><strong>Shared or uncertain objects retained after rebuild</strong><pre>{retained.join('\n')}</pre></>}
        {inventory?.retained?.length > 0 && <><strong>Protected from removal</strong><pre>{inventory.retained.join('\n')}</pre></>}
        <strong>Removal commands for the last verified build</strong>
        <pre>{removal.join('\n') || 'No verified objects to remove.'}</pre>
      </details>}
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
            disabled={checking || running || !ready}
            onClick={checkConsole}
          >
            {checking ? 'Checking…' : 'Check Console'}
          </button>
          <button
            className={`${styles.btnPrimary} ${styles.btnLarge}`}
            disabled={running || !commands.length || !ready || !gate.ok}
            onClick={() => { if (!gate.ok) return
              if (conflicts.length && !window.confirm(`These labelled objects may belong to another setup. Overwrite them and record them in this setup on ${check.dump.show}?\n${conflicts.join('\n')}`)) return
              push(commands) }}
          >
            {running ? `Sending ${progress.sent} of ${progress.total}${progress.part ? `, ${progress.part}` : ''}…` : `Send to Console (${osc.host})`}
          </button>
          {!ready && (
            <span style={{ color: 'var(--orange)' }}>Connect to the console in step 1 first.</span>
          )}
        </div>
        {ready && (
          <div className={`${styles.notice} ${gate.ok ? styles.ok : styles.warn}`} style={{ marginTop: 12 }} role="status">
            {gate.ok ? (conflicts.length ? 'Review unverified replacements before sending.' : removal.length ? 'Console checked. Build will replace matching objects.' : 'Console checked: the numbers Build writes are free.') : gate.reason}
          </div>
        )}
        {(inPreviewNow || check?.dump?.preview) && !running && (
          <div className={`${styles.notice} ${styles.warn}`} style={{ marginTop: 12 }} role="alert">
            The console is in Preview, perhaps left there by a build that was cut short or by onPC coming back at
            an autosave. Nothing is sent while it is.{' '}
            <button className={styles.btnSecondary} disabled={!ready} onClick={leavePreview}>Leave Preview on the Console</button>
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
              : progress.removing ? `Sent ${progress.sent} removal commands and verified the console.` : `Sent ${progress.sent} commands${progress.parts > 1 ? ` in ${progress.parts} parts, each read back` : ''}. Check the console's Command Line History for red lines, then open the dashboard.`}
          </div>
        )}
      </div>

      <div className={styles.card}>
        <div className={styles.label}>Live layout on the console</div>
        <p style={{ marginBottom: 12 }}>
          Adds a layout called <strong>Disco Pilot</strong> to your show: tempo, genre and look at a glance, and
          tiles to lock a genre, fire a drop, black out, freeze or switch effects, right on the console screen.
          Existing plugin files, layouts and tiles are never automatically replaced. It uses one plugin, {pressTiles} macros and {TILES.length} appearances, placed in free slots.
        </p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            className={styles.btnPrimary}
            disabled={layoutState?.busy || running || !ready}
            onClick={() => changeLayout(false)}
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
              disabled={!session.layoutInventory || !ready}
              onClick={() => {
                if (window.confirm('Delete the saved layout, macros and appearances? The plugin and library files stay installed.')) changeLayout(true)
              }}
            >
              Remove from Console…
            </button>
          </div>
          <p className={styles.hint}>
            Console not reachable from here? Export the two files into the console’s plugin folder
            (<code>gma3_library/datapools/plugins</code>), import the .xml into the Plugins pool, then
            run <code>{buildCommand(liveConfig(show, plan))}</code>.
          </p>
        </details>
      </div>
      </fieldset>
    </div>
  )
}
