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
  { label: 'Lights', component: FixtureGroupGrid },
  { label: 'Colours', component: ColorPreferences },
  { label: "Tonight's genres", component: GenreContext },
  { label: 'Build the show', component: BuildShow },
]

export default function SetupWizard() {
  const { wizardStep, setWizardStep, setScreen, session } = useStore()
  const step = Math.min(wizardStep, STEPS.length - 1)
  const Step = STEPS[step].component

  return (
    <div className={styles.wizard}>
      <aside className={styles.sidebar}>
        <div className={styles.sidebarTitle}>Setup</div>
        <nav aria-label="Setup steps">
          {STEPS.map((s, i) => (
            <button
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
          <div className={styles.column}><Step /></div>
        </div>

        <div className={styles.nav}>
          <button className={styles.btnSecondary} onClick={() => setScreen('home')}>Home</button>
          <div className={styles.navRight}>
            {step > 0 && (
              <button className={styles.btnSecondary} onClick={() => setWizardStep(step - 1)}>Back</button>
            )}
            {step < STEPS.length - 1 && session.builtAt && (
              <button className={styles.btnSecondary} onClick={() => setScreen('dashboard')}>Open Dashboard</button>
            )}
            {step < STEPS.length - 1 ? (
              <button className={styles.btnPrimary} onClick={() => setWizardStep(step + 1)}>Continue</button>
            ) : (
              <button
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
