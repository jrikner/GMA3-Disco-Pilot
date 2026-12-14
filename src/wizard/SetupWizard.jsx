import React from 'react'
import { getOutputState, onOutputChange } from '../engine/show.js'
import useStore from '../store/appState.js'
import ConsoleConnection from './ConsoleConnection.jsx'
import FixtureGroupGrid from './FixtureGroupGrid.jsx'
import ColorPreferences from './ColorPreferences.jsx'
import GenreContext from './GenreContext.jsx'
import BuildShow from './BuildShow.jsx'
import styles from './Wizard.module.css'

const STEPS = [
  { label: 'Console', component: ConsoleConnection },
  { label: 'Lights', component: FixtureGroupGrid },
  { label: 'Colours', component: ColorPreferences },
  { label: "Tonight's genres", component: GenreContext },
  { label: 'Build the show', component: BuildShow },
]

export default function SetupWizard() {
  const { wizardStep, setWizardStep, setScreen, session } = useStore()
  const step = Math.min(wizardStep, STEPS.length - 1)
  const [busy, setBusy] = React.useState(false)
  const output = React.useSyncExternalStore(onOutputChange, getOutputState)
  if (output.interrupted || output.pending.length || output.mode === 'armed') {
    return (
      <main className={styles.main}>
        <div className={styles.dragStrip} />
        <div className={styles.stepContent}>
          <div className={styles.column}>
            <h2 className={styles.stepTitle}>Check console output before setup</h2>
            <p role="alert" className={styles.stepDesc}>
              {output.mode === 'armed' ? 'Disarm output on the dashboard before editing this setup.' :
                'Output was interrupted or commands are still pending. Check the original console and confirm recovery on the dashboard.'}
            </p>
            <button className={styles.btnPrimary} disabled={busy} onClick={() => setScreen('dashboard')}>Open Dashboard</button>
          </div>
        </div>
      </main>
    )
  }
  const Step = STEPS[step].component

  return (
    <div className={styles.wizard}>
      <aside className={styles.sidebar}>
        <div className={styles.sidebarTitle}>Setup</div>
        <nav aria-label="Setup steps">
          {STEPS.map((s, i) => (
            <button disabled={busy}
              key={s.label}
              className={`${styles.stepItem} ${i === step ? styles.active : ''}`}
              aria-current={i === step ? 'step' : undefined}
              onClick={() => setWizardStep(i)}
            >
              <span className={`${styles.stepNum} ${i < step ? styles.done : ''}`} aria-hidden="true">
                {i < step ? '✓' : i + 1}
              </span>
              {s.label}
            </button>
          ))}
        </nav>
      </aside>

      <main className={styles.main}>
        <div className={styles.dragStrip} />
        <div className={styles.stepContent}>
          <div className={styles.column}><Step busy={busy} setBusy={setBusy} /></div>
        </div>

        <div className={styles.nav}>
          <button disabled={busy} className={styles.btnSecondary} onClick={() => setScreen('home')}>Home</button>
          <div className={styles.navRight}>
            {step > 0 && (
              <button disabled={busy} className={styles.btnSecondary} onClick={() => setWizardStep(step - 1)}>Back</button>
            )}
            {step < STEPS.length - 1 && session.builtAt && (
              <button disabled={busy} className={styles.btnSecondary} onClick={() => setScreen('dashboard')}>Open Dashboard</button>
            )}
            {step < STEPS.length - 1 ? (
              <button disabled={busy} className={styles.btnPrimary} onClick={() => setWizardStep(step + 1)}>Continue</button>
            ) : (
              <button disabled={busy}
                className={session.builtAt ? styles.btnPrimary : styles.btnSecondary}
                onClick={() => setScreen('dashboard')}
              >
                Open Dashboard
              </button>
            )}
          </div>
        </div>
      </main>
    </div>
  )
}
