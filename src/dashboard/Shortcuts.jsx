import React from 'react'
import {shortcutMap, shortcuts, updateShortcut} from './shortcuts.js'
export default function Shortcuts(){
  const [map,setMap]=React.useState(shortcutMap)
  const [error,setError]=React.useState('')
  function edit(k,v){
    try{updateShortcut(k,v); setMap(shortcutMap());setError('')}
    catch(e){setError(e.message)}
  }
  return <details>
    <summary>Performance shortcuts · this Mac</summary>
    <p>Active during playback outside text fields. Space on a focused button activates that button.</p>
    <label><input type="checkbox" checked={!map.disabled} onChange={e=>edit('disabled',!e.target.checked)}/> Enable performance shortcuts</label>
    {error&&<p role="alert">{error}</p>}
    {Object.entries(shortcuts).map(([k,name])=><label key={k} style={{display:'block'}}>{name} <select disabled={map.disabled} value={map[k]??k} onChange={e=>edit(k,e.target.value)}>
      <option value="">Off</option>
      {[...' abcdefghijklmnopqrstuvwxyz0123456789'].map(c=><option key={c} value={c}>{c===' '?'Space':c.toUpperCase()}</option>)}
    </select></label>)}
  </details>
}
