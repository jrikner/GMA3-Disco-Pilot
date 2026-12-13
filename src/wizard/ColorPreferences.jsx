import React, { useState } from 'react'
import useStore from '../store/appState.js'
import styles from './Wizard.module.css'

const PRESET_AVOID = [
  { label: 'Red',        h: 0,   s: 90, l: 50 },
  { label: 'Green',      h: 120, s: 80, l: 40 },
  { label: 'Blue',       h: 220, s: 90, l: 50 },
  { label: 'Yellow',     h: 55,  s: 90, l: 55 },
  { label: 'Magenta',    h: 300, s: 85, l: 50 },
  { label: 'Cyan',       h: 185, s: 85, l: 50 },
]

const PRESET_EMPHASIZE = [
  { label: 'Warm White', h: 40,  s: 20, l: 80 },
  { label: 'Gold',       h: 45,  s: 80, l: 55 },
  { label: 'Purple',     h: 270, s: 70, l: 45 },
  { label: 'Teal',       h: 175, s: 70, l: 45 },
  { label: 'Pink',       h: 320, s: 75, l: 60 },
  { label: 'Orange',     h: 25,  s: 90, l: 55 },
]

function ColorSwatch({ color, onRemove }) {
  const { h, s, l, label } = color
  return (
    <div className={styles.tag}>
      <span className={styles.swatch} style={{ background: `hsl(${h}, ${s}%, ${l}%)` }} />
      {label}
      {onRemove && <button aria-label={`Remove ${label}`} onClick={onRemove}>✕</button>}
    </div>
  )
}

function Presets({ presets, chosen, onAdd }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
      {presets.map((c) => (
        <button
          key={c.label}
          className={`${styles.chip} ${chosen.find((a) => a.label === c.label) ? styles.selected : ''}`}
          onClick={() => onAdd(c)}
        >
          <span className={styles.swatch} style={{ background: `hsl(${c.h},${c.s}%,${c.l}%)` }} />
          {c.label}
        </button>
      ))}
    </div>
  )
}

export default function ColorPreferences() {
  const { session, updateSession } = useStore()
  const [customHue, setCustomHue] = useState(200)
  const [customLabel, setCustomLabel] = useState('')
  const [colorNotice, setColorNotice] = useState('')

  const avoidColors = session.avoidColors || []
  const emphasizeColors = session.emphasizeColors || []

  const addColorToTarget = ({ target, color }) => {
    const trimmedLabel = color.label.trim()
    if (!trimmedLabel) {
      setColorNotice('Give the colour a name first.')
      return false
    }

    const normalizedLabel = trimmedLabel.toLowerCase()
    const nextColor = { h: color.h, s: color.s, l: color.l, label: trimmedLabel }
    const isAvoidTarget = target === 'avoid'
    const targetList = isAvoidTarget ? avoidColors : emphasizeColors
    const otherList = isAvoidTarget ? emphasizeColors : avoidColors

    if (targetList.some(c => c.label.toLowerCase() === normalizedLabel)) {
      setColorNotice(`"${trimmedLabel}" is already in ${isAvoidTarget ? 'Never use' : 'Use more of'}.`)
      return false
    }

    const conflictInOther = otherList.some(c => c.label.toLowerCase() === normalizedLabel)
    if (conflictInOther) {
      setColorNotice(`Moved "${trimmedLabel}" from ${isAvoidTarget ? 'Use more of' : 'Never use'} to ${isAvoidTarget ? 'Never use' : 'Use more of'}.`)
      updateSession({
        avoidColors: isAvoidTarget
          ? [...avoidColors, nextColor]
          : avoidColors.filter(c => c.label.toLowerCase() !== normalizedLabel),
        emphasizeColors: isAvoidTarget
          ? emphasizeColors.filter(c => c.label.toLowerCase() !== normalizedLabel)
          : [...emphasizeColors, nextColor],
      })
      return true
    }

    setColorNotice('')
    updateSession({
      [isAvoidTarget ? 'avoidColors' : 'emphasizeColors']: [...targetList, nextColor],
    })
    return true
  }

  const createCustomColor = () => ({ h: customHue, s: 80, l: 50, label: customLabel })

  const addAvoid = (color) => addColorToTarget({ target: 'avoid', color })

  const removeAvoid = (label) => {
    updateSession({ avoidColors: avoidColors.filter(c => c.label !== label) })
  }

  const addEmphasize = (color) => addColorToTarget({ target: 'emphasize', color })

  const removeEmphasize = (label) => {
    updateSession({ emphasizeColors: emphasizeColors.filter(c => c.label !== label) })
  }

  const addCustomColorToAvoid = () => {
    if (addAvoid(createCustomColor())) setCustomLabel('')
  }

  const addCustomColorToEmphasize = () => {
    if (addEmphasize(createCustomColor())) setCustomLabel('')
  }

  return (
    <div>
      <h2 className={styles.stepTitle}>Colours</h2>
      <p className={styles.stepDesc}>
        Optional. Keep certain colours out of tonight's looks, or favour a brand or theme colour.
      </p>

      <div className={styles.card}>
        <div className={styles.label}>Never use</div>
        <Presets presets={PRESET_AVOID} chosen={avoidColors} onAdd={addAvoid} />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {avoidColors.map(c => (
            <ColorSwatch key={c.label} color={c} onRemove={() => removeAvoid(c.label)} />
          ))}
        </div>
      </div>

      <div className={styles.card}>
        <div className={styles.label}>Use more of</div>
        <Presets presets={PRESET_EMPHASIZE} chosen={emphasizeColors} onAdd={addEmphasize} />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {emphasizeColors.map(c => (
            <ColorSwatch key={c.label} color={c} onRemove={() => removeEmphasize(c.label)} />
          ))}
        </div>
      </div>

      <div className={styles.card}>
        <div className={styles.label}>Your own colour</div>
        <div className={styles.row}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 28 }}>
            <input
              type="range" min={0} max={360}
              aria-label="Hue"
              value={customHue}
              onChange={e => setCustomHue(Number(e.target.value))}
              style={{ width: 160, accentColor: `hsl(${customHue}, 80%, 50%)` }}
            />
            <span className={styles.swatch} style={{ width: 20, height: 20, background: `hsl(${customHue}, 80%, 50%)` }} />
          </div>
          <div style={{ flex: 1 }}>
            <input
              className={styles.input}
              aria-label="Colour name"
              placeholder="Name, e.g. Company blue"
              value={customLabel}
              onChange={e => setCustomLabel(e.target.value)}
            />
          </div>
          <button className={styles.btnSecondary} onClick={addCustomColorToAvoid}>Never Use</button>
          <button className={styles.btnSecondary} onClick={addCustomColorToEmphasize}>Use More</button>
        </div>
        {colorNotice && <p className={styles.hint} style={{ color: 'var(--orange)' }} role="status">{colorNotice}</p>}
      </div>
    </div>
  )
}
