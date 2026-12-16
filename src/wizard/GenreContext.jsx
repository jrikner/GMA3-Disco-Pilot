import React from 'react'
import useStore from '../store/appState.js'
import { TONIGHT_CONTEXTS } from '../profiles/genreProfiles.js'
import styles from './Wizard.module.css'

export default function GenreContext() {
  const { session, updateSession } = useStore()
  const selected = session.tonightContexts || []

  const toggle = (id) => {
    const next = selected.includes(id)
      ? selected.filter(s => s !== id)
      : [...selected, id]
    updateSession({ tonightContexts: next })
  }

  return (
    <div>
      <h2 className={styles.stepTitle}>Genre priority</h2>

      <p className={styles.stepDesc}>Select the styles you expect to hear. These get more weight during automatic detection.</p>
      <div className={styles.genreGrid}>
        {TONIGHT_CONTEXTS.map((ctx) => {
          const isSelected = selected.includes(ctx.id)
          return (
            <button
              key={ctx.id}
              role="checkbox"
              aria-checked={isSelected}
              className={`${styles.option} ${isSelected ? styles.selected : ''}`}
              onClick={() => toggle(ctx.id)}
            >
              {ctx.label}
              <span className={styles.check} aria-hidden="true">{isSelected && '✓'}</span>
            </button>
          )
        })}
      </div>

      <p className={styles.hint} role="status" style={{ marginTop: 16 }}>
        {selected.length ? `${selected.length} of ${TONIGHT_CONTEXTS.length} styles selected` : 'All genres weighted equally.'}
      </p>
    </div>
  )
}
