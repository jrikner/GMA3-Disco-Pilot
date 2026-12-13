import React, { useEffect, useState } from 'react'
import useStore from './store/appState.js'
import styles from './wizard/Wizard.module.css'

export default function Home() {
  const { setScreen, setWizardStep, updateSession, resetSession, session } = useStore()
  const [savedProfiles, setSavedProfiles] = useState([])
  const [saved, setSaved] = useState(false)
  const hasSession = (session.fixtureGroups || []).some((g) => g.maGroupName)
    || Object.keys(session.actions || {}).length > 0

  const refresh = () => window.electronAPI?.profileList?.().then((r) => {
    if (r?.success) setSavedProfiles(r.profiles)
  })
  useEffect(() => { refresh() }, [])

  const loadProfile = async (name) => {
    const r = await window.electronAPI?.profileLoad({ name })
    if (r?.success && r.data?.session) {
      updateSession(r.data.session)
      setScreen('dashboard')
    }
  }

  const saveProfile = async () => {
    const name = (session.name || '').trim() || `session-${new Date().toISOString().slice(0, 10)}`
    await window.electronAPI?.profileSave?.({ name, data: { session } })
    setSaved(true)
    refresh()
  }

  const newSetup = () => {
    if (hasSession && !window.confirm('Start a new setup? The current one is replaced (save it first to keep it).')) return
    if (hasSession) resetSession()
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
                <button className={styles.btnSecondary} onClick={saveProfile} disabled={saved}>
                  {saved ? 'Saved' : 'Save Setup'}
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <button className={`${styles.btnPrimary} ${styles.btnLarge}`} style={{ minWidth: 240 }} onClick={newSetup}>
              Get Started
            </button>
            <p style={{ color: 'var(--label-2)', fontSize: 12 }}>
              Five short steps. You need grandMA3 (console or onPC) on the same network.
            </p>
          </>
        )}
      </div>

      {savedProfiles.length > 0 && (
        <select
          aria-label="Open a saved setup"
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
