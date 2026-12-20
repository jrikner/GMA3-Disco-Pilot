import React, {useEffect,useRef,useState} from 'react'
import {getRawInput} from '../audio/capture.js'
import {startMonitor} from '../audio/monitor.js'
import {dbText,peakDb} from '../audio/dante.js'
import PlaybackDetails from './PlaybackDetails.jsx'
import styles from './Dashboard.module.css'

export default function MonitorMix({listening,deviceId,route,previewOpen}){
  const [outputs,setOutputs]=useState([])
  const [sink,setSink]=useState('')
  const [gain,setGain]=useState(-12)
  const [mode,setMode]=useState('')
  const [meter,setMeter]=useState(null)
  const [error,setError]=useState('')
  const job=useRef(null)
  const currentGain=useRef(gain)
  function stop(){
    job.current?.abort()
    job.current=null
    setMeter(null)
    setMode('')
  }
  useEffect(()=>{
    let generation=0
    const refresh=async()=>{
      const id=++generation
      try{
        const list=await navigator.mediaDevices.enumerateDevices()
        if(id!==generation)return
        const seen=new Set()
        const available=list.filter(d=>d.kind==='audiooutput' && d.deviceId &&
          !['default','communications'].includes(d.deviceId) && !seen.has(d.deviceId) && seen.add(d.deviceId))
        setOutputs(available)
        if(sink && !available.some(d=>d.deviceId===sink)){
          stop()
          setError('Monitor output disconnected.')
        }
      } catch {
        if(id===generation){stop();setError('Cannot read audio outputs.')}
      }
    }
    void refresh()
    navigator.mediaDevices.addEventListener('devicechange',refresh)
    return ()=>{++generation;navigator.mediaDevices.removeEventListener('devicechange',refresh)}
  },[sink,listening])
  useEffect(()=>{
    stop()
    setGain(-12)
    setError('')
    return ()=>job.current?.abort()
  },[listening,deviceId,route,sink])
  useEffect(()=>{if(previewOpen)stop()},[previewOpen])
  useEffect(()=>{
    currentGain.current=gain
    job.current?.adjust?.(gain)
  },[gain])
  async function toggle(){
    if(job.current)return stop()
    const source=getRawInput()
    if(!source || !sink || !listening)return
    const owner=job.current=new AbortController()
    setMode('starting')
    setError('')
    try {
      const adjust=await startMonitor(source,sink,owner.signal,setMeter,()=>{
        if(job.current===owner){stop();setError('Output lost. Restart monitoring explicitly.')}
      })
      if(owner.signal.aborted)return
      owner.adjust=adjust
      adjust(currentGain.current)
      setMode('on')
    } catch(e) {
      if(owner.signal.aborted)return
      stop()
      setError(e.message)
    }
  }
  const connected=outputs.some(d=>d.deviceId===sink)
  const enabled=connected && listening && !previewOpen
  const peak=meter?.peak
  const destination=outputs.find(d=>d.deviceId===sink)?.label
  const gainLabel=(gain>0?'+':'')+gain+' dB'
  const summary=mode==='starting'?'Starting…':mode ? (meter?.limited?'Limiting':gainLabel) : 'Off'
  return <div className={styles.monitorMix}>
    <PlaybackDetails title="Monitor mix" label={<>
      <span>Monitor mix</span>
      <span className={styles.monitorState} title={destination}>{summary}</span>
    </>}>
      <label htmlFor="monitorOutput">Output device</label>
      <select id="monitorOutput" className={styles.select} aria-label="Monitor output" value={sink} disabled={!!mode}
        onChange={e=>setSink(e.target.value)}>
        <option value="">{outputs.length?'Choose output…':'No audio outputs available'}</option>
        {sink && !connected && <option value={sink}>Disconnected output</option>}
        {outputs.map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label || 'Output '+(i+1)}</option>)}
      </select>
      <div className={styles.meterLabel}>
        <label htmlFor="monitorGain">Monitor gain</label>
        <span className={styles.num}>{gainLabel}</span>
      </div>
      <input id="monitorGain" type="range" min="-60" max="42" step="1" value={gain} disabled={!sink}
        aria-label="Monitor gain" className={styles.gainSlider} onChange={e=>setGain(Number(e.target.value))}/>
      <div className={styles.monitorActions}>
        <span>{!listening?'Start Listening first':meter ? dbText(peak) : 'Affects monitor output only'}</span>
        <button className={styles.btnSmall+' '+(mode?styles.btnOn:styles.btnAccent)} disabled={!enabled && !mode}
          onClick={toggle}>{mode==='starting'?'Cancel':mode?'Mute':'Monitor on'}</button>
      </div>
    </PlaybackDetails>
    {meter && <div className={styles.monitorMeter} role="meter" aria-label="Monitor level"
      aria-valuenow={Math.max(0,Math.round(100+peakDb(peak)))} aria-valuetext={dbText(peak)} title={dbText(peak)}>
      <div className={styles.meterFill} style={{width:Math.max(0,100+peakDb(peak))+'%',background:meter.limited?'var(--orange)':'var(--green)'}}/>
    </div>}
    {mode && <button aria-label="Mute monitor" className={styles.btnSmall} onClick={stop}>Mute</button>}
    {error && <div role="alert" className={styles.warning}>{error}</div>}
  </div>
}
