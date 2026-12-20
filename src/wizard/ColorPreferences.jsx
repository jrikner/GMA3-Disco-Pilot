import React, { useState } from 'react'
import useStore from '../store/appState.js'
import WadaColours from './WadaColours.jsx'
import styles from './Wizard.module.css'

const PRESETS = [
  { label: 'Red',        h: 0,   s: 90, l: 50 },
  { label: 'Green',      h: 120, s: 80, l: 40 },
  { label: 'Blue',       h: 220, s: 90, l: 50 },
  { label: 'Yellow',     h: 55,  s: 90, l: 55 },
  { label: 'Magenta',    h: 300, s: 85, l: 50 },
  { label: 'Cyan',       h: 185, s: 85, l: 50 },
  { label: 'Warm White', h: 40,  s: 20, l: 80 },
  { label: 'Gold',       h: 45,  s: 80, l: 55 },
  { label: 'Purple',     h: 270, s: 70, l: 45 },
  { label: 'Teal',       h: 175, s: 70, l: 45 },
  { label: 'Pink',       h: 320, s: 75, l: 60 },
  { label: 'Orange',     h: 25,  s: 90, l: 55 },
]

const keyOf = colour => colour.label.trim().toLowerCase()

export default function ColorPreferences() {
  const { session, updateSession } = useStore()
  const [customHue, setCustomHue] = useState(200)
  const [customLabel, setCustomLabel] = useState('')
  const [colorNotice, setColorNotice] = useState('')

  const avoidColors = session.avoidColors || []
  const emphasizeColors = session.emphasizeColors || []

  const palette = new Map(PRESETS.map(c => [keyOf(c), c]))
  const preferences = new Map()
  for (const [value, colours] of [['avoid', avoidColors], ['prefer', emphasizeColors]]) {
    for (const colour of colours) {
      // A custom hue can replace a preset with the same name.
      palette.set(keyOf(colour), colour)
      preferences.set(keyOf(colour), value)
    }
  }

  function setPreference(colour, preference) {
    const other = item => keyOf(item) !== keyOf(colour)
    const next = { avoidColors: avoidColors.filter(other), emphasizeColors: emphasizeColors.filter(other) }
    if (preference === 'avoid') next.avoidColors.push(colour)
    if (preference === 'prefer') next.emphasizeColors.push(colour)
    updateSession(next)
    setColorNotice('')
  }

  function addCustom(preference) {
    const label = customLabel.trim()
    if (!label) return setColorNotice('Give the colour a name first.')
    const colour = { h: customHue, s: 80, l: 50, label }
    const previous = preferences.get(keyOf(colour))
    if (previous === preference) return setColorNotice(`“${label}” already has that setting. Choose another name.`)
    setPreference(colour, preference)
    setCustomLabel('')
    if (previous) setColorNotice(`Changed “${label}” to ${preference === 'avoid' ? 'Avoid' : 'Prefer'}.`)
  }

  return (
    <div>
      <h2 className={styles.stepTitle}>Colours</h2>
      <p className={styles.stepDesc}>Choose which colours to favour or avoid in genre palettes. Fixed looks keep their own colours.</p>
      <WadaColours/>
      <div className={styles.card}>
        <div className={styles.palette}>
          {Array.from(palette, ([key, colour]) => {
            const value = preferences.get(key) || 'default'
            return <label key={key} className={styles.preference}>
              <span className={styles.swatch} style={{ background: `hsl(${colour.h} ${colour.s}% ${colour.l}%)` }} />
              <span>{colour.label}</span>
              <select aria-label={'Preference for ' + colour.label} className={styles.input} data-value={value}
                value={value} onChange={event => setPreference(colour, event.target.value)}>
                <option value="default">{PRESETS.some(c => keyOf(c) === key) ? 'Default' : 'Remove'}</option>
                <option value="avoid">Avoid</option>
                <option value="prefer">Prefer</option>
              </select>
            </label>
          })}
        </div>
      </div>

      <div className={styles.card}>
        <div className={styles.label}>Custom colour</div>
        <div className={styles.row}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 36 }}>
            <input
              type="range" min={0} max={360}
              aria-label="Hue"
              value={customHue}
              onChange={e => setCustomHue(Number(e.target.value))}
              className={styles.hue}
            />
            <span className={styles.swatch} style={{ width: 20, height: 20, background: `hsl(${customHue}, 80%, 50%)` }} />
          </div>
          <div style={{ flex: 1 }}>
            <input
              className={styles.input}
              aria-label="Colour name"
              placeholder="Colour name"
              value={customLabel}
              onChange={e => setCustomLabel(e.target.value)}
            />
          </div>
          <button className={styles.btnSecondary} onClick={() => addCustom('avoid')}>Avoid</button>
          <button className={styles.btnSecondary} onClick={() => addCustom('prefer')}>Prefer</button>
        </div>
        {colorNotice && <p className={styles.hint} style={{ color: 'var(--orange)' }} role="status">{colorNotice}</p>}
      </div>
    </div>
  )
}
