import React, { useEffect, useRef, useState } from 'react'
import { GENRES } from '../ma3/commands.js'
import { nearestNamedColor, wadaPlan } from '../ma3/colourPlan.js'
import { getProfile } from '../profiles/genreProfiles.js'
import { wadaBook, wadaLabel } from '../profiles/wada.js'
import useStore from '../store/appState.js'
import styles from './WadaColours.module.css'
import ui from './Wizard.module.css'

const code = n => String(n).padStart(3,'0')
const paint = c => c.hex || 'hsl(' + c.h + ' ' + c.s + '% ' + c.l + '%)'
function Strip({ colors }) {
  return <span className={styles.strip} aria-hidden="true">
    {colors.map((c,i) => <i key={i} style={{background:paint(c)}}/>)}
  </span>
}

function Picker({ genre, number, plan, close, choose }) {
  const ref = useRef(null)
  const list = useRef(null)
  const [query, search] = useState('')
  const [size, setSize] = useState(0)
  const [selection, select] = useState(number)
  const [all, setAll] = useState(false)
  const current = wadaBook[selection-1]
  const mapped = plan.choices[selection-1]
  const name = getProfile(genre).label
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  useEffect(() => { list.current.scrollTop = 0 }, [size, query])
  const filter = query.trim().toLowerCase().replace(/^#/, '')
  const matches = wadaBook.filter(row => (!size || row.colors.length === size) &&
    (!filter || (/^\d{1,3}$/.test(filter) ? row.number === Number(filter) :
      row.colors.some(c => c.hex.includes(filter) || nearestNamedColor(c).label.toLowerCase().includes(filter)))))
  return <dialog ref={ref} aria-label="Wada combinations" onCancel={close} className={styles.sheet}>
    <div className={styles.body}>
      <header><h2>Wada combinations</h2><span>{name}</span></header>
      <div className={styles.filters}>
        <input type="search" autoFocus aria-label="Find a combination" className={ui.input} value={query}
          onChange={e => search(e.target.value)} placeholder="Number, hue or hex"/>
        <div className={styles.segment} role="group" aria-label="Number of colours">
          {[0,2,3,4].map(n => <button key={n} aria-pressed={size===n} onClick={() => setSize(n)}>{n || 'All'}</button>)}
        </div>
      </div>
      <div ref={list} className={styles.grid}>
        {matches.map(row => <button key={row.number} aria-label={wadaLabel(row.number)}
          aria-pressed={selection === row.number} onClick={() => select(row.number)}
          title={row.colors.map(c => c.hex).join(' · ')}>
          <Strip colors={row.colors}/><span>{code(row.number)}{plan.choices[row.number-1].blocked && ' · Excluded'}</span>
        </button>)}
        {!matches.length && <p>No matches. Try another number or hue.</p>}
      </div>
      <div className={styles.focus}>
        <strong>{wadaLabel(selection)}</strong>
        <Strip colors={current.colors}/>
        <span>{current.colors.map(c => c.hex.toUpperCase()).join('  ')}</span>
      </div>
      {mapped.blocked ? <p role="status">Check colour exclusions, stage limits and available preset mappings.</p>
        : mapped.colors[0]?.key && <p>Preset mapping · {mapped.colors.map(c=>c.label).join(' / ')}</p>}
      <footer>
        <label><input type="checkbox" checked={all} onChange={e=>setAll(e.target.checked)}/> Apply to all genres</label>
        <button className={ui.btnSecondary} onClick={close}>Cancel</button>
        <button className={ui.btnPrimary} disabled={mapped.blocked}
          onClick={()=>choose(selection,all)}>Use {wadaLabel(selection)}</button>
      </footer>
    </div>
  </dialog>
}

export default function WadaColours() {
  const { session, updateShow } = useStore()
  const [genre, edit] = useState(null)
  const config = session.show?.wada
  const picks = config?.picks || {}
  const plan = wadaPlan(session)
  const stage = session.show?.stageProgram != null
  const update = (enabled, picks) => updateShow({wada:{enabled,picks,...(stage && enabled ? {useWithStage:true} : {})}})
  const setPick = (id,number,all=false) => {
    const changes = {...picks}
    for (const key of all ? GENRES : [id]) {
      if (number) changes[key] = number
      else delete changes[key]
    }
    update(true,changes)
    edit(null)
  }
  return <section className={ui.card} aria-label="Song colours">
    <div className={styles.header}>
      <div><strong>Song colours</strong>
        <p>{stage ? (plan ? 'Wada colours follow your saved stage map, group weights, exclusions and saturation limit.'
          : 'Choose Wada to use its combinations with your saved stage map.') :
          plan ? 'Choose a genre to pin a combination, or let the music choose.' :
          'Sanzo Wada’s 348 combinations are available offline.'}</p>
      </div>
      <div className={styles.segment} role="group" aria-label="Colour collection">
        <button aria-pressed={!plan} onClick={()=>update(false,picks)}>Standard</button>
        <button aria-pressed={!!plan} onClick={()=>update(true,picks)}>Wada</button>
      </div>
    </div>
    {plan && <>
      <div className={styles.genres}>
        {GENRES.map(id => {
          const rows = [1,2,3].map(n=>plan.slots[id+'-'+n]).filter(Boolean)
          const pinned = picks[id] && picks[id] === rows[0]?.number
          const label = getProfile(id).label
          return <div key={id} className={styles.genre}>
            <button aria-label={'Choose colours for '+label} onClick={()=>edit(id)}>
              <span>{label}<small>{pinned ? wadaLabel(picks[id]) : !rows.length ? 'Unavailable'
                : picks[id] ? 'Excluded · Automatic' : 'Automatic'}</small></span>
              {(pinned ? rows.slice(0,1) : rows).map((row,i)=><Strip key={i} colors={row.colors}/>)}
            </button>
            {picks[id] && <button className={styles.reset} aria-label={'Reset '+label+' to automatic'}
              onClick={()=>setPick(id,null)}>Reset</button>}
          </div>
        })}
      </div>
      {!Object.keys(plan.slots).length && <p role="alert">No combinations available. Check your colour exclusions and preset mappings.
        {session.show?.colorMode === 'presets' && <button className={ui.btnSecondary}
          onClick={()=>updateShow({colorMode:'rgb'})}>Generate RGB colours</button>}</p>}
      <p className={styles.note}>Build and verify after changes. RGB output scales to the brightest channel. Preset mode uses your mapped colours.</p>
      {genre && <Picker genre={genre} plan={plan} close={()=>edit(null)}
        number={plan.slots[genre+'-1']?.number || 1} choose={(n,all)=>setPick(genre,n,all)}/>}
    </>}
  </section>
}
