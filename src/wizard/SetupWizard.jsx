import React from 'react'
import WorkspaceBar, { setupSteps } from '../WorkspaceBar.jsx'
import { getOutputState, onOutputChange } from '../engine/show.js'
import useStore from '../store/appState.js'
import ConsoleConnection from './ConsoleConnection.jsx'
import FixtureGroupGrid from './FixtureGroupGrid.jsx'
import ColorPreferences from './ColorPreferences.jsx'
import GenreContext from './GenreContext.jsx'
import BuildShow from './BuildShow.jsx'
import styles from './Wizard.module.css'

const STEPS = [ConsoleConnection, FixtureGroupGrid, ColorPreferences, GenreContext, BuildShow]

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
  const Step = STEPS[step]
  const last = step === STEPS.length - 1
  return (
    <WorkspaceBar step={step} busy={busy}>
      <div key={step} className={styles.stepContent}>
        <div className={styles.column}>
          <Step busy={busy} setBusy={setBusy} />
        </div>
      </div>
      <footer className={styles.nav}>
        <button disabled={busy} className={styles.btnSecondary}
          onClick={() => step === 0 ? setScreen('home') : setWizardStep(step - 1)}>Back</button>
        <div className={styles.navRight}>
          {(last || session.builtAt || session.name?.trim() || session.fixtureGroups.some(g => g.maGroupName)) && (
            <button disabled={busy} className={last && session.builtAt ? styles.btnPrimary : styles.btnSecondary}
              onClick={() => setScreen('dashboard')}>Open Dashboard</button>
          )}
          {!last && <button disabled={busy} className={styles.btnPrimary}
            onClick={() => setWizardStep(step + 1)}>Next: {setupSteps[step + 1]}</button>}
        </div>
      </footer>
    </WorkspaceBar>
  )
}
