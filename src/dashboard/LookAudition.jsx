import { programGroups } from '../engine/composition.js'
import React, { useId, useState } from 'react'
import { BEAM_POOL, COLOUR_POOL, DIMMER_POOL, MOVEMENT_POOL } from '../engine/looks.js'
import { colourEntryColors, colourIndex, positionList } from '../ma3/showPlan.js'
import styles from './LookAudition.module.css'

const defaults = [
  { colour: 'magenta-cyan', movement: 'circle', dimmer: 'pulse', beam: 'tight', position: 'fan' },
  { colour: 'warm-split', movement: 'figure8', dimmer: 'bar-accent', beam: 'prism', position: 'cross' },
]
const positions = [
  { id: 'fan', label: 'Fan out' }, { id: 'parallel', label: 'Parallel' }, { id: 'cross', label: 'Cross' },
]
const pools = { colour: COLOUR_POOL, position: positions, movement: MOVEMENT_POOL, beam: BEAM_POOL, dimmer: DIMMER_POOL }

// Read the pool's keyframes at a manually chosen phase. Two-step phasers
// use cosine interpolation so a quarter-cycle offset traces a circle.
function sample(entry, key, phase) {
  const steps = entry.steps
  const p = ((phase + (entry.phase?.[key] ?? 0) / 360) % 1) * steps.length
  const i = Math.floor(p)
  const from = steps[i][key] ?? 0
  const to = steps[(i + 1) % steps.length][key] ?? 0
  return from + (to - from) * (1 - Math.cos((p - i) * Math.PI)) / 2
}

export function Stage({ layers, session, phase, size = 100, depth = 100, dimmerPhase = phase }) {
  const uid = useId().replaceAll(':', '')
  const { colour, position, movement, beam, dimmer } = layers
  const palette = colour ? colourEntryColors(colour, session) : [{ h: 220, s: 10, l: 90 }]
  const zoom = beam?.steps ? sample(beam, 'Zoom', phase) : beam?.values.Zoom ?? 25
  const width = (6 + zoom * 0.48) * Math.sqrt((beam?.values.Iris ?? 100) / 100)
  const prism = beam?.values.Prism1 ? [-12, 0, 12] : [0]
  const gobo = beam?.values.Gobo1?.set
  const wash = beam?.values.Frost1
  const count = 8
  return (
    <svg viewBox="0 0 360 178" className={styles.stage} role="img" aria-label="Eight virtual lights at the selected cycle position">
      <defs>
        <linearGradient id={uid + 'fade'} x2="0" y2="1">
          <stop stopColor="white" stopOpacity=".95" /><stop offset="1" stopColor="white" stopOpacity=".15" />
        </linearGradient>
        <mask id={uid + 'haze'}><rect width="360" height="178" fill={`url(#${uid}fade)`} /></mask>
        <filter id={uid + 'blur'}><feGaussianBlur stdDeviation="3" /></filter>
      </defs>
      <path d="M22 16H338 M0 126H360 M0 151H360 M70 126L18 178 M128 126L98 178 M180 126V178 M232 126L262 178 M290 126L342 178"
        fill="none" stroke="#262c3b" />
      {Array.from({ length: count }, (_, i) => {
        const { h, s, l } = palette[colourIndex(colour?.layout, i, count, palette.length)]
        const tint = `hsl(${h}, ${s}%, ${l}%)`
        const x = 54 + i * 36
        const base = 180 + (x - 180) * ({ fan: 1.15, parallel: 1, cross: -0.75 }[position?.id] ?? 0.7)
        const p = phase + i / count
        const intensity = dimmer ? 1 - 0.82 * depth / 100 * (1 - sample(dimmer, 'Dimmer', dimmerPhase + i / count) / 100) : 1
        const endX = movement ? base + sample(movement, 'Pan', p) * size / 100 : base
        const endY = movement ? 145 + sample(movement, 'Tilt', p) * size / 100 : 145
        return (
          <g key={i} fill={tint}>
            <rect x={x - 7} y="12" width="14" height="10" rx="3" fill="#404658" />
            <g opacity={intensity}>
              <rect x={x - 5} y="20" width="10" height="3" rx="1.5" />
              {prism.map(offset => (
                <g key={offset} filter={wash ? `url(#${uid}blur)` : undefined}>
                  <path d={`M${x - 4} 23h8L${endX + offset + width} ${endY}h${-2 * width}Z`}
                    mask={`url(#${uid}haze)`} opacity={prism.length > 1 ? 0.48 : 0.85} />
                  <ellipse cx={endX + offset} cy={endY} rx={width} ry={width / 4}
                    fillOpacity={gobo ? 0.2 : 0.7} stroke={tint} strokeWidth={gobo ? 2 : 0.5}
                    strokeDasharray={gobo ? (gobo === 2 ? '3 3' : '6 2') : undefined} />
                </g>
              ))}
            </g>
          </g>
        )
      })}
    </svg>
  )
}

function Look({ name, choice, change, session, phase }) {
  const layers = Object.fromEntries(Object.entries(pools).map(([key, pool]) => [
    key, choice.muted?.[key] ? null : pool.find(entry => entry.id === choice[key]),
  ]))
  return (
    <section className={styles.look} aria-label={`Look ${name}`}>
      <header>
        <strong>Look {name}</strong>
        <span>{layers.dimmer ? `${layers.dimmer.measure} beat${layers.dimmer.measure === 1 ? '' : 's'} per dimmer cycle` : 'Steady intensity'}</span>
      </header>
      <Stage layers={layers} session={session} phase={phase} />
      <p>Creative study · {layers.position?.label || 'position muted'}. Saved aim references, independent of this sketch</p>
      {programGroups(session).groups.map(g=><p key={g.maGroupName}>{g.maGroupName} · {(g.attributes?.pt && (session.show?.groupPositions?.[g.maGroupName] ?? session.show?.positionPreset)) || 'no aim'}</p>)}
      {Object.entries(pools).map(([key, pool]) => (
        <div key={key} className={styles.row}>
          <label>
            <input type="checkbox" checked={!choice.muted?.[key]} aria-label={`Enable ${key} for look ${name}`}
              onChange={event => change({ ...choice, muted: { ...choice.muted, [key]: !event.target.checked } })} />
            {key}
          </label>
          <select aria-label={`Look ${name} ${key}`} disabled={choice.muted?.[key]} value={choice[key]}
            onChange={event => change({ ...choice, [key]: event.target.value })}>
            {pool.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
          </select>
        </div>
      ))}
    </section>
  )
}

export default function LookAudition({ session = {}, armed }) {
  const [looks, setLooks] = useState(defaults)
  const [phase, setPhase] = useState(20)
  const presets = positionList(session.show?.positionPreset)
  return (
    <div className={styles.audition}>
      <div className={styles.tools}>
        <strong style={armed ? {color:'#ffce62'} : undefined}>{armed ? 'Audition only · live output continues' : 'Offline preview'}</strong>
        <button type="button" onClick={() => setLooks([looks[0], looks[0]])}>Copy A to B</button>
        <button type="button" onClick={() => { setLooks(defaults); setPhase(20) }}>Reset both</button>
      </div>
      <div className={styles.pair}>
        {looks.map((choice, i) => (
          <Look key={i} name={i ? 'B' : 'A'} session={session} phase={phase / 100} choice={choice}
            change={next => setLooks(looks.map((old, j) => i === j ? next : old))} />
        ))}
      </div>
      <label className={styles.scrub}>
        Cycle position
        <input type="range" min="0" max="100" value={phase} onChange={event => setPhase(Number(event.target.value))} />
        <output>{phase}%</output>
      </label>
      <p>Drag to inspect both looks at the same point in each effect cycle. Positions and beam shapes are illustrative.
        {presets.length > 0 && ` The console holds the coordinates for ${presets.join(', ')}.`} Changes stay in this preview.</p>
    </div>
  )
}
