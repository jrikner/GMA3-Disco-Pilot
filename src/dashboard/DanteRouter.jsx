import React, { useEffect, useRef, useState } from 'react'
import { connectDante } from '../audio/dante.js'
import styles from './DanteInput.module.css'
import ui from '../wizard/Wizard.module.css'

export const format = row => row.sampleRate && row.bits ? row.sampleRate/1000 + ' kHz · ' + row.bits + ' bit' : 'Format unknown'
const sameDevice = (a,b) => a.device === b.device && a.source === b.source
export const sameChannel = (a,b) => sameDevice(a,b) && a.channel === b.channel
const label = r => r.name || 'Channel ' + r.channel

export function DanteRouter({rows, flow, select}) {
  const [filter,setFilter] = useState('')
  const devices = [...new Map(rows.map(r => [r.device+'@'+r.source, r])).values()]
  const [focus,setFocus] = useState(flow)
  const device = devices.find(d=>sameDevice(d,focus)) || devices[0]
  const channels = rows.filter(r=>sameDevice(r,device))
  const visible = channels.filter(r=>(r.channel+' '+label(r)).toLowerCase().includes(filter.toLowerCase().trim()))
  function choose(row,second) {
    if (second) select({...flow,secondChannel:flow.secondChannel===row.channel ? null : row.channel})
    else select({...row, secondChannel:null})
  }
  return <div className={styles.router}>
    <div className={styles.devices} role="group" aria-label="Transmitters">
      <strong>Transmitters · {devices.length}</strong>
      {devices.map(d=><button key={d.device+'@'+d.source} aria-pressed={sameDevice(d,device)}
        onClick={()=>{setFocus(d);setFilter('')}}>
        <b>{d.device}</b><small>{d.source || 'Address unavailable'} · {d.channels} TX</small>
      </button>)}
    </div>
    <div className={styles.matrix}>
      <div className={styles.search}>
        <span>{format(device)} · Unicast</span>
        <input type="search" aria-label="Find channel" placeholder="Find channel" value={filter} onChange={e=>setFilter(e.target.value)}/>
      </div>
      <div className={styles.scroll}>
        <table>
          <thead><tr><th>TX</th><th>Channel label</th><th>Input A</th><th>Mix B</th></tr></thead>
          <tbody>{visible.map(row=>{
            const first = sameChannel(row,flow)
            const second = sameDevice(row,flow) && flow.secondChannel === row.channel
            const canMix = !row.disabled && sameDevice(row,flow) && !first &&
              row.bits===flow.bits && row.sampleRate===flow.sampleRate && row.port===flow.port
            const desc = row.device+' TX '+row.channel+' '+label(row)
            return <tr key={row.channel ?? row.name} data-selected={first||second}>
              <td>{row.channel || '–'}</td>
              <td><button disabled={row.disabled} onClick={()=>choose(row,false)} title={row.reason || desc}>
                {label(row)}{row.reason && <small>{row.reason}</small>}
              </button></td>
              <td><button aria-label={'Input A · '+desc} aria-pressed={first} disabled={row.disabled}
                onClick={()=>choose(row,false)}>{first?'✓':'+'}</button></td>
              <td><button aria-label={'Mix B · '+desc} aria-pressed={second} disabled={!canMix}
                onClick={()=>choose(row,true)}>{second?'✓':'+'}</button></td>
            </tr>
          })}</tbody>
        </table>
        {!visible.length && <p>No matching channels</p>}
      </div>
    </div>
  </div>
}

// Audition has its own receiver and never connects to the lighting analyser.
export function DanteMonitor({route}) {
  const [status,setStatus] = useState('')
  const [level,setLevel] = useState(0)
  const [volume,setVolume] = useState(10)
  const job = useRef(null)
  function stop(message='') {
    const current = job.current
    job.current = null
    current?.abort()
    setStatus(message)
    setLevel(0)
  }
  useEffect(()=>()=>{ job.current?.abort(); job.current=null },[])
  async function audition() {
    const controller = job.current = new AbortController()
    const {signal} = controller
    setStatus('Connecting…')
    try {
      const ctx = new AudioContext({sampleRate:route.sampleRate})
      const gain = controller.gain = ctx.createGain()
      gain.gain.value = volume/100
      let timer
      signal.addEventListener('abort',()=>{clearInterval(timer);void ctx.close()},{once:true})
      await ctx.resume()
      signal.throwIfAborted()
      const input = await connectDante(ctx,route,s=>{
        if(s.state==='error') stop(s.message)
        else setStatus(s.message)
      },signal,true)
      signal.throwIfAborted()
      const meter = ctx.createAnalyser()
      input.connect(meter).connect(gain).connect(ctx.destination)
      const buffer = new Float32Array(meter.fftSize)
      timer=setInterval(()=>{
        meter.getFloatTimeDomainData(buffer)
        const peak=buffer.reduce((v,s)=>Math.max(v,Math.abs(s)),0)
        setLevel(Math.max(0,Math.min(60,60+20*Math.log10(peak))))
      },100)
    } catch (e) { if (!signal.aborted) stop(e.message) }
  }
  return <div className={styles.monitor}>
    <button className={ui.btnSecondary} onClick={()=>job.current ? stop() : audition()}>
      {job.current ? 'Stop preview' : 'Preview audio'}
    </button>
    <input type="range" min="0" max="100" aria-label="Preview volume" value={volume} onChange={e=>{
      const v=Number(e.target.value)
      setVolume(v)
      if (job.current?.gain) job.current.gain.gain.value=v/100
    }}/>
    <meter min="0" max="60" value={level} aria-label="Preview level"/>
    <small role="status">{status || 'Plays through this Mac at '+volume+'% until you stop or close.'}</small>
  </div>
}
