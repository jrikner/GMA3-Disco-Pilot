import React, { useEffect, useRef, useState } from 'react'
import { checkDanteLevel, connectDante, dbText, levelLabel, peakDb } from '../audio/dante.js'
import ui from '../wizard/Wizard.module.css'
import styles from './DanteInput.module.css'

function Meter({label,level,rms}) {
  return <div className={styles.meter}>
    {label}
    <meter aria-label={label} min="0" max="100" value={Math.max(0,100+peakDb(level))}/>
    <span>{level==null?'—':dbText(level)}{rms!=null && <small>RMS {dbText(rms)}</small>}</span>
  </div>
}

export function DanteMonitor({route,record,busy,setMonitoring}) {
  const [mode,setMode]=useState('')
  const [outputs,setOutputs]=useState([])
  const [sink,setSink]=useState('')
  const [trim,setTrim]=useState(-6)
  const [boost,setBoost]=useState(0)
  const [raw,setRaw]=useState(null)
  const [rendered,setRendered]=useState(null)
  const [message,setMessage]=useState('')
  const session=useRef(null)
  const gain=useRef(trim+boost)
  useEffect(()=>{
    gain.current=trim+boost
    session.current?.output?.port.postMessage(gain.current)
  },[trim,boost])
  useEffect(()=>{
    let open=true
    const refresh=async()=>{
      const list=await navigator.mediaDevices.enumerateDevices().catch(()=>[])
      if (!open) return
      const sinks=list.filter(d=>d.kind==='audiooutput' && d.deviceId && !['default','communications'].includes(d.deviceId))
      setOutputs(sinks)
      const active=session.current
      if(active?.sink && !sinks.some(d=>d.deviceId===active.sink)) active.lost()
    }
    void refresh()
    navigator.mediaDevices.addEventListener('devicechange',refresh)
    return ()=>{
      open=false
      navigator.mediaDevices.removeEventListener('devicechange',refresh)
      session.current?.abort()
      setMonitoring(false)
    }
  },[])
  async function start(action) {
    if (session.current) return session.current.abort()
    const preview=action==='preview'
    const job=session.current=new AbortController()
    const {signal}=job
    setMonitoring(true)
    setMode(action)
    setRaw(null)
    setRendered(null)
    setMessage('Connecting…')
    signal.addEventListener('abort',()=>{
      job.output?.disconnect()
      job.output?.port.close()
      void job.ctx?.close().catch(()=>{})
      session.current=null
      if(preview){setRendered(null); setRaw(null)}
      setMode('')
      setMonitoring(false)
      setMessage('')
    },{once:true})
    function sample(level) {
      if(signal.aborted)return
      setMessage('')
      setRaw(level)
      if(route.kind!=='unicast')return
      record(route,{...level,peak:level.a})
      if(route.secondChannel)record({...route,channel:route.secondChannel,name:route.secondName},{...level,peak:level.b})
    }
    try {
      if (!preview) {
        const result=await checkDanteLevel(route,signal,sample)
        if(signal.aborted)return
        sample(result)
        job.abort()
        return
      }
      if(!sink || !outputs.some(d=>d.deviceId===sink)) throw Error('Choose a connected monitor output.')
      job.sink=sink
      job.lost=()=>{
        if(signal.aborted)return
        job.abort()
        setMessage('Output lost. Select a connected output and restart preview.')
      }
      const ctx=job.ctx=new AudioContext({sampleRate:route.sampleRate,sinkId:sink})
      await ctx.setSinkId(sink)
      if(ctx.sinkId!==sink)return job.lost()
      ctx.addEventListener?.('sinkchange',()=>{if(ctx.sinkId!==sink)job.lost()})
      ctx.addEventListener?.('error',job.lost)
      signal.throwIfAborted()
      await ctx.resume()
      signal.throwIfAborted()
      const input=await connectDante(ctx,route,status=>{
        if(status.state==='error'){
          job.abort()
          setMessage(status.message || 'Preview unavailable.')
        } else setMessage(status.state==='receiving'?'':status.message)
      },signal,true,sample)
      signal.throwIfAborted()
      const node=job.output=new AudioWorkletNode(ctx,'dante-monitor-output',{outputChannelCount:[1]})
      node.port.onmessage=({data})=>{if(!signal.aborted)setRendered(data)}
      node.port.postMessage(gain.current)
      input.connect(node).connect(ctx.destination)
    } catch(e) {
      if(signal.aborted)return
      job.abort()
      setMessage(e.message)
    }
  }
  const connected=outputs.some(d=>d.deviceId===sink)
  return <div className={styles.monitor}>
    <div className={styles.controls}>
      <button className={ui.btnSecondary} disabled={busy || mode==='preview'} onClick={()=>start('check')}>{mode==='check'?'Stop check':'Check level'}</button>
      <button className={ui.btnSecondary} disabled={busy || mode==='check' || (!mode && !connected)} onClick={()=>start('preview')}>{mode==='preview'?'Stop preview':'Preview audio'}</button>
      <label>Playback device
        <select value={sink} disabled={!!mode || !AudioContext.prototype.setSinkId || !outputs.some(d=>d.deviceId!=='default')} onChange={e=>setSink(e.target.value)}>
          <option value="">Choose an output…</option>
          {sink && !connected && <option value={sink}>Disconnected output</option>}
          {outputs.filter(d=>d.deviceId!=='default').map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label || 'Output '+(i+1)}</option>)}
        </select>
      </label>
      <label>Trim {trim} dB<input aria-label="Preview trim" type="range" min="-36" max="0" value={trim} onChange={e=>setTrim(Number(e.target.value))}/></label>
      <label>Monitor boost<select value={boost} onChange={e=>setBoost(Number(e.target.value))}>
        {[0,12,24,36,42].map(n=><option key={n} value={n}>{n?'+'+n+' dB':'Off'}</option>)}
      </select></label>
    </div>
    <div className={styles.readout}>
      <Meter label="Input" level={raw?.peak} rms={raw?.rms}/>
      <Meter label="Playback" level={rendered?.peak} rms={rendered?.rms}/>
      <small role="status">{message || (raw ? levelLabel(raw)+(raw.error?'':' · '+raw.packets.toLocaleString()+' packets') : 'Check muted or preview locally')}
        {rendered?.limited && ' · Limiting'}</small>
    </div>
  </div>
}
