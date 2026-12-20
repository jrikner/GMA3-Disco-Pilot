import React,{useState} from 'react'
import {getOutputState} from '../engine/show.js'
import {uninstall} from '../ma3/uninstall.js'
import {matchesDestination} from '../osc/client.js'
import useStore from '../store/appState.js'

export default function Uninstall(){
  const [review,setReview]=useState(null)
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const safe=()=>{
    const s=getOutputState(), app=useStore.getState()
    return !app.beforeExample && !s.interrupted && !s.pending.length && s.mode!=='armed' && matchesDestination(app.osc)
  }
  async function run(preview){
    if(!safe() || busy) return
    setBusy(true)
    setReview(null)
    try{
      const result=await uninstall(preview,review?.identity,safe)
      setNotice(result.show+' · '+result.message+' See console history for all objects.')
      if(preview) setReview(result)
    } catch(e){setNotice(e.message)}
    finally{setBusy(false)}
  }
  return <details>
    <summary>Remove installation</summary>
    <p>All generations in the connected data pool, including the layout and standalone Uninstall Disco Pilot macro. Shared speed masters stay untouched. Use an independent station, user, profile and programmer. Stop playback first.</p>
    <button disabled={busy||!safe()} onClick={()=>run(true)}>Uninstall Disco Pilot</button>
    <p role="status">{notice}</p>
    {review && <><button disabled={busy||!safe()} onClick={()=>run(false)}>Recheck and remove unused objects from {review.show}</button> <button onClick={()=>setReview(null)}>Cancel</button></>}
  </details>
}
