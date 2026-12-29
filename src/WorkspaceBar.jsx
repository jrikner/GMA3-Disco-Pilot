import React from 'react'
import useStore, {getSaveStatus,onSaveStatus,retrySave} from './store/appState.js'
import SaveSetup from './SaveSetup.jsx'
import styles from './wizard/Wizard.module.css'

export const setupSteps = ['Console', 'Lights', 'Colours', "Tonight's genres", 'Build the show']

// Line icons share a 20 pt canvas. Text is always the control's accessible name.
const paths = {
  home: 'M3 8.5 10 2l7 6.5V17H12v-6H8v6H3Z',
  Console: 'M4 3h12q2 0 2 2v7q0 2-2 2H4q-2 0-2-2V5q0-2 2-2ZM10 14v3m-4 0h8M5.5 8v1m3-3v5m3-4v3m3-2v1',
  Lights: 'M4 4h12v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2ZM7 4V2h6v2M6 14l-2 3m6-3v4m4-4 2 3',
  Colours: 'M18 10a8 8 0 1 0-8 8c2 0 2-1.6 1.5-2.5C10 12.5 12 12 14 12h2q2 0 2-2ZM5 10h.3M7 6h.3m4-1h.3m3.3 3h.3',
  "Tonight's genres": 'M7 14V5l10-2v10M7 8l10-2M7 14a2.6 2.2 0 1 1-5.2 1 2.6 2.2 0 1 1 5.2-1Zm10-1a2.6 2.2 0 1 1-5.2 1 2.6 2.2 0 1 1 5.2-1Z',
  'Build the show': 'm10 2 8 4-8 4-8-4 8-4ZM2 10l8 4 8-4M2 14l8 4 8-4',
  right: 'm8 5 5 5-5 5',
  play: 'M5 3.5 16 10 5 16.5Z',
  down: 'm5 8 5 5 5-5',
  plus: 'M10 3v14M3 10h14',
  close: 'M5 5l10 10M5 15 15 5',
  check: 'm3 10 5 5 9-10',
  settings: 'M2 6h4m4 0h8M2 14h8m4 0h4M10 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM14 14a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
}

export function Icon({ name, size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>
}

/** Changes that did not reach the disk. Shown wherever a setup can be changed. */
export function SaveNotice({ className }) {
  const status=React.useSyncExternalStore(onSaveStatus,getSaveStatus)
  return status.error && <div role="alert" className={className}>
    {status.error} {!status.readOnly && <button className={styles.btnSecondary} onClick={retrySave}>Retry autosave</button>}
    {' '}Use Save Setup to save under a different name.
  </div>
}

export default function WorkspaceBar({ step, busy, children, actions, canSave = true, onSaved }) {
  const { session, setScreen, setWizardStep } = useStore()
  const atHome = step === undefined
  return (
    <div className={styles.wizard}>
      <aside className={styles.sidebar}>
        <div className={styles.dragStrip} />
        <nav aria-label="Show navigation">
          <button className={styles.stepItem} disabled={busy} aria-current={atHome ? 'page' : undefined}
            onClick={() => setScreen('home')}><Icon name="home" />Overview</button>
          <h2 className={styles.sidebarTitle}>Show setup</h2>
          {setupSteps.map((label, index) => (
            <button key={label} disabled={busy} className={styles.stepItem} aria-current={step === index ? 'page' : undefined}
              onClick={() => { setWizardStep(index); setScreen('wizard') }}>
              <Icon name={label} />{label}
            </button>
          ))}
        </nav>
        <div className={styles.brand}>Disco Pilot</div>
      </aside>
      <main className={styles.main}>
        <header className={styles.toolbar}>
          <strong>{atHome ? 'Overview' : session.name?.trim() || 'Untitled show'}</strong>
          {actions}
          {canSave && window.electronAPI?.profileSave && (
            <SaveSetup session={session} disabled={busy} onSaved={onSaved} />
          )}
        </header>
        <SaveNotice className={styles.notice}/>
        {children}
      </main>
    </div>
  )
}
