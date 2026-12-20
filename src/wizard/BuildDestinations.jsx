import React, { useState } from 'react'
import { MATRICKS_POOL } from '../engine/looks.js'
import styles from './Wizard.module.css'

const poolNames = { 1:'Dimmer', 2:'Position', 4:'Colour', 21:'All' }

function ranges(numbers, prefix = '') {
  const groups = []
  for (const n of [...numbers].sort((a,b) => a - b)) {
    const last = groups.at(-1)
    if (last && last.to + 1 === n) last.to = n
    else groups.push({ from:n, to:n })
  }
  return groups.map(({from,to}) => prefix + from + (from === to ? '' : '–' + to)).join(', ')
}

export default function BuildDestinations({ show, plan, targets, change, draft, setDraft, replace, setReplace, checked }) {
  const manual = show.sequenceMode === 'manual'
  const manualMatricks = show.matricksMode === 'manual'
  const manualPresets = show.presetMode === 'manual'
  const hasManual = manual || manualMatricks || manualPresets
  const sequences = plan.slots.map(s => plan.sequences[s.key]).filter(Boolean)
  const patterns = Object.values(plan.matricks)
  const presetNumbers = Object.fromEntries(plan.presets.map(({id,ref})=>[id, Number(ref.split('.')[1])]))
  const pools = {}
  for (const {ref} of plan.presets) {
    const [pool, n] = ref.split('.').map(Number)
    pools[pool] ??= []
    pools[pool].push(n)
  }
  const starts = show.presetStarts || {}
  const activeNumbers = Object.fromEntries(plan.slots
    .filter(({key}) => plan.sequences[key] > 0 && plan.sequences[key] <= 9999)
    .map(({key}) => [key,plan.sequences[key]]))
  function modePicker(kind, label, active, values) {
    const savedKey = {sequence:'manualSequences',matricks:'manualMatricks',preset:'manualPresets'}[kind]
    function switchMode(mode) {
      if ((mode === 'manual') === active) return
      // An unfinished entry in a hidden field must not block other pools.
      setDraft(Object.fromEntries(Object.entries(draft).filter(([k]) => !k.startsWith(kind + '.'))))
      const patch = { [kind + 'Mode']:mode }
      if (mode === 'manual' && !show[savedKey]) {
        patch[savedKey] = Object.fromEntries(Object.entries(values)
          .filter(([,n])=>Number.isSafeInteger(n) && n > 0 && n <= 9999))
      }
      change(patch)
    }
    return <div className={styles.sequenceMode} role="group" aria-label={(kind === 'sequence' ? 'Sequence' : label) + ' numbering'}>
      <span>{label}</span>
      {['Auto','Manual'].map(name=><button type="button" key={name}
        aria-label={kind === 'sequence' ? name : name + ' ' + label}
        aria-pressed={name === 'Manual' ? active : !active} onClick={() => switchMode(name.toLowerCase())}>{name}</button>)}
    </div>
  }
  function edit(key, raw, patch) {
    const next = { ...draft }
    const good = /^[1-9]\d{0,3}$/.test(raw)
    if (good) delete next[key]
    else next[key] = raw
    setDraft(next)
    change(good ? patch(Number(raw)) : null)
  }
  function numberField(key, label, value, numbers, patch, prefix = '') {
    const invalid = draft[key] !== undefined
    return <label className={styles.destination} key={key}>
      <span>{label}</span>
      <input className={styles.input} type="text" inputMode="numeric" aria-label={'First ' + label.toLowerCase()}
        value={draft[key] ?? value} aria-invalid={invalid} onChange={event => edit(key, event.target.value, patch)}/>
      <small title={ranges(numbers, prefix)}>{invalid ? 'Enter 1–9999' : ranges(numbers, prefix) || 'Unused'}</small>
    </label>
  }
  return <section className={styles.card} aria-label="Planned console objects">
    <div className={styles.destinationHeader}>
      <h3>Where to store</h3>
      {!(manual && (manualMatricks || !patterns.length) && (manualPresets || !plan.presets.length)) &&
      <select className={styles.input} aria-label="Occupied slots" value={show.exactSlots ? 'exact' : 'auto'}
        onChange={e => change({exactSlots:e.target.value === 'exact'})}>
        <option value="auto">{hasManual ? 'Auto pools · Find free slots' : 'Find free slots'}</option>
        <option value="exact">{hasManual ? 'Auto pools · Exact numbers' : 'Use exact numbers'}</option>
      </select>}
    </div>
    <div className={styles.numberModes}>
      {modePicker('sequence','Sequences',manual,activeNumbers)}
      {!!patterns.length && modePicker('matricks','MAtricks',manualMatricks,plan.matricks)}
      {!!plan.presets.length && modePicker('preset','Presets',manualPresets,presetNumbers)}
    </div>
    <p className={styles.hint}>{checked ? 'Checked destinations' : hasManual
      ? 'Manual numbers stay fixed. Choose 1–9999, unique within each pool.'
      : 'Choose the first number in each pool. ' + (show.exactSlots
        ? 'Stop if a number is taken.' : 'Skip occupied numbers when checking the console.')}</p>
    {manual && <div className={styles.manualSequences}>
      {plan.slots.map(({key,label}) => {
        const name = label.replace(/^DP /,'')
        const field = 'sequence.' + key
        const no = plan.sequences[key]
        const conflict = plan.slots.some(s => s.key !== key && plan.sequences[s.key] === no)
        return <label key={key}>{name}
          <input type="text" inputMode="numeric" className={styles.input} aria-label={name + ' sequence'}
            value={draft[field] ?? no} aria-invalid={draft[field] !== undefined || conflict || no > 9999}
            onChange={event => edit(field, event.target.value, number => ({
              manualSequences:{ ...show.manualSequences, ...activeNumbers, [key]:number },
            }))}/>
        </label>
      })}
    </div>}
    <div className={styles.destinations}>
      {!manual && numberField('sequence.start', 'Sequence', show.seqStart, sequences, seqStart => ({
        seqStart, sequenceSlots:{},
        ...(manualMatricks ? {matricksStart:show.matricksStart ?? show.seqStart} : {matricksSlots:{...show.matricksSlots,...plan.matricks}}),
        presetStarts:{ ...Object.fromEntries(Object.keys(poolNames).map(key=>[key,show.seqStart])), ...starts },
      }))}
      {!manualMatricks && !!patterns.length && numberField('matricks.start', 'MAtricks', Math.min(...patterns), patterns,
        matricksStart => ({matricksStart, matricksSlots:{}}))}
      {!manualPresets && Object.entries(pools).map(([pool, numbers]) =>
        numberField('preset.' + pool, poolNames[pool] + ' preset (' + pool + ')', starts[pool] ?? show.seqStart, numbers,
          n => ({presetStarts:{...starts,[pool]:n}}), pool + '.'))}
    </div>
    {manualMatricks && !!patterns.length && <section className={styles.manualPatterns} aria-label="Individual MAtricks">
      <strong>MAtricks</strong>
      <div className={styles.poolNumbers}>
        {MATRICKS_POOL.filter(v => plan.matricks[v.id] != null).map(({id,label}) => {
          const field = 'matricks.' + id
          const no = plan.matricks[id]
          return <label key={id}><span>{label}</span>
            <input className={styles.input} type="text" inputMode="numeric" aria-label={'MAtricks ' + label}
              aria-invalid={draft[field] !== undefined || patterns.filter(n => n===no).length>1 || no>9999}
              value={draft[field] ?? no} onChange={e=>edit(field,e.target.value,n=>({
                manualMatricks:{...show.manualMatricks,...plan.matricks,[id]:n},
              }))}/>
          </label>
        })}
      </div>
    </section>}
    {manualPresets && !!plan.presets.length && <section className={styles.manualPresets} aria-label="Individual presets">
      <strong>Generated presets</strong>
      <p className={styles.hint}>Open a pool to edit its numbers. Existing source presets stay in place.</p>
      {Object.entries(pools).map(([pool,numbers]) => <details key={pool}>
        <summary>{pool} · {poolNames[pool]} <span>{numbers.length} presets</span></summary>
        <div className={styles.poolNumbers}>
          {plan.presets.filter(p=>p.ref.startsWith(pool+'.')).map(({id,label}) => {
            const field = 'preset.'+id
            const no = presetNumbers[id]
            const name = label.replace(/^DP /,'')
            const rgb = pool === '4' ? id.split(':')[1].split('/').map(n=>n+'%').join(' ') : ''
            const conflict = numbers.filter(n=>n===no).length>1 || Object.values(plan.sourceRefs).some(refs=>refs.includes(pool+'.'+no))
            return <label key={id}>
              <span>{rgb && <i className={styles.swatch} style={{background:'rgb('+rgb+')'}}/>}{name}</span>
              <span className={styles.poolField}>{pool}.
                <input className={styles.input} type="text" inputMode="numeric" aria-label={poolNames[pool]+' preset '+name}
                  aria-invalid={draft[field] !== undefined || conflict || no>9999}
                  value={draft[field] ?? no} onChange={e=>edit(field,e.target.value,n=>({
                    manualPresets:{...show.manualPresets,...presetNumbers,[id]:n},
                  }))}/>
              </span>
            </label>
          })}
        </div>
      </details>)}
    </section>}
    {Object.keys(draft).length > 0 && <p role="alert" className={styles.bad}>Enter a whole number from 1 to 9999.
      {' '}<button className={styles.btnSecondary} onClick={() => setDraft({})}>Undo invalid entries</button></p>}
    <label className={styles.checkboxLabel}>
      <input type="checkbox" checked={replace} onChange={event => {change(null);setReplace(event.target.checked)}}/>
      Let me replace verified Disco Pilot objects
    </label>
    {replace && <p className={styles.hint}>Check Console to choose individual objects. Everything stays in place until you confirm and send.</p>}
    <details className={styles.allSlots}>
      <summary>View all destinations · {sequences.length} sequences · {patterns.length} MAtricks · {plan.presets.length} presets</summary>
      <div>{['sequences','matricks','presets'].map(kind => <div key={kind}>
        {targets[kind].map(t => <p key={t.no}><b>{t.no}</b> {t.label}</p>)}
      </div>)}</div>
    </details>
  </section>
}

export function ConflictList({ moves, changes, switches, change, replace }) {
  const first = moves[0]
  return <section className={styles.card} aria-label="Occupied destinations">
    <h3 role="alert">{moves.length} occupied {moves.length === 1 ? 'number' : 'numbers'}</h3>
    <p>{first.type} {first.address} already holds “{first.name || 'Unnamed'}”.</p>
    <details className={styles.conflictDetails}>
      <summary>Review {moves.length === 1 ? 'the conflict' : 'all '+moves.length+' conflicts'}</summary>
      <div className={styles.replacementList}>
        {moves.map(({type,address,name,to})=><p key={type+address}>
          <strong>{type} {address}</strong><span>{name || 'Unnamed'}</span><b>{to ? '→ '+to : 'No free number'}</b>
        </p>)}
      </div>
    </details>
    {changes ? <>
      <p className={styles.hint}>Only the conflicting destinations change. Existing console objects stay in place.
        {!!switches.length && ' Save these numbers in Manual mode for '+switches.join(', ')+'.'}
        {replace && ' Review any replacements again.'}</p>
      <div className={styles.conflictAction}>
        <button className={styles.btnPrimary} onClick={()=>change(changes)}>Use suggested numbers</button>
        <span className={styles.hint}>Then press Check Console again.</span>
      </div>
    </> : <p className={styles.hint}>The checked range has too few free slots. Choose different numbers above and check again.</p>}
  </section>
}

export function ReplacementPicker({ choices, onReview, cancel }) {
  const [picked, setPicked] = useState([])
  return <section className={styles.card} aria-label="Review replacements">
    <h3>Which objects can be replaced?</h3>
    <p className={styles.hint}>Only matching build records are listed. Keep anything you don’t select. Shared or playing objects are protected.</p>
    <div className={styles.replacementList}>
      {choices.map(r => <label key={r.key} className={styles.checkboxLabel}>
        <input type="checkbox" checked={picked.includes(r)} onChange={e=>setPicked(e.target.checked ? [...picked,r] : picked.filter(p=>p!==r))}/>
        {r.type} {r.no} · {r.before} → {r.after}{r.cueCount ? ' (' + r.cueCount + ' cues)' : ''}
      </label>)}
    </div>
    <div className={styles.destinationHeader}>
      <button className={styles.btnSecondary} onClick={()=>setPicked(picked.length===choices.length ? [] : choices)}>
        {picked.length===choices.length ? 'Clear selection' : 'Select all'}</button>
      <button className={styles.btnSecondary} onClick={cancel}>Keep everything</button>
      <button className={styles.btnPrimary} disabled={!picked.length} onClick={()=>onReview(picked)}>Review selected ({picked.length})</button>
    </div>
  </section>
}
