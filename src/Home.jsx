import DanteInput from './dashboard/DanteInput.jsx'
import { DANTE_INPUT, channelLabel } from './audio/dante.js'
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { clearRecording } from './dashboard/recorder.js'
import { forgetOutputTrust, getOutputState, onOutputChange, output } from './engine/show.js'
import useStore from './store/appState.js'
import { wadaEnabled } from './ma3/colourPlan.js'
import { buildRecipePlan } from './ma3/showPlan.js'
import { programProblem } from './ma3/programGuard.js'
import { recipeProblem } from './ma3/recipePolicy.js'
import { protectDraft, previousDrafts } from './store/drafts.js'
import { readProfile } from './store/validateSetup.js'
import { compareSetups } from './store/compareSetups.js'
import styles from './wizard/Wizard.module.css'
import home from './Home.module.css'
import WorkspaceBar, { Icon } from './WorkspaceBar.jsx'

function SummaryRow({ label, value, open }) {
  return (
    <button className={home.summaryRow} onClick={open}>
      <span>{label}</span>
      <span>{value}</span>
      <Icon name="right" size={15} />
    </button>
  )
}

export default function Home() {
  const { setScreen, setWizardStep, replaceSession, resetSession, session, startExample, osc } = useStore()
  const state = useSyncExternalStore(onOutputChange, getOutputState)
  const recovery = state.interrupted || state.pending.length > 0
  const [path,setPath] = useState('')
  const [previous,setPrevious] = useState([])
  const {profileName} = useStore()
  const keepDraft=()=>{
    try {
      protectDraft(window.localStorage,session,profileName)
      setPrevious(previousDrafts(window.localStorage))
      return true
    } catch (e) { setError(e.message); return false }
  }
  const [savedProfiles, setSavedProfiles] = useState([])
  const [selected, select] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editDante, setEditDante] = useState(false)
  const route = useStore(s => s.audioDeviceId === DANTE_INPUT ? s.danteRoute : null)
  const compare = useRef(null)
  const groups = session.fixtureGroups.filter(g => String(g.maGroupName ?? '').trim())
  const hasSession = Boolean(session.name?.trim() || groups.length || session.builtAt ||
    session.tonightContexts?.length || session.avoidColors?.length || session.emphasizeColors?.length)
  const name = session.name?.trim() || 'Untitled show'
  const refresh = () => window.electronAPI?.profileList?.().then((r) => {
    if (r?.success) { setSavedProfiles(r.profiles); setPath(r.path || '') }
  }).catch(e => setError(e.message))
  useEffect(() => {
    refresh()
    try { setPrevious(previousDrafts(window.localStorage)) }
    catch (e) { setError('Cannot recover the previous draft. '+e.message) }
  }, [])
  useEffect(() => { if (selected) compare.current.showModal() }, [selected])

  const loadProfile = async (name) => {
    setBusy(true)
    setError('')
    try {
      const r = await window.electronAPI.profileLoad({ name })
      if (!r?.success) throw Error('Could not read this setup. Choose another copy. Your current show is unchanged.')
      if (session !== useStore.getState().session) throw Error('The active setup changed. Compare again.')
      select({ name, session: readProfile(r.data), before:session })
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }
  const clearTrust = () => { clearRecording(); forgetOutputTrust() }
  const edit = step => { setWizardStep(step); setScreen('wizard') }
  const newSetup = () => {
    if (!window.confirm('Replace the current setup? Save it first if you want to keep it.')) return
    if (!keepDraft()) return
    clearTrust()
    resetSession()
    edit(0)
  }
  const rehearsal = () => setScreen('dashboard')
  // A build date alone can belong to a previous group or preset selection.
  const built = useMemo(() => {
    if (!session.builtAt) return false
    const plan = buildRecipePlan(session.builtLibrary ? { ...session, show: { ...session.show, library: session.builtLibrary } } : session)
    return plan.groups.length > 0 && !recipeProblem(plan) && !programProblem(plan, session)
  }, [session])
  const next = recovery ? ['Check interrupted output on the original console before rehearsing.', 'Review Output', rehearsal]
    : !hasSession ? ['Set the grandMA3 address, then choose the fixture groups to control.', 'Set Up Console', () => edit(0)]
    : !groups.length ? ['Add a fixture group to start building this show.', 'Add Fixture Groups', () => edit(1)]
    : !built ? ['Review the show before sending it to grandMA3.', 'Review Build', () => edit(4)]
    : ['Playback starts offline. Verify the console before arming output.', 'Rehearse', rehearsal]
  const differences = selected && compareSetups(session, selected.session)
  const priority = session.tonightContexts?.length
  const avoid = session.avoidColors?.length || 0
  const prefer = session.emphasizeColors?.length || 0
  return (
    <WorkspaceBar busy={busy || !!selected} onSaved={refresh} canSave={hasSession && !recovery}
      actions={hasSession && !recovery && <button className={styles.btnSecondary} disabled={busy}
        onClick={newSetup}><Icon name="plus" size={14} />New Setup</button>}>
      <div className={styles.stepContent}>
        <div className={home.page}>
          <div className={home.heading}>
            <div>
              <h1>{hasSession ? name : 'Set up a show'}</h1>
              <p role={recovery ? 'alert' : undefined}>{next[0]}</p>
            </div>
            <button disabled={busy} className={styles.btnPrimary} aria-label={built && !recovery ? 'Rehearse ' + name : undefined}
              onClick={next[2]}>{next[1]}</button>
          </div>
          {error && <p role="alert" className={home.error}>{error}</p>}
          <h2>Application settings · this Mac</h2>
          <div className={home.group}>
            <SummaryRow label="Console address" value={osc.host ? osc.host + ':' + osc.port : 'Not set'} open={() => edit(0)} />
            {window.electronAPI?.danteInterfaces && !recovery && <SummaryRow label="Dante input"
              value={route ? (route.device || route.name || route.group) + ' · ' + channelLabel(route) : 'Choose device and channels'}
              open={()=>setEditDante(true)} />}
          </div>
          <p className={styles.hint}>Audio devices, monitoring and network preferences stay on this Mac.</p>
          <h2>Show settings · {profileName || 'Current draft'}</h2>
          <div className={home.group}>
            <SummaryRow label="Fixture groups" value={groups.length ? groups.map(g => g.maGroupName).join(', ') : 'None added'} open={() => edit(1)} />
            <SummaryRow label="Colour preferences" value={wadaEnabled(session.show) ? 'Wada' : avoid || prefer ? prefer + ' preferred, ' + avoid + ' avoided' : 'Default'} open={() => edit(2)} />
            <SummaryRow label="Genre priority" value={priority ? priority + ' selected' : 'All genres equal'} open={() => edit(3)} />
            <SummaryRow label="Last build" value={session.builtAt ? new Date(session.builtAt).toLocaleString() : 'Not built'} open={() => edit(4)} />
          </div>
          <p className={styles.hint}>Save Setup writes fixtures, routing, recipes, calibration and musical preferences to a named file.</p>
          <h2>Live controls · current run</h2>
          <p className={styles.hint}>Open the dashboard to adjust energy, overrides and temporary effects. Use Tools to keep a design in the show.</p>
          <h2>{built ? 'Example' : 'Offline rehearsal'}</h2>
          <div className={home.group}>
            {hasSession && !recovery && !built && <div className={home.row}>
              <div><strong>Current show</strong><p>Preview lighting with your audio input. Output stays disarmed.</p></div>
              <button className={styles.btnSecondary} onClick={rehearsal} disabled={busy}
                aria-label={'Rehearse ' + name}><Icon name="play" size={15} />Rehearse</button>
            </div>}
            <div className={home.row}>
              <div><strong>Band example</strong><p>Try a sample rig offline. Changes are discarded when you exit.</p></div>
              <button className={styles.btnSecondary} disabled={busy || recovery || state.listening || state.mode === 'armed'}
                onClick={() => {
                  if (!output.rehearse()) return
                  forgetOutputTrust()
                  startExample()
                }}>Try Band Example</button>
            </div>
          </div>
          {path && <p className={styles.hint} style={{overflowWrap:'anywhere'}}>Setup folder · {path}</p>}
          {previous.length > 0 && <div className={home.files}>
            <label htmlFor="previous-drafts">Previous drafts</label>
            <select id="previous-drafts" disabled={busy || recovery} aria-label="Open a previous draft" value=""
              onChange={e => e.target.value && select({...previous[e.target.value],before:session})} className={styles.input}>
              <option value="">Compare and open…</option>
              {previous.map((d,i) => <option key={i} value={i}>{d.name}{d.at ? ' · ' + new Date(d.at).toLocaleString() : ''}</option>)}
            </select>
          </div>}
          {savedProfiles.length > 0 && <div className={home.files}>
            <label htmlFor="saved-setups">Saved setups</label>
            <select id="saved-setups" disabled={busy || recovery} aria-label="Open a saved setup" value=""
              onChange={(e) => e.target.value && loadProfile(e.target.value)} className={styles.input}>
              <option value="">Compare and open…</option>
              {savedProfiles.map(p => <option key={p}>{p}</option>)}
            </select>
          </div>}
        </div>
      </div>
      {selected && (
        <dialog ref={compare} className={home.compare} aria-labelledby="compare-title" onClose={() => select(null)}>
          <h2 id="compare-title">Compare with {selected.name}</h2>
          {differences[0]?.[0] === 'No changes'
            ? <p>This setup matches the current one.</p>
            : <div className={home.tableWrap}>
            <table>
              <thead><tr><th>Changed</th><th>Current</th><th>Saved</th></tr></thead>
              <tbody>{differences.map(([field, a, b]) =>
                <tr key={field}><td>{field}</td><td>{a}</td><td>{b}</td></tr>)}</tbody>
            </table>
          </div>}
          <p>Opening keeps the current setup as a recoverable draft. The console address and audio input stay on this computer.</p>
          <div className={home.buttons}>
            <button className={styles.btnSecondary} onClick={() => compare.current.close()}>Cancel</button>
            <button className={styles.btnPrimary} onClick={() => {
              if (session !== selected.before || !keepDraft()) { compare.current.close(); return }
              clearTrust()
              replaceSession(selected.session, selected.draft ? null : selected.name)
              rehearsal()
            }}>Open in rehearsal</button>
          </div>
        </dialog>
      )}
      {editDante && <DanteInput close={()=>setEditDante(false)}/>}
    </WorkspaceBar>
  )
}
