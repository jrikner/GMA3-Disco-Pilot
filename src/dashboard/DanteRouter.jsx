import React, { useEffect, useRef, useState } from 'react'
import { checkDanteLevel, dbText, levelLabel, peakDb } from '../audio/dante.js'
import styles from './DanteInput.module.css'
import ui from '../wizard/Wizard.module.css'

export const format = row => row.sampleRate && row.bits ? row.sampleRate/1000 + ' kHz · ' + row.bits + ' bit' : 'Format unknown'
const sameDevice = (a,b) => a?.device === b?.device && a?.source === b?.source
export const sameChannel = (a,b) => sameDevice(a,b) && a?.channel === b?.channel
const label = r => r.name || 'Channel ' + r.channel
export const levelKey = r => JSON.stringify([r.address,r.source,r.device,r.channel,r.name,r.receiver?.device,r.receiver?.rx,r.receiver?.txLabel])
const canPair = (a,b) => b && !b.disabled && !a.disabled && sameDevice(a,b) && a.channel!==b.channel &&
  a.bits===b.bits && a.sampleRate===b.sampleRate && a.port===b.port && String(a.fpp)===String(b.fpp)

export function ChannelLevel({sample,live}) {
  if(live!=null){
    const value=Number.isFinite(live)?live.toFixed(1):'Silent'
    const hint=!Number.isFinite(live)?'Muted or silent':live < -75?'Near noise floor':live < -45?'Very quiet':'Signal'
    return <div className={styles.reading} title={'Live · '+hint} data-live={value}>
      <div><i style={{width:(Number.isFinite(live)?Math.max(1,100+live):0)+'%',background:live < -75 ? 'var(--label-2)' : live < -45 ? 'var(--orange)' : 'var(--green)'}}/></div>
      <span>{value}</span>
    </div>
  }
  if (!sample) return <span className={styles.emptyLevel}>—</span>
  const level=sample.peak
  const db=peakDb(level)
  const text=sample.error ? 'Unavailable' : sample.health==='incomplete' ? 'Incomplete' : !sample.packets || sample.interval===0 || !level ? levelLabel(sample) : db.toFixed(1)
  const at=new Date(sample.at).toLocaleTimeString()
  return <div className={styles.reading} title={levelLabel(sample)+' · '+dbText(level)+' · '+sample.packets+' packets · '+at}>
    <div><i style={{width:Math.min(100,Math.max(0,100+db))+'%',background:db < -75 ? 'var(--label-2)' : db < -45 ? 'var(--orange)' : 'var(--green)'}}/></div>
    <span>{text}</span>
  </div>
}

export function DanteRouter({rows,receivers,frames,flow,select,levels,record,busy,setBusy,monitoring}) {
  const [filter,setFilter] = useState('')
  const [rxMode,setRxMode] = useState(Boolean(receivers.length && (flow.receiver || !rows.length || !flow.name && receivers.some(d=>d.rows.some(r=>r.tx)))))
  const devices = rxMode ? receivers : [...new Map(rows.map(r => [r.device+'@'+r.source, r])).values()]
  const [focus,setFocus] = useState(flow.receiver || flow)
  const device = devices.find(d=>sameDevice(d,focus)) || devices[0]
  const frame = frames.find(r=>sameDevice(r,device))
  const live = rxMode ? frame?.rx : frame?.tx
  const channels = rxMode ? device.rows : rows.filter(r=>sameDevice(r,device))
  const visible = channels.filter(r=>(rxMode ? [r.rx,r.label,r.txDevice,r.txLabel,r.tx?.channel] : [r.channel,label(r)]).join(' ').toLowerCase().includes(filter.toLowerCase().trim()))
  const sweep=useRef(null)
  const [summary,setSummary]=useState('')
  useEffect(()=>()=>{sweep.current?.abort(); setBusy(false)},[])
  function switchView(mode,next) {
    sweep.current?.abort()
    if(monitoring && (mode!==rxMode || !sameDevice(device,next)))select({})
    setRxMode(mode)
    setFocus(next)
    setFilter('')
    setSummary('')
  }
  function choose(row,second) {
    if (rxMode) {
      const {device:name,source}=device
      select({...row.tx,secondChannel:null,receiver:{device:name,source,rx:row.rx,label:row.label,txLabel:row.txLabel}})
    } else if (second) select({...flow,receiver:undefined,secondName:row.name,secondChannel:flow.secondChannel===row.channel ? null : row.channel})
    else select({...row, secondChannel:null})
  }
  const routeFor=r=>!rxMode ? r : r.tx && {...r.tx,receiver:{device:device.device,source:device.source,rx:r.rx,label:r.label,txLabel:r.txLabel}}
  const sources=[...new Map(visible.map(routeFor).filter(r=>r&&!r.disabled).map(r=>[levelKey(r),r])).values()]
  async function measure(){
    if (sweep.current) return sweep.current.abort()
    const controller=sweep.current=new AbortController()
    const {signal}=controller
    setBusy(true)
    let timedOut=false, timer
    // The limit is on progress. A 64-channel device takes longer than any fixed total.
    const progress=()=>{clearTimeout(timer); timer=setTimeout(()=>{timedOut=true;controller.abort()},15000)}
    progress()
    let completed=0
    try {
      while(completed<sources.length && !signal.aborted){
        const row=sources[completed]
        const other=!rxMode && canPair(row,sources[completed+1]) ? sources[completed+1] : null
        setSummary('Measuring '+(completed+1)+' of '+sources.length+' · muted')
        const note=level=>{
          if(signal.aborted)return
          record(row,{...level,peak:level.a})
          if(other)record(other,{...level,peak:level.b})
        }
        const result=await checkDanteLevel({...row,secondChannel:other?.channel??null,secondName:other?.name},signal,note,480)
        if(signal.aborted)break
        note(result)
        if(result.error) {setSummary(result.error);return}
        completed+=other?2:1
        progress()
      }
      if(!signal.aborted)setSummary('Peak samples · '+new Date().toLocaleTimeString())
    } finally {
      clearTimeout(timer)
      if(sweep.current===controller){
        sweep.current=null
        setBusy(false)
        if (signal.aborted) setSummary(timedOut ? 'Scan timed out after '+completed+' of '+sources.length+'. Check the network and scan again.' : 'Scan stopped')
      }
    }
  }
  return <>
    <div className={styles.routingTools}>
      <div className={styles.tabs}>
        <button disabled={!receivers.length} aria-pressed={rxMode} onClick={()=>switchView(true,flow.receiver)}>Receiver outputs</button>
        <button disabled={!rows.length} aria-pressed={!rxMode} onClick={()=>switchView(false,flow)}>Transmitters</button>
      </div>
      <small role="status">{live && !busy ? 'Live · '+(rxMode?'RX':'TX')+' levels' : summary || 'Sample source levels in pairs, muted'}</small>
      {(!live || busy) && <button className={ui.btnSecondary} disabled={monitoring || (!sources.length && !busy)} onClick={measure}>{busy?'Stop scan':'Scan levels'}</button>}
    </div>
    <div className={styles.router}>
      <div className={styles.devices} role="group" aria-label={rxMode?'Receivers':'Transmitters'}>
        <strong>{rxMode?'Receivers':'Transmitters'} · {devices.length}</strong>
        {devices.map(d=><button key={d.device+'@'+d.source} aria-pressed={sameDevice(d,device)}
          onClick={()=>switchView(rxMode,d)}>
          <b>{d.device}</b><small>{d.source || 'Address unavailable'} · {rxMode?d.rows.length+' RX':d.channels+' TX'}</small>
        </button>)}
      </div>
      <div className={styles.matrix}>
        <div className={styles.search}>
          <span>{rxMode ? 'Existing subscriptions' : format(device)+' · Unicast'}</span>
          <input type="search" aria-label="Find channel" placeholder="Find channel" value={filter} disabled={busy} onChange={e=>setFilter(e.target.value)}/>
        </div>
        <div className={styles.scroll}>
          <table>
            <thead><tr><th>{rxMode?'RX':'TX'}</th><th>{rxMode?'Output label / source':'Channel label'}</th><th>{live?'Live':'Sample'} dBFS</th>
              {rxMode?<th>Input</th>:<><th>Input A</th><th>Mix B</th></>}</tr></thead>
            <tbody>{visible.map(row=>{
              const tx=rxMode?row.tx:row
              const first = rxMode ? sameDevice(device,flow.receiver) && row.rx===flow.receiver?.rx : sameChannel(row,flow)
              const second = !rxMode && sameDevice(row,flow) && flow.secondChannel === row.channel
              const desc = rxMode ? device.device+' RX '+row.rx : row.device+' TX '+row.channel+' '+label(row)
              const disabled=!tx||tx.disabled
              return <tr key={rxMode?row.rx:row.channel??row.name} data-selected={first||second}>
                <td>{rxMode ? row.rx : row.channel || '–'}</td>
                <td><button disabled={disabled} onClick={()=>choose(row,false)} title={row.reason || desc}>
                  {rxMode ? <>
                    {row.label || 'Output '+row.rx}{tx && ' ← TX '+tx.channel+' · '+tx.name}
                    <small>{row.txDevice || row.reason}{!tx && row.txDevice && ' · '+row.txLabel+' · '+row.reason}</small>
                  </> : <>{label(row)}{row.reason && <small>{row.reason}</small>}</>}
                </button></td>
                <td><ChannelLevel live={live?.[(rxMode?row.rx:row.channel)-1]} sample={!live && tx && levels[levelKey(routeFor(row))]}/></td>
                <td><button aria-label={(rxMode?'Use ':'Input A · ')+desc} aria-pressed={first} disabled={disabled}
                  onClick={()=>choose(row,false)}>{first?'✓':'+'}</button></td>
                {!rxMode && <td><button aria-label={'Mix B · '+desc} aria-pressed={second} disabled={!canPair(flow,row)}
                  onClick={()=>choose(row,true)}>{second?'✓':'+'}</button></td>}
              </tr>
            })}</tbody>
          </table>
          {!visible.length && <p>{device.error || 'No matching channels'}</p>}
        </div>
      </div>
    </div>
  </>
}
