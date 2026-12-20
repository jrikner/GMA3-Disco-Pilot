import BuildDestinations, {ReplacementPicker, ConflictList} from './BuildDestinations.jsx'
import { getOutputState } from '../engine/show.js'
import { allocateReviewed, confirmReplacements, reviewOnDesk } from '../ma3/replaceBuild.js'
import LayoutInstaller from './LayoutInstaller.jsx'
import Uninstall from './Uninstall.jsx'
import { beginRemovalJournal,checkpointRemoval } from '../ma3/uninstall.js'
import { createOnlyCommands, guardedExit } from '../ma3/createOnly.js'
import { allocateBuild } from '../ma3/allocateBuild.js'
import { recipeProblem } from '../ma3/recipePolicy.js'
import { groupProblem, verificationTargets } from '../ma3/programGuard.js'
import { refreshAuraGroups } from '../ma3/recommend.js'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import useStore from '../store/appState.js'
import * as oscClient from '../osc/client.js'
import {
  buildRecipePlan, NAMED_COLORS, scriptToText,
} from '../ma3/showPlan.js'
import { BUILD_PLUGIN_FILE, generateLuaPlugin, generatePluginXml } from '../ma3/luaExport.js'
import { importShow, pingConsole } from '../ma3/importShow.js'
import { buildGate, connectionKey, keepCheck, readRange, targetsKey } from '../ma3/clobber.js'
import { sendInParts, splitParts, resumeParts } from '../ma3/buildParts.js'
import { consoleKey, forgetChecks } from '../ma3/sendGate.js'
import {
  buildHistory, replacementCandidates, captureInventory, checkpointTargets, inventoryRange, inventoryProblems,recordReceipt,
  reserveSlots, reusableReceipt, targetSnapshot,
} from '../ma3/buildInventory.js'
import { BUILD_PART_PAUSE_MS } from '../ma3/buildParts.js'
import styles from './Wizard.module.css'

export default function BuildShow({ busy, setBusy }) {
  const lastCheck = useRef(null)
  const { session, updateShow:saveShow, updateSession, osc, setWizardStep } = useStore()
  const show = session.show
  const plan = useMemo(() => buildRecipePlan(session), [session])
  const generated = useMemo(() => scriptToText(plan.script), [plan])
  const [draft, setDraft] = useState({})
  const [replace, setReplace] = useState(false)
  const [picker, setPicker] = useState(null)
  const [conflicts, setConflicts] = useState(null)
  const [confirmed, setConfirmed] = useState(false)
  const problem = useMemo(() => recipeProblem(plan), [plan])
  const invalid = Object.keys(draft).length > 0
  // Both send and export consume the same validated plan. The preview is display only.
  const commands = useMemo(() => problem || invalid ? [] :
    plan.script.filter(line => line.type === 'cmd').map(line => line.text), [plan, problem, invalid])
  const [progress, setProgress] = useState(null) // { sent, total, done, error, part, parts }
  const [inPreviewNow, setInPreviewNow] = useState(false) // the console said it is in Preview before a build
  const stopRef = useRef(false)
  const [layoutState, setLayoutState] = useState(null) // { busy } | { built } | { error }
  const [check, setCheckState] = useState(null) // { host, key, result, dump }
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState('')

  const stage = session.performance?.stage
  const setStageProgram = stageProgram => {
    change(null)
    const palette = stageProgram && !show.stageProgram && show.wada?.enabled
      ? {wada:{...show.wada,useWithStage:true}} : {}
    updateSession({ show: { ...show, stageProgram, ...palette }, builtAt: null, builtLibrary: null })
  }
  const targets = useMemo(() => verificationTargets(plan), [plan])
  const [discovery, setDiscovery] = useState(null)
  const [independent, setIndependent] = useState(false)
  const consoleId = connectionKey(oscClient.getStatus())
  const desk = discovery?.host === consoleId ? discovery.dump : null
  useEffect(() => {
    const kept = keepCheck(lastCheck.current, commands, targets)
    if (kept !== lastCheck.current || kept?.host !== consoleId || kept?.session !== session) {
      lastCheck.current = null
      setCheckState(null)
    }
  }, [commands, targets, consoleId, session])
  const split = useMemo(() => check?.reuse
    ? resumeParts(commands, check.dump, {passed:check.reuse.passed}) : splitParts(commands), [commands,check])
  const warnings = [...plan.warnings, ...split.warnings]
  const expanded = split.parts.reduce((sum, p) => sum + p.commands.length, 0)
  const seconds = Math.ceil((expanded * 80 + split.parts.length * BUILD_PART_PAUSE_MS) / 1000)
  const replacing = check?.replacements?.length || 0
  const review = picker?.host === consoleId && picker.session === session ? picker : null
  const suggestion = conflicts?.host === consoleId && conflicts.session === session ? conflicts : null
  const running = progress && !progress.done
  const gate = useMemo(() => problem ? { ok: false, reason: problem } :
    buildGate({ commands, checkedTargets:targets, check, host: consoleId }), [commands, targets, check, consoleId, problem])
  const ready = oscClient.matchesDestination(osc)
  const endpoint = consoleKey(oscClient.getStatus())
  const inventory = session.buildInventory
  const current = () => connectionKey(oscClient.getStatus()) === consoleId && oscClient.matchesDestination(osc)
  const clearCheck = () => {
    lastCheck.current = null
    setCheckState(null)
    setConfirmed(false)
    setPicker(null)
    setConflicts(null)
  }
  const change = patch => {
    clearCheck()
    setCheckError('')
    setProgress(null)
    if (patch) saveShow(patch)
  }
  const safeToReplace = () => {
    const output = getOutputState()
    const state = useStore.getState()
    return !state.beforeExample && !output.interrupted && !output.pending.length && output.mode !== 'armed' &&
      !stopRef.current && current() && state.session === session && oscClient.matchesDestination(state.osc)
  }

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
      if (error.conflicts) {
        setIndependent(false)
        setConflicts({...error.conflicts, session, host:consoleId})
      }
    } finally { release(); setChecking(false); setBusy(false) }
  }

  const readFor = async (expectedShow) => {
    if (!current()) return { success: false, error: 'Connection changed.' }
    const range = readRange(inventoryRange(targets, inventory))
    if (range.seqTo > 1200 && !expectedShow) range.seqTo = Math.min(9999, range.seqTo + 300)
    const result = await importShow({ ...range, timeoutMs:15000,
      sequenceDetails:targets.sequences.map(t=>t.no) })
    if (!result.success) return result
    if (!current() || !result.dump?.show?.trim?.() || (expectedShow && expectedShow !== result.dump.show)) {
      return { success: false, error: 'Console or show changed, or show name unavailable. Check again.' }
    }
    const problem = groupProblem(plan, session, result.dump)
    if (problem) return { success: false, error: problem }
    return result
  }

  const checkConsole = (selected = null) => exclusive(async () => {
    clearCheck()
    setChecking(true)
    setProgress(null)
    const result = await readFor()
    if (!result.success) { setCheckError(result.error); return }
    setInPreviewNow(Boolean(result.dump.preview))
    if (useStore.getState().session !== session) throw Error('Setup changed. Check Console again.')
    const refreshed = refreshAuraGroups(session, result.dump)
    if (!desk || desk.user!==result.dump.user || desk.profile!==result.dump.profile || desk.show!==result.dump.show) setIndependent(false)
    setDiscovery({host:consoleId,dump:result.dump})
    const storage = window.localStorage
    const freshPlan = refreshed.fixtureGroups.every((g,i) => g === session.fixtureGroups[i]) ? plan : buildRecipePlan(refreshed)
    const freshTargets = freshPlan === plan ? targets : verificationTargets(freshPlan)
    const reuse = !replace && freshPlan === plan && reusableReceipt(storage, endpoint, result.dump, generated, targets)
    const issue = recipeProblem(freshPlan)
    if (issue) throw Error(issue)
    if (selected && (reuse || !review || !safeToReplace() || review.show !== result.dump.show ||
        review.poolNo !== result.dump.poolNo || review.script !== scriptToText(freshPlan.script))) {
      throw Error('Show or plan changed. Check Console again.')
    }
    if (replace && !reuse && !selected) {
      const choices = replacementCandidates(storage, endpoint, result.dump, freshTargets)
      if (choices.length) {
        setIndependent(false)
        setPicker({ choices, session, host:consoleId, show:result.dump.show, poolNo:result.dump.poolNo, script:scriptToText(freshPlan.script) })
        return
      }
    }
    const allocated = selected ? allocateReviewed(refreshed, result.dump, selected) : allocateBuild(refreshed, result.dump, reuse)
    if (allocated.replacements?.length) {
      confirmReplacements(storage, endpoint, result.dump, allocated.targets, allocated.replacements)
      await reviewOnDesk(result.dump, allocated.replacements, true, safeToReplace)
    }
    if (!current() || useStore.getState().session !== session) throw Error('Setup changed. Check Console again.')
    const restored = refreshed.fixtureGroups.filter((g, i) => g !== session.fixtureGroups[i]).map(g => g.maGroupName)
    if (restored.length) {
      updateSession({ fixtureGroups: refreshed.fixtureGroups, builtAt: null, builtLibrary: null,
        show: { ...session.show, ...allocated.changes } })
    } else if (!reuse) saveShow(allocated.changes)
    const checked = { host: consoleId, key: targetsKey(allocated.targets),
      replacements:allocated.replacements || [], selectedCount:selected?.length || 0,
      session:useStore.getState().session, result: allocated.result, moves: allocated.moves, restored, dump: result.dump, reuse, history:buildHistory(window.localStorage,endpoint,result.dump.show) }
    lastCheck.current = checked
    setCheckState(checked)
  })

  const push = (list) => exclusive(async () => {
    let total = expanded
    const expected = check.dump.show
    if (check.session !== session || (replacing && (!confirmed || !safeToReplace()))) {
      throw Error('Review the current build before sending.')
    }
    const buildId = check.reuse?.id || crypto.randomUUID()
    if (!check.dump.user || !check.dump.profile) throw Error('Read the dedicated MA user and profile before programming.')
    if (!independent) throw Error('Confirm the dedicated programming station and separate user profile.')
    let remaining = 0
    const start = Date.now()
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
    const protect = createOnlyCommands(expected, buildId, check.dump)
    const run = (part, offset) => {
      if (!reserved && !stopRef.current && current()) {
        reserveSlots(window.localStorage, buildId, endpoint, expected, targets)
        reserved = true
      }
      return oscClient.runScript(part.map(protect), {
        intervalMs: fast ? 1 : 80,
        onProgress: (sent) => {
          if (Date.now() - lastUpdate < 100) return
          lastUpdate = Date.now()
          const completed = base + offset + sent
          const secondsLeft = Math.ceil((total-completed) * Math.max(80,(Date.now()-start)/completed) / 1000)
          setProgress({ sent: completed, total, done: false, part: partLabel, remaining, secondsLeft })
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
      if (firstRead && !replacing && result.success && targetSnapshot(result.dump, targets) !== targetSnapshot(check.dump, targets)) {
        return { success: false, error: 'An affected object changed. Check Console again.' }
      }
      if (replacing && (!safeToReplace() || !result.success || result.dump.poolNo !== check.dump.poolNo ||
          result.dump.user !== check.dump.user || result.dump.profile !== check.dump.profile)) {
        throw Error('Replacement stopped after clearing selected slots. Inspect the original show and check again.')
      }
      if (result.success && receipt) {
        const issues=inventoryProblems(receipt,endpoint,result.dump,checkpointTargets(targets,receipt.passed))
        if(issues.length) return {success:false,error:issues.join(' ')}
      }
      if(firstRead && !replacing && result.success && !result.dump.preview){
        if(result.dump.user!==check.dump.user || result.dump.profile!==check.dump.profile) throw Error('Programming user changed.')
        await beginRemovalJournal(expected,buildId,check.dump,targets.speedMasters,current)
      }
      firstRead = false
      return result
    }
    if (replacing) {
      const before = await readFor(expected)
      if (!before.success || !safeToReplace() || before.dump.poolNo !== check.dump.poolNo ||
          before.dump.user !== check.dump.user || before.dump.profile !== check.dump.profile ||
          targetSnapshot(before.dump, targets) !== targetSnapshot(check.dump, targets)) {
        throw Error('The show, programmer or selected objects changed. No replacements started.')
      }
      confirmReplacements(window.localStorage, endpoint, before.dump, targets, check.replacements)
      await beginRemovalJournal(expected, buildId, check.dump, targets.speedMasters, safeToReplace)
      try {
        await reviewOnDesk(before.dump, check.replacements, false, safeToReplace)
      } catch (error) {
        throw Error('Replacement interrupted. Some selected objects may have been removed. Inspect the console. ' + error.message)
      }
    }
    let receipt = check.reuse
    const result = await sendInParts(list, {
      readConsole, run, inPreview, checkedTargets:targets,
      guardedExit: async () => {
        if (!current() || changed || !(await send(guardedExit(buildId)))?.success) return false
        return await inPreview() === false
      },
      passed: check.reuse?.passed || [],
      pause: (ms) => new Promise(resolve => setTimeout(resolve, fast ? 0 : ms)),
      onPart: (i, n, sentSoFar, size, objects, count) => {
        base = sentSoFar
        remaining = objects
        total = count
        partLabel = `Part ${i+1} of ${n}`
      },
      onCheckpoint: async (dump, passed, complete) => {
        if (!current()) throw Error('Target changed. Check the original console.')
        receipt = captureInventory(buildId, endpoint, dump, checkpointTargets(targets,passed))
        Object.assign(receipt, {protectedScript:generated, passed, partial:!complete, at:Date.now()})
        recordReceipt(window.localStorage,receipt)
        await checkpointRemoval(receipt)
      },
    })
    setInPreviewNow(Boolean(result.preview))
    if (result.success && receipt && !receipt.partial && current()) {
      if (!reserved) await checkpointRemoval(receipt)
      updateSession({ builtAt: Date.now(), builtLibrary: show.library === 'compact' ? 'compact' : 'full', buildInventory:receipt })
    }
    if (replacing && !result.success) result.error = 'Selected objects were removed. Inspect the show before retrying. ' + (result.error || '')
    if (changed) result.error = 'Show changed. Stopped sending. Check Preview and EditRecipe on the original show.'
    setProgress({ sent: result.sent, total, done: true, error: result.error || (stopRef.current ? 'Stopped' : null), parts: result.parts })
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

  const exportFeedback = name => {
    const result = exportResults[name]
    if (!result) return null
    return result.error
      ? <p role="alert" style={{ color: 'var(--red)', overflowWrap: 'anywhere' }}>{result.error}</p>
      : <p role="status" style={{ overflowWrap: 'anywhere' }}>Saved both plugin files in {result.folder}</p>
  }

  const needsGroups = !session.fixtureGroups?.some(group => String(group.maGroupName ?? '').trim())
  const field = { flex: 1, minWidth: 140 }

  const pct = progress ? Math.round((progress.sent / Math.max(progress.total, 1)) * 100) : 0

  return (
    <div>
      {busy && <div role="status" className={styles.notice} style={{ position: 'sticky', top: 0, zIndex: 2, background: 'var(--bg, #16181f)' }}>
        {running ? `Sending ${progress.sent} of ${progress.total} · ${progress.part || 'Preflight'} · ${progress.remaining ?? targets.sequences.length + targets.matricks.length + targets.presets.length} objects awaiting verification · ~${progress.secondsLeft ?? seconds}s left ` : 'Waiting for console… '}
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
      <BuildDestinations {...{ show, plan, targets, change, draft, setDraft, replace, setReplace }} checked={gate.ok}/>
      {problem && <p role="alert" className={`${styles.notice} ${styles.bad}`}>
        {plan.script.length ? problem : plan.warnings.at(-1) || problem}
      </p>}
      {suggestion ? <ConflictList {...suggestion} replace={replace} change={change}/> :
        checkError && <p className={`${styles.notice} ${styles.bad}`} role="alert">{checkError}</p>}
      {review && <ReplacementPicker choices={review.choices} onReview={checkConsole} cancel={() => {
        change(null)
        setReplace(false)
      }}/>}
      {replacing > 0 && <section className={styles.card}>
        <h3>Replace {replacing} {replacing === 1 ? 'object' : 'objects'} · {check.dump.show} · Pool {check.dump.poolNo}</h3>
        <div className={styles.replacementList}>
          {check.replacements.map(r => <p key={r.key}>{r.type} {r.no} · {r.before} → {r.after}{r.cueCount ? ' (' + r.cueCount + ' cues)' : ''}</p>)}
        </div>
        {!!check.moves.length && <p>{check.moves.join(' · ')}</p>}
        <p className={`${styles.notice} ${styles.warn}`}>Back up the show first. Sending removes these objects before rebuilding them. If interrupted, the slots may be empty.</p>
        <label className={styles.checkboxLabel}>
          <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/>
          I reviewed {replacing === 1 ? 'this replacement' : 'these ' + replacing + ' replacements'}.
        </label>
        <button className={styles.btnSecondary} onClick={() => change(null)}>Cancel replacements</button>
      </section>}
      {gate.ok && replace && !check.reuse && !replacing && <p role="status" className={styles.notice}>
        No verified replacements in the final plan. Existing objects will stay in place.
      </p>}
      {gate.ok && check.selectedCount > replacing && <p className={styles.notice}>Kept {check.selectedCount - replacing} selected objects because their destinations moved.</p>}
      <div className={styles.card}>
        <div className={styles.row} style={{flexWrap:'wrap'}}>
          {['beat','move'].map(role => {
            const binding=show.masterBindings?.[role]
            const selected=show[role+'SpeedMaster']
            const options=desk?.speed || []
            const missing=binding && !options.some(m => m.no === selected && m.name === binding.name)
            return <label key={role} style={field}>Speed master · {role === 'beat' ? 'Beat' : 'Movement'}
              <select aria-label={'Speed master '+role} className={styles.input} value={binding ? selected : ''} onChange={event=>{
                const no=Number(event.target.value)
                const chosen=options.find(m => m.no === no)
                change({[role+'SpeedMaster']:no || selected,masterBindings:{...show.masterBindings,[role]:chosen ? {no,name:chosen.name} : null}})
              }}>
                <option value="">Automatic · free slot from {selected}</option>
                {missing && <option disabled value={selected}>{selected} · {binding.name} · {desk ? 'missing or renamed' : 'check again'}</option>}
                {options.filter(m => !missing || m.no !== selected).map(m => <option key={m.no} value={m.no}>{m.no} · {m.name} · {m.refs} reported links</option>)}
              </select>
            </label>
          })}
        </div>
        <p className={styles.hint} style={{marginBottom:12}}>
          {desk ? 'Check again after changing a master.' : 'Check Console to pick existing masters.'} When armed, Disco Pilot drives BPM on both masters and every linked object. Existing master names stay unchanged.
        </p>
        {gate.ok && desk && <label className={styles.checkboxLabel}><input type="checkbox" checked={independent} onChange={e=>setIndependent(e.target.checked)} />
          I confirmed a separate programming station, user {desk.user || '(unknown)'}, profile {desk.profile || '(unknown)'} and idle Preview programmer.
        </label>}

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            className={gate.ok ? styles.btnSecondary : styles.btnPrimary}
            disabled={checking || running || !ready || !commands.length}
            onClick={() => checkConsole()}
          >
            {checking ? 'Checking…' : 'Check Console'}
          </button>
          <button
            className={`${styles.btnPrimary} ${styles.btnLarge}`}
            disabled={running || !commands.length || !ready || !gate.ok || !independent || (replacing > 0 && !confirmed)}
            onClick={() => { if (!gate.ok) return
              push(commands) }}
          >
            {running ? `Sending ${progress.sent} of ${progress.total}${progress.part ? `, ${progress.part}` : ''}…` : replacing ? `Replace ${replacing} and send to ${osc.host}` : check?.reuse ? (check.reuse.partial ? 'Resume verified build' : 'Reuse verified build') : `Send to Console (${osc.host})`}
          </button>
          {!!commands.length && <span className={styles.hint}>~{Math.floor(seconds / 60)} min {seconds % 60} s + replies</span>}
          {!ready && (
            <button className={styles.btnSecondary} onClick={() => setWizardStep(0)}>Set Up Console</button>
          )}
        </div>
        {ready && gate.ok && !replacing && (
          <div className={`${styles.notice} ${styles.ok}`} style={{ marginTop: 12 }} role="status">
            {check.reuse ? `Verified ${check.reuse.passed.length} objects. ${check.reuse.partial ? 'Resume from checkpoint.' : 'No recipe writes needed.'}` : (check.moves?.length ? 'Free slots selected automatically. ' + check.moves.join(' · ') : 'Console checked: the numbers Build writes are free.')}
          </div>
        )}
        {(inPreviewNow || check?.dump?.preview) && !running && (
          <div className={`${styles.notice} ${styles.warn}`} style={{ marginTop: 12 }} role="alert">
            Console in Preview. Sending blocked.{' '}
            Review the active programmer on the dedicated station and leave Preview there.
          </div>
        )}
        {gate.ok && check?.restored?.length > 0 && (
          <p role="status" className={styles.notice}>Verified as moving-head wash · {check.restored.join(', ')}. Review the updated plan before sending.</p>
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

      <details className={styles.buildSecondary}>
        <summary>Show options · {show.library === 'compact' ? 'Compact' : 'Full'} · {show.stageProgram ? 'Saved stage map' : plan.groups.length + (plan.groups.length === 1 ? ' group' : ' groups')}</summary>
        <div className={styles.card}>
        <label className={styles.checkboxLabel} style={{ marginTop: 14 }}>
          <input type="checkbox" checked={show.buildPhasers} onChange={(e) => change({ buildPhasers: e.target.checked })} />
          Add movement and a dimmer pulse that follow the beat
        </label>
        {(stage || show.stageProgram) && (
          <section className={styles.notice}>
            <label className={styles.checkboxLabel}>
              <input type="checkbox" checked={Boolean(show.stageProgram)} disabled={!stage && !show.stageProgram}
                onChange={event => setStageProgram(event.target.checked ? stage : null)} />
              Build from the saved stage map
            </label>
            <p>Use the first picture and {plan.wada ? 'Wada song colours' : 'its palette'}. Keep artist key, audience and effects groups on the desk.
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
          <input type="radio" checked={show.library !== 'compact'} onChange={() => change({ library: 'full' })} />
          Full · 9 MAtricks patterns
        </label>
        <label className={styles.checkboxLabel}>
          <input type="radio" checked={show.library === 'compact'} onChange={() => change({ library: 'compact' })} />
          Compact · phase spread, unison, reverse spread and two wings
        </label>
        </div>
      </details>
      <details className={styles.buildSecondary}>
        <summary>Colour and position presets · {plan.wada ? 'Wada · ' : ''}{show.colorMode === 'rgb' ? 'Generate RGB' : 'Use my colours'}</summary>
        <div className={styles.card}>
        <div className={styles.label}>Colour presets</div>
        <div style={{ display: 'grid', gap: 6 }}>
          <label className={styles.checkboxLabel}>
            <input type="radio" checked={show.colorMode === 'rgb'} onChange={() => change({ colorMode: 'rgb' })} />
            Generate RGB presets for LED fixtures
          </label>
          <label className={styles.checkboxLabel}>
            <input type="radio" checked={show.colorMode === 'presets'} onChange={() => change({ colorMode: 'presets' })} />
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
                    onChange={(e) => change({ colorPresets: { ...show.colorPresets, [color.key]: e.target.value } })}
                  />
                </label>
              ))}
            </div>
          </>
        )}
          <label style={{display:'block',marginTop:12}}>Position presets for movers
            <input className={styles.input} placeholder="e.g. 2.1, 2.4, 2.7" value={show.positionPreset}
              onChange={e => change({positionPreset:e.target.value})}/>
          </label>
          {targets.presetRefs.length > 0 && <p className={styles.hint}>
            Recipes also reference your existing presets {targets.presetRefs.join(', ')}.
          </p>}
        </div>
      </details>
      {warnings.length > 0 && <details className={styles.buildSecondary}>
        <summary>Build notes ({warnings.length}) · {warnings[0].split(/\. /)[0].slice(0,82)}</summary>
        {warnings.map((warning,i) => <p key={i}>{warning}</p>)}
      </details>}
      <details className={styles.buildSecondary}>
        <summary>Recipe script and Lua export · {plan.script.filter(l=>l.type==='cmd').length.toLocaleString()} commands{problem || invalid ? ' · blocked' : ''}</summary>
        <div className={styles.card}>
          {!!commands.length && <p className={styles.hint} style={{marginBottom:10}}>
            {expanded.toLocaleString()} commands across {split.parts.length} parts · largest part {Math.max(0, ...split.parts.map(p=>p.commands.length))} commands ·
            {' '}estimated finish {new Date(Date.now() + seconds * 1000).toLocaleTimeString()} plus replies.
            {seconds > 180 && show.library !== 'compact' && ' Choose Compact for a shorter build.'}
          </p>}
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
          </div>
          {exportFeedback(BUILD_PLUGIN_FILE)}
          <p className={styles.hint}>
            Send and Lua export use the same recipes. Only the app can replace verified objects.
          </p>
        </div>
      </details>
      {check && <details className={styles.advanced}>
        <summary>{check.dump.show} · {endpoint} · {check.history.length} {check.history.length === 1 ? 'saved build' : 'saved builds'}</summary>
        {check.history.map(r => <div key={r.id}>{new Date(r.at).toLocaleString()} · {r.partial ? 'Partial' : 'Verified at build'} · {r.passed.length} objects · {r.id === check.reuse?.id ? 'Exact match' : 'Retained'}</div>)}
      </details>}

      <details className={styles.buildSecondary}>
        <summary>Console layout and plugin</summary>
      <LayoutInstaller {...{show, plan, exclusive, current, session, updateSession, endpoint, updateShow:change, layoutState, setLayoutState, stopRef, ready, running, exporting, exportPair, exportFeedback}} />
      </details>
      </>}
      <Uninstall session={session} />
      </fieldset>
    </div>
  )
}
