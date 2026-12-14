import { clearRecording } from './dashboard/recorder.js'
import React, { useEffect, useState, useSyncExternalStore } from 'react'
import { forgetOutputTrust, getOutputState, onOutputChange, output } from './engine/show.js'
import useStore from './store/appState.js'
import { compareSetups } from './store/compareSetups.js'
import styles from './wizard/Wizard.module.css'

export default function Home() {
  const { setScreen, setWizardStep, replaceSession, resetSession, session, startExample } = useStore()
  const state = useSyncExternalStore(onOutputChange, getOutputState)
  const recovery = state.interrupted || state.pending.length > 0
  const [savedProfiles, setSavedProfiles] = useState([])
  const [title, rename] = useState(session.name || "Setup")
  const [saved, setSaved] = useState(false)
  const hasSession = Boolean(session.name?.trim()) || (session.fixtureGroups || []).some((g) => g.maGroupName)

  const [selected, select] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = () => window.electronAPI?.profileList?.().then((r) => {
    if (r?.success) setSavedProfiles(r.profiles)
  }).catch(e => setError(e.message))
  useEffect(() => { refresh() }, [])

  const loadProfile = async (name) => {
    setBusy(true)
    setError('')
    select(null)
    try {
      const r = await window.electronAPI.profileLoad({ name })
      if (!r?.success || !Array.isArray(r.data?.session?.fixtureGroups)) throw Error('Could not read this setup.')
      select({ name, session: r.data.session })
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  const clearTrust = () => { clearRecording(); forgetOutputTrust() }
  const saveProfile = async () => {
    const name = title.trim()
    const overwrite = savedProfiles.some(p => p.toLowerCase() === name.toLowerCase())
    if (!name || (overwrite && !window.confirm('Replace this saved setup?'))) return
    setBusy(true)
    setError('')
    try {
      const result = await window.electronAPI.profileSave({ name, overwrite, data: { session } })
      if (!result?.success) { refresh(); throw Error(result?.error || 'Setup was not saved.') }
      setSaved(true)
      select(null)
      refresh()
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  const newSetup = () => {
    if (hasSession && !window.confirm('Start a new setup? The current one is replaced (save it first to keep it).')) return
    clearTrust()
    resetSession()
    setWizardStep(0)
    setScreen('wizard')
  }

  return (
    <div
      style={{
        height: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        gap: 28, WebkitAppRegion: 'drag',
      }}
    >
      <div style={{ textAlign: 'center' }}>
        <h1 style={{ fontSize: 30, fontWeight: 700, letterSpacing: '-0.02em', marginBottom: 6 }}>Disco Pilot</h1>
        <p style={{ color: 'var(--label-2)', fontSize: 14 }}>
          Listens to the room and runs your grandMA3 lights to the music.
        </p>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, WebkitAppRegion: 'no-drag' }}>
        {hasSession ? (
          <>
            <button
              className={`${styles.btnPrimary} ${styles.btnLarge}`}
              style={{ minWidth: 240 }}
              onClick={() => setScreen('dashboard')}
            >
              Continue{session.name ? `: ${session.name}` : ''}
            </button>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className={styles.btnSecondary} onClick={() => setScreen('wizard')}>Edit Setup</button>
              <button className={styles.btnSecondary} onClick={newSetup}>New Setup</button>
              {window.electronAPI?.profileSave && (
                <><input aria-label="Setup filename" maxLength={80} value={title} onChange={e => { rename(e.target.value); setSaved(false) }}/>
                <button className={styles.btnSecondary} onClick={saveProfile} disabled={busy || !title.trim()}>
                  {saved ? 'Saved' : 'Save Setup'}
                </button></>
              )}
            </div>
          </>
        ) : (
          <>
            <button className={`${styles.btnPrimary} ${styles.btnLarge}`} style={{ minWidth: 240 }} onClick={newSetup}>
              Get Started
            </button>
            <p style={{ color: 'var(--label-2)', fontSize: 12 }}>
              For live output, set up fixture groups and verify grandMA3 on your network.
            </p>
          </>
        )}
        <button className={styles.btnSecondary} style={{ minWidth: 240 }}
          disabled={busy || recovery || state.listening || state.mode === 'armed'}
          onClick={() => {
            if (!output.rehearse()) return
            forgetOutputTrust()
            startExample()
          }}>
          Rehearse offline
        </button>
        <p style={{ color: 'var(--label-2)', fontSize: 12 }}>
          {recovery ? 'Check interrupted output on the original console before rehearsing.' :
            'Try a temporary Band example. No console needed. Changes are discarded.'}
        </p>
      </div>

      {error && <p role="alert" style={{ color: 'var(--red)' }}>{error}</p>}
      {selected && (
        <section style={{ width: 'min(640px, 85vw)', maxHeight: '42vh', overflow: 'auto', WebkitAppRegion: 'no-drag' }}>
          <h2>Compare with {selected.name}</h2>
          <table style={{ width: '100%', textAlign: 'left', marginBlock: 12 }}>
            <thead><tr><th>Changed</th><th>Current</th><th>Saved</th></tr></thead>
            <tbody>{compareSetups(session, selected.session).map(([field, a, b]) =>
              <tr key={field}><td>{field}</td><td>{a}</td><td>{b}</td></tr>)}</tbody>
          </table>
          <p>Opening replaces the current setup. The console address and audio input stay on this computer.</p>
          <button className={styles.btnPrimary} onClick={() => {
            clearTrust()
            replaceSession(selected.session)
            setScreen('dashboard')
          }}>Open in rehearsal</button>
          <button className={styles.btnSecondary} onClick={() => select(null)}>Cancel</button>
        </section>
      )}
      {savedProfiles.length > 0 && (
        <select
          disabled={busy} aria-label="Open a saved setup"
          value=""
          onChange={(e) => e.target.value && loadProfile(e.target.value)}
          className={styles.input}
          style={{ width: 240, WebkitAppRegion: 'no-drag' }}
        >
          <option value="">Open a saved setup…</option>
          {savedProfiles.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      )}
    </div>
  )
}
