import { createOnlyCommands } from '../ma3/createOnly.js'
import { allocateBuild } from '../ma3/allocateBuild.js'
import { recipeProblem } from '../ma3/recipePolicy.js'
import { groupProblem } from '../ma3/programGuard.js'
import { refreshAuraGroups } from '../ma3/recommend.js'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import useStore from '../store/appState.js'
import * as oscClient from '../osc/client.js'
import {
  buildRecipePlan, NAMED_COLORS, REMOVAL_INTERVAL_MS, scriptToText,
} from '../ma3/showPlan.js'
import { BUILD_PLUGIN_FILE, generateLuaPlugin, generatePluginXml } from '../ma3/luaExport.js'
import { importShow, pickReplyAddress, pingConsole } from '../ma3/importShow.js'
import { buildGate, connectionKey, keepCheck, readRange, scriptTargets, sendChecked, targetsKey } from '../ma3/clobber.js'
import { resumablePassed, sendInParts, splitParts } from '../ma3/buildParts.js'
import { consoleKey, forgetChecks } from '../ma3/sendGate.js'
import {
  pressFromAllowed, BUILT_ADDRESS, SYNC_ADDRESS, LIVE_PORT, layoutIdentity, TILES, buildCommand, installCommands, layoutMacroCount, liveConfig, parseLayoutReply,
  pluginSource, pluginXml, removeCommand, layoutTestCommand,
} from '../ma3/liveLayout.js'
import {
  captureInventory, inventoryRange, inventoryRemoval, locallyOwned, removalComplete, reserveSlots, retainedSlots, targetSnapshot,
} from '../ma3/buildInventory.js'
import { BUILD_PART_PAUSE_MS } from '../ma3/buildParts.js'
import styles from './Wizard.module.css'

// The build script that was cut short this session, with the segments that passed their read-back:
// sending exactly it again on the same connection skips only those. Never persisted.
let interrupted = null // { script, host, passed }

export default function BuildShow({ busy, setBusy }) {
  const lastCheck = useRef(null)
  const { session, updateShow, updateSession, osc, setWizardStep } = useStore()
  const show = session.show
  const plan = useMemo(() => buildRecipePlan(session), [session])
  const generated = useMemo(() => scriptToText(plan.script), [plan])
  const problem = useMemo(() => recipeProblem(plan), [plan])
  // Both send and export consume the same validated plan. The preview is display only.
  const commands = useMemo(() => problem ? [] :
    plan.script.filter(line => line.type === 'cmd').map(line => line.text), [plan, problem])
  const [progress, setProgress] = useState(null) // { sent, total, done, error, part, parts }
  const [inPreviewNow, setInPreviewNow] = useState(false) // the console said it is in Preview before a build
  const stopRef = useRef(false)
  const [layoutState, setLayoutState] = useState(null) // { busy } | { built } | { error }
  const [check, setCheckState] = useState(null) // { host, key, result, dump }
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState('')

  const stage = session.performance?.stage
  const setStageProgram = stageProgram => {
    clearCheck()
    updateSession({ show: { ...show, stageProgram }, builtAt: null, builtLibrary: null })
  }
  // Changing targets invalidates the check, even if the original settings are restored.
  useEffect(() => {
    const kept = keepCheck(lastCheck.current, commands)
    if (kept !== lastCheck.current) { lastCheck.current = kept; setCheckState(kept) }
  }, [commands])
  const split = useMemo(() => splitParts(commands), [commands])
  const warnings = [...plan.warnings, ...split.warnings]
  const expanded = split.parts.reduce((sum, p) => sum + p.commands.length, 0)
  const seconds = Math.ceil((expanded * 80 + split.parts.length * BUILD_PART_PAUSE_MS) / 1000)
  const last = plan.seqStart + plan.slots.length - 1
  const matricksNos = Object.values(plan.matricks)
  const running = progress && !progress.done
  // The check belongs to the live connection, not to what the host field says now.
  const consoleId = connectionKey(oscClient.getStatus())
  const gate = useMemo(() => problem ? { ok: false, reason: problem } :
    buildGate({ commands, check, host: consoleId }), [commands, check, consoleId, problem])
  const ready = oscClient.matchesDestination(osc)
  const endpoint = consoleKey(oscClient.getStatus())
  const inventory = useMemo(() => {
    if (!session.buildInventory) return null
    return locallyOwned(window.localStorage, session.buildInventory) ? session.buildInventory : null
  }, [session.buildInventory, check])
  const targets = useMemo(() => scriptTargets(commands), [commands])
  const removal = check && check.host === consoleId ? inventoryRemoval(inventory, endpoint, check.dump) : []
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

  const consoleBusy = busy || checking || running || layoutState?.busy
  const exclusive = async (operation) => {
    if (consoleBusy) return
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
    const range = readRange(inventoryRange(targets, inventory))
    if (range.seqTo > 1200 && !expectedShow) range.seqTo = Math.min(9999, range.seqTo + 300)
    const result = await importShow(range)
    if (!result.success) return result
    if (!current() || !result.dump?.show?.trim?.() || (expectedShow && expectedShow !== result.dump.show)) {
      return { success: false, error: 'Console or show changed, or show name unavailable. Check again.' }
    }
    const problem = groupProblem(plan, session, result.dump)
    if (problem) return { success: false, error: problem }
    return result
  }

  const checkConsole = () => exclusive(async () => {
    clearCheck()
    setChecking(true)
    setProgress(null)
    const result = await readFor()
    if (!result.success) { setCheckError(result.error); return }
    setInPreviewNow(Boolean(result.dump.preview))
    if (useStore.getState().session !== session) throw Error('Setup changed. Check Console again.')
    const refreshed = refreshAuraGroups(session, result.dump)
    const allocated = allocateBuild(refreshed, result.dump)
    const restored = refreshed.fixtureGroups.filter((g, i) => g !== session.fixtureGroups[i]).map(g => g.maGroupName)
    if (restored.length) {
      updateSession({ fixtureGroups: refreshed.fixtureGroups, builtAt: null, builtLibrary: null,
        show: { ...session.show, ...allocated.changes } })
    } else if (allocated.moves.length) updateShow(allocated.changes)
    const checked = { host: consoleId, key: targetsKey(allocated.targets),
      result: allocated.result, moves: allocated.moves, restored, dump: result.dump }
    lastCheck.current = checked
    setCheckState(checked)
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
    const protect = building ? createOnlyCommands(expected, buildId) : null
    const run = (part, offset) => {
      if (!reserved && !stopRef.current && current()) {
        if (building) reserveSlots(window.localStorage, buildId, endpoint, expected, targets)
        else if (!locallyOwned(window.localStorage, inventory)) throw Error('Build ownership changed. Check Console again.')
        reserved = true
      }
      return oscClient.runScript(protect ? part.map(protect) : part, {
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
      buildInventory.protectedScript = generated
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

  const [showOptions, setShowOptions] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportResults, setExportResults] = useState({})
  const exportPair = async (name, generate) => {
    const report = result => setExportResults(previous => ({ ...previous, [name]: result }))
    setExporting(true)
    report(null)
    try {
      const [lua, xml] = generate()
      if (window.electronAPI?.exportPlugin) {
        const folder = await window.electronAPI.exportPlugin({ name, lua, xml })
        report({ folder })
      } else {
        await saveFile(name + '.lua', lua, 'lua')
        await saveFile(name + '.xml', xml, 'xml')
      }
    } catch (error) {
      report({ error: error.message || String(error) })
    } finally { setExporting(false) }
  }

  const exportPlugin = () => {
    if (problem || !commands.length) return
    return exportPair(BUILD_PLUGIN_FILE, () => [generateLuaPlugin(commands), generatePluginXml()])
  }

  // ── Live layout on the console ────────────────────────────────────────────

  const replyHost = () => {
    const status = oscClient.getStatus()
    return pickReplyAddress(status.host, status.localAddresses) || '127.0.0.1'
  }

  const changeLayout = (operation) => exclusive(async () => {
    const remove = operation === 'remove'
    const test = operation === 'test'
    const api = window.electronAPI
    const record = session.layoutInventory
    const config = liveConfig(show, plan)
    setLayoutState({ busy: true, remove, test })
    const ping = await pingConsole({ action: 'build' })
    if (!ping.success || ping.preview !== false || !ping.show || !current()) throw Error(ping.error || 'Confirm the show and leave Preview before changing layouts.')
    if ((remove || test) && (!record || record.endpoint !== endpoint || record.show !== ping.show)) throw Error('The saved layout belongs to a different show or destination.')
    const token = remove ? record.token : crypto.randomUUID().replaceAll('-', '')
    const list = remove ? [removeCommand(record)] :
      test ? [layoutTestCommand(record, ping.replyHost, token)] :
      installCommands({ host: ping.replyHost, show: ping.show, config: { ...config, token } })
    const listening = await api.oscStartReceive({ port: LIVE_PORT })
    if (!listening?.success) throw Error(listening?.error || `Could not listen on port ${LIVE_PORT}.`)
    let settle, timer
    const answer = new Promise((resolve) => { settle = resolve })
    const listener = api.onOscReceived(({ address, args, from }) => {
      const status = oscClient.getStatus()
      if (!current() || !pressFromAllowed(from, { consoleHost: status.host, localAddresses: status.localAddresses })) return
      const value = String(args?.[0] || '')
      if (test) {
        if (address !== SYNC_ADDRESS) return
        if (value === token + ' 1 ok') settle(true)
        if (value.startsWith(token + ' 1 error ')) settle({ error: value.slice(token.length + 9) })
        return
      }
      if (address !== BUILT_ADDRESS || !value.startsWith(token + ' ')) return
      const payload = value.slice(token.length + 1)
      if (payload.startsWith('error ')) { settle({ error: payload.slice(6) }); return }
      if (remove) {
        if (payload === `removed ${record.layout} ${record.macros[0]} ${record.appearances[0]}`) settle(true)
      } else {
        const built = parseLayoutReply(payload, config.available)
        if (built) settle(built)
      }
    })
    try {
      const sent = await oscClient.runScript(list, { intervalMs: 120, shouldStop: () => stopRef.current || !current() })
      if (!sent.success) throw Error(sent.error || 'Stopped. Check the console before retrying.')
      timer = setTimeout(() => settle(null), 6000)
      const built = await answer
      if (built?.error) throw Error(built.error)
      if (!built || !current()) throw Error('No layout reply on UDP 9124. Check the console history and Plugins pool for ' + identity.plugin + ' before retrying.')
      if (test) { setLayoutState({ tested: record.layout }); return }
      updateSession({ layoutInventory: remove ? null : { ...built, endpoint, show: ping.show } })
      updateShow({ liveLayout: !remove })
      setLayoutState(remove ? null : { built })
    } finally { clearTimeout(timer); listener?.() }
  })

  const exportLayoutPlugin = () => exportPair(identity.plugin, () => [
    pluginSource({ host: replyHost(), config: layoutConfig }), pluginXml(undefined, layoutConfig.available),
  ])
  const exportFeedback = name => {
    const result = exportResults[name]
    if (!result) return null
    return result.error
      ? <p role="alert" style={{ color: 'var(--red)', overflowWrap: 'anywhere' }}>{result.error}</p>
      : <p role="status" style={{ overflowWrap: 'anywhere' }}>Saved both plugin files in {result.folder}</p>
  }

  const layoutConfig = liveConfig(show, plan)
  const identity = layoutIdentity(layoutConfig.available)
  const macroCount = layoutMacroCount(layoutConfig.available)

  const needsGroups = !session.fixtureGroups?.some(group => String(group.maGroupName ?? '').trim())
  const field = { flex: 1, minWidth: 140 }

  const pct = progress ? Math.round((progress.sent / Math.max(progress.total, 1)) * 100) : 0

  return (
    <div>
      {busy && <div role="status" className={styles.notice} style={{ position: 'sticky', top: 0, zIndex: 2, background: 'var(--bg, #16181f)' }}>
        {running ? `Sending ${progress.sent} of ${progress.total}… ` : 'Waiting for console… '}
        {(running || layoutState?.busy) && <button className={styles.btnSecondary} onClick={() => { stopRef.current = true }}>Stop</button>}
      </div>}
      <fieldset disabled={consoleBusy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <h2 className={styles.stepTitle}>Build the show</h2>
      {needsGroups ? <div className={styles.card}>
        <div className={styles.missing}>
          <p>Choose at least one grandMA3 fixture group to see the recipes and console slots for this show.</p>
          <button className={styles.btnPrimary} onClick={() => setWizardStep(1)}>Add Fixture Groups</button>
        </div>
        <button className={styles.btnSecondary} aria-expanded={showOptions} onClick={() => setShowOptions(!showOptions)}>
          {showOptions ? 'Hide' : 'Show'} Build and Layout Options
        </button>
      </div> : !plan.groups.length && <p className={styles.notice}>No fixture groups match this plan. Check the stage map and group attributes.</p>}
      {(!needsGroups || showOptions) && <>
      <dl className={styles.buildPlan} aria-label="Planned console objects">
        <div><dt>Sequences</dt><dd>{plan.seqStart}–{last}</dd></div>
        {matricksNos.length > 0 && <div><dt>MAtricks</dt><dd>{matricksNos.join(', ')}</dd></div>}
        <div><dt>Generated presets</dt><dd>{plan.presets.length}</dd></div>
        <div><dt>Speed masters</dt><dd>{Object.values(plan.speedMasters || {}).join(' and ')}</dd></div>
      </dl>
      {targets.presetRefs.length > 0 && <p className={styles.stepDesc}>
        Recipes also reference your existing presets {targets.presetRefs.join(', ')}.
      </p>}

      <div className={styles.card}>
        <div className={styles.label}>Colour presets</div>
        <div style={{ display: 'grid', gap: 6 }}>
          <label className={styles.checkboxLabel}>
            <input type="radio" checked={show.colorMode === 'rgb'} onChange={() => updateShow({ colorMode: 'rgb' })} />
            Generate RGB presets for LED fixtures
          </label>
          <label className={styles.checkboxLabel}>
            <input type="radio" checked={show.colorMode === 'presets'} onChange={() => updateShow({ colorMode: 'presets' })} />
            Use my colour presets (any fixture, including colour wheels)
          </label>
        </div>
        {(show.colorMode === 'presets' || show.stageProgram) && (
          <>
            <p className={styles.hint} style={{ margin: '12px 0 8px' }}>
              Enter a preset number such as 4.3 for each available colour. For gaps, Disco Pilot uses the nearest mapped colour.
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
        {(stage || show.stageProgram) && (
          <section className={styles.notice}>
            <label className={styles.checkboxLabel}>
              <input type="checkbox" checked={Boolean(show.stageProgram)} disabled={!stage && !show.stageProgram}
                onChange={event => setStageProgram(event.target.checked ? stage : null)} />
              Build from the saved stage map
            </label>
            <p>Use the first picture and its palette. Keep artist key, audience and effects groups on the desk.
              Check for fixtures shared between groups before sending.</p>
            {show.stageProgram && <>
              <strong>Included groups · {plan.groups.join(', ') || 'None'}</strong>
              <p>Later map edits stay in rehearsal until you update this copy and rebuild.</p>
              {stage && JSON.stringify(stage) !== JSON.stringify(show.stageProgram) &&
                <button className={styles.btnSecondary} onClick={() => setStageProgram(stage)}>Use latest saved map</button>}
            </>}
          </section>
        )}
        <div className={styles.label} style={{ marginTop: 14 }}>Library size</div>
        <label className={styles.checkboxLabel}>
          <input type="radio" checked={show.library !== 'compact'} onChange={() => updateShow({ library: 'full' })} />
          Full · 9 MAtricks patterns
        </label>
        <label className={styles.checkboxLabel}>
          <input type="radio" checked={show.library === 'compact'} onChange={() => updateShow({ library: 'compact' })} />
          Compact · phase spread, unison, reverse spread and two wings
        </label>
      </div>

      <details className={styles.advanced}>
        <summary>Advanced: sequence numbers, speed masters, build script</summary>
        <div className={styles.card}>
          <div className={styles.row} style={{ flexWrap: 'wrap' }}>
            <div style={field}>
              <div className={styles.label}>First sequence</div>
              <input
                type="number" min={1} className={styles.input} value={show.seqStart}
                onChange={(e) => updateShow({ seqStart: Number(e.target.value), presetStarts: {}, matricksSlots: {} })}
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

          <p className={styles.label} style={{ margin: '14px 0 6px' }}>
            Recipe script · {commands.length} commands · read only
          </p>
          <textarea
            className={styles.script}
            value={generated}
            readOnly
            spellCheck={false}
            aria-label="Build script"
          />

          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button className={styles.btnSecondary} disabled={exporting || !commands.length} onClick={exportPlugin}>
              Export Lua Plugin to Downloads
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
          {exportFeedback(BUILD_PLUGIN_FILE)}
          <p className={styles.hint}>
            Send and Lua export use the same recipes.
          </p>
        </div>
      </details>

      {problem && <p role="alert" className={`${styles.notice} ${styles.bad}`}>{problem}</p>}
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
        <summary>{check.dump.show} · {endpoint} · {removal.length} verified removal commands</summary>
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
          Check Console verifies groups and presets. Send creates new objects in <strong>Preview</strong> using free slots only.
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
              push(commands) }}
          >
            {running ? `Sending ${progress.sent} of ${progress.total}${progress.part ? `, ${progress.part}` : ''}…` : `Send to Console (${osc.host})`}
          </button>
          {!ready && (
            <button className={styles.btnSecondary} onClick={() => setWizardStep(0)}>Set Up Console</button>
          )}
        </div>
        {ready && !problem && (
          <div className={`${styles.notice} ${gate.ok ? styles.ok : styles.warn}`} style={{ marginTop: 12 }} role="status">
            {gate.ok ? (check.moves?.length ? 'Free slots selected automatically. ' + check.moves.join(' · ') : 'Console checked: the numbers Build writes are free.') : gate.reason}
          </div>
        )}
        {(inPreviewNow || check?.dump?.preview) && !running && (
          <div className={`${styles.notice} ${styles.warn}`} style={{ marginTop: 12 }} role="alert">
            Console in Preview. Sending blocked.{' '}
            <button className={styles.btnSecondary} disabled={!ready} onClick={leavePreview}>Leave Preview on the Console</button>
          </div>
        )}
        {gate.ok && check?.restored?.length > 0 && (
          <p role="status" className={styles.notice}>Verified as moving-head wash · {check.restored.join(', ')}. Review the updated plan before sending.</p>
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
          <strong>{identity.layout}</strong> · 1 plugin, {macroCount} macros and {TILES.length} appearances in free slots.
          Clear the fixture selection first. Matching layouts reconnect. Different layer buttons get a separate layout in free slots.
        </p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            className={styles.btnPrimary}
            disabled={layoutState?.busy || running || !ready}
            onClick={() => changeLayout('install')}
          >
            {layoutState?.busy && !layoutState.test ? (layoutState.remove ? 'Removing…' : 'Connecting…') : 'Install Layout on Console'}
          </button>
          {session.layoutInventory?.protocol === 2 && (
            <button className={styles.btnSecondary} disabled={!ready || running} onClick={() => changeLayout('test')}>
              {layoutState?.test ? 'Testing…' : 'Test Layout Sync'}
            </button>
          )}
          <label className={styles.checkboxLabel}>
            <input
              type="checkbox" checked={Boolean(show.liveLayout)}
              onChange={(e) => updateShow({ liveLayout: e.target.checked })}
            />
            Sync display and accept presses while armed
          </label>
        </div>
        {layoutState?.built && (
          <div className={`${styles.notice} ${styles.ok}`} style={{ marginTop: 12 }} role="status">
            {layoutState.built.linked ? 'Reconnected to' : 'Built'} Layout {layoutState.built.layout} (macros {layoutState.built.macros.join('–')},
            appearances {layoutState.built.appearances.join('–')}). On the console, add a Layout window and
            pick “{identity.layout}”.
          </div>
        )}
        {layoutState?.tested && (
          <div className={`${styles.notice} ${styles.ok}`} role="status">
            Layout {layoutState.tested} confirmed all {TILES.length} tiles. Look for “SYNC TEST OK” on the console. Playback is disarmed.
          </div>
        )}
        {!layoutState && session.layoutInventory && (
          <p className={styles.hint}>Saved Layout {session.layoutInventory.layout} · {session.layoutInventory.show} · {session.layoutInventory.endpoint}</p>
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
            <button className={styles.btnSecondary} disabled={exporting} onClick={exportLayoutPlugin}>Export Plugin Files to Downloads</button>
            <button
              className={`${styles.btnSecondary} ${styles.btnDestructive}`}
              disabled={!session.layoutInventory || !ready}
              onClick={() => {
                if (window.confirm('Delete the saved layout, macros and appearances? The plugin and library files stay installed.')) changeLayout('remove')
              }}
            >
              Remove from Console…
            </button>
          </div>
          {exportFeedback(identity.plugin)}
          <p className={styles.hint}>
            Console not reachable from here? Export the two files into the console’s plugin folder
            (<code>gma3_library/datapools/plugins</code>), import the .xml into the Plugins pool, then
            run <code>{buildCommand(liveConfig(show, plan))}</code>.
          </p>
        </details>
      </div>
      </>}
      </fieldset>
    </div>
  )
}
