import React from 'react'
import useStore from '../store/appState.js'
import ConsoleConnection from './ConsoleConnection.jsx'
import FixtureGroupGrid from './FixtureGroupGrid.jsx'
import ColorPreferences from './ColorPreferences.jsx'
import GenreContext from './GenreContext.jsx'
import BuildShow from './BuildShow.jsx'
import styles from './Wizard.module.css'

const STEPS = [
  { label: 'Console', component: ConsoleConnection },
  { label: 'Fixture groups', component: FixtureGroupGrid },
  { label: 'Colour preferences', component: ColorPreferences },
  { label: "Tonight's genres", component: GenreContext },
  { label: 'Build the show', component: BuildShow },
]

export default function SetupWizard() {
  const { wizardStep, setWizardStep, setScreen } = useStore()
  const step = Math.min(wizardStep, STEPS.length - 1)
  const Step = STEPS[step].component

  return (
    <div className={styles.wizard}>
      <div className={styles.header}>
        <h1>GMA3 Disco Pilot — Setup</h1>
        <div className={styles.stepIndicator}>
          {STEPS.map((s, i) => (
            <button
              key={s.label}
              className={`${styles.stepDot} ${i === step ? styles.active : ''} ${i < step ? styles.done : ''}`}
              title={s.label}
              aria-label={`Step ${i + 1}: ${s.label}`}
              onClick={() => setWizardStep(i)}
              style={{ border: 'none', padding: 0, cursor: 'pointer' }}
            />
          ))}
        </div>
        <div className={styles.stepLabel}>Step {step + 1} / {STEPS.length} — {STEPS[step].label}</div>
      </div>

      <div className={styles.stepContent}>
        <Step />
      </div>

      <div className={styles.nav}>
        <button className={styles.btnSecondary} onClick={() => setScreen('home')}>Home</button>
        <div className={styles.navRight}>
          {step > 0 && (
            <button className={styles.btnSecondary} onClick={() => setWizardStep(step - 1)}>← Back</button>
          )}
          <button className={styles.btnSecondary} onClick={() => setScreen('dashboard')}>Dashboard</button>
          {step < STEPS.length - 1 && (
            <button className={styles.btnPrimary} onClick={() => setWizardStep(step + 1)}>Next →</button>
          )}
        </div>
      </div>
    </div>
  )
}
