import React from 'react'
import { directions, focalAreas, symmetries } from '../engine/direction.js'
import { COLOUR_POOL, MOVEMENT_POOL } from '../engine/looks.js'

export default function DirectionEditor({draft, edit}) {
  const d = draft.direction
  const change = patch => edit({direction:{...d,...patch}})
  return <>
    <h3>Design direction</h3>
    <button aria-pressed={!d} onClick={() => edit({direction:null})}>Follow genre</button>
    {directions.map(p => <button key={p.name} aria-pressed={JSON.stringify(p) === JSON.stringify(d)}
      onClick={() => edit({direction:p})}>{p.name}</button>)}
    {draft.motifs.length > 0 && <div>Saved motifs in this setup
      {draft.motifs.map((m,i) => <button key={i} onClick={() => edit({direction:m})}>Recall {m.name}</button>)}
    </div>}
    {d && <div>
      <label>Name <input value={d.name} maxLength={48} onChange={e => change({name:e.target.value})}/></label>
      <button onClick={() => change({name:d.name.slice(0,41)+' copy'})}>Duplicate in draft</button>
      <button disabled={!d.name.trim() || draft.motifs.length >= 32 || draft.motifs.some(m => m.name === d.name)}
        onClick={() => edit({motifs:[...draft.motifs,d]})}>Keep named motif</button>
      {draft.motifs.some(m => m.name === d.name) && <button onClick={() => edit({motifs:draft.motifs.filter(m => m.name !== d.name)})}>Remove from draft</button>}
      {Object.entries({colour:COLOUR_POOL,movement:MOVEMENT_POOL,symmetry:symmetries,focal:focalAreas,hold:[1,2,3,4]}).map(([field,options]) =>
        <label key={field}>{field}<select value={d[field]} onChange={e => change({[field]:field === 'hold' ? +e.target.value : e.target.value})}>
          {options.map(o => <option key={o.id ?? o} value={o.id ?? o}>{o.label ?? o}</option>)}
        </select></label>)}
      <label>Effect ceiling (%)<input type="number" min="0" max="100" value={d.level} onChange={e => change({level:+e.target.value})}/></label>
      <p>Layered shows repeat this palette and movement when available. Hold multiplies the usual phrase interval. Focal changes require a new recipe. Cue shows retain their built looks.</p>
    </div>}
  </>
}
