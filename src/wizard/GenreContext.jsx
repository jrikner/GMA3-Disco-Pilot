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
      <h2 className={styles.stepTitle}>What's playing tonight?</h2>
      <p className={styles.stepDesc}>
        Pick the styles you expect. Disco Pilot leans towards them when it listens, so it
        recognises the music faster. You can change this during the show.
      </p>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 8 }}>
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
              {isSelected && <span className={styles.check} aria-hidden="true">✓</span>}
            </button>
          )
        })}
      </div>

      {selected.length === 0 && (
        <p className={styles.hint} style={{ marginTop: 16 }}>
          Nothing selected: all styles are treated equally. That works, just a little slower.
        </p>
      )}
    </div>
  )
}
