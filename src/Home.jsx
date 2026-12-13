import React, { useEffect, useState } from 'react'
import useStore from './store/appState.js'

const button = {
  padding: '14px 32px', borderRadius: 10, fontSize: 15, fontWeight: 700, cursor: 'pointer', border: 'none',
}

export default function Home() {
  const { setScreen, setWizardStep, updateSession, resetSession, session } = useStore()
  const [savedProfiles, setSavedProfiles] = useState([])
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
    refresh()
  }

  return (
    <div
      style={{
        height: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        background: '#060608', color: '#e0e0e0', gap: 36, WebkitAppRegion: 'drag',
      }}
    >
      <div style={{ textAlign: 'center' }}>
        <h1 style={{ fontSize: 28, fontWeight: 800, color: '#fff', marginBottom: 8 }}>GMA3 Disco Pilot</h1>
        <p style={{ color: '#888', fontSize: 14 }}>Listens to the room and runs your grandMA3 looks to the music.</p>
      </div>

      <div style={{ display: 'flex', gap: 16, WebkitAppRegion: 'no-drag', flexWrap: 'wrap', justifyContent: 'center' }}>
        {hasSession && (
          <button style={{ ...button, background: '#6366f1', color: '#fff' }} onClick={() => setScreen('dashboard')}>
            Continue{session.name ? `: ${session.name}` : ''}
          </button>
        )}
        <button
          style={hasSession
            ? { ...button, background: '#12121a', color: '#ccc', border: '1px solid #2a2a3a' }
            : { ...button, background: '#6366f1', color: '#fff' }}
          onClick={() => {
            if (hasSession && !window.confirm('Start a new setup? The current one is replaced (save it first to keep it).')) return
            if (hasSession) resetSession()
            setWizardStep(0)
            setScreen('wizard')
          }}
        >
          New setup
        </button>
        {hasSession && (
          <button style={{ ...button, background: '#12121a', color: '#ccc', border: '1px solid #2a2a3a' }} onClick={() => setScreen('wizard')}>
            Edit setup
          </button>
        )}
      </div>

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', WebkitAppRegion: 'no-drag' }}>
        {hasSession && window.electronAPI?.profileSave && (
          <button style={{ ...button, padding: '8px 16px', fontSize: 12, background: 'none', color: '#888', border: '1px solid #2a2a3a' }} onClick={saveProfile}>
            Save setup as a profile
          </button>
        )}
        {savedProfiles.length > 0 && (
          <select
            value=""
            onChange={(e) => e.target.value && loadProfile(e.target.value)}
            style={{ padding: '8px 16px', background: '#12121a', color: '#aaa', border: '1px solid #2a2a3a', borderRadius: 10, fontSize: 12 }}
          >
            <option value="">Load a saved profile…</option>
            {savedProfiles.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        )}
      </div>
    </div>
  )
}
