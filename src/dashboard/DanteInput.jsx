import SafetyStrip from './SafetyStrip.jsx'
import { DanteMonitor } from './DanteMonitor.jsx'
import { levelKey, DanteRouter, format, sameChannel } from './DanteRouter.jsx'
import React, { useEffect, useRef, useState } from 'react'
import { BITS, DANTE_INPUT, RATES, validGroup } from '../audio/dante.js'
import useStore from '../store/appState.js'
import styles from './DanteInput.module.css'
import ui from '../wizard/Wizard.module.css'

const empty = {group:'', channels:2, sampleRate:48000, bits:24, channel:1, secondChannel:null}
const rateLabel = n => (n/1000) + ' kHz'
const describe = flow => [flow.group, flow.channels+' ch', rateLabel(flow.sampleRate), flow.bits+' bit'].join(' · ')
const channel = (n,count) => Number.isInteger(n) && n > 0 && n <= count
const api = () => window.electronAPI

export default function DanteInput({close, listen, locked, children}) {
  const {audioDeviceId, danteRoute, setAudioDeviceId} = useStore()
  const ref = useRef(null)
  const pending = useRef(null)
  const [networks,setNetworks] = useState(null)
  const [address,setAddress] = useState(danteRoute?.address || '')
  const [scanning,setScanning] = useState(false)
  const [frames,setFrames]=useState([])
  const detach=useRef(null)
  const [receivers,setReceivers] = useState([])
  const [levels,setLevels] = useState({})
  const [busy,setBusy] = useState(false)
  const [monitoring,setMonitoring] = useState(false)
  function record(row,level) {
    const sample={...level,at:Date.now()}
    setLevels(previous=>({...previous,[levelKey(row)]:sample}))
  }
  const [flows,setFlows] = useState(null)
  const [error,setError] = useState('')
  const [manual,setManual] = useState(false)
  const [flow,setFlow] = useState(danteRoute || empty)
  const update = patch => setFlow(previous=>({...previous,...patch}))
  function cancelScan() {
    if (pending.current) void api().danteCancel(pending.current).catch(()=>{})
    detach.current?.()
    detach.current=null
    pending.current = null
  }
  useEffect(()=>{
    const dialog = ref.current
    dialog.showModal()
    let open = true
    api().danteInterfaces().then(rows=>{
      if (!open) return
      setNetworks(rows)
      const chosen = rows.find(row=>row.address===address) || rows.find(row=>row.address.startsWith('169.254.')) || rows[0]
      if (chosen) {
        setAddress(chosen.address)
        if (chosen.address!==address) setFlow(empty)
        void scan(chosen.address)
      }
    }).catch(()=>{ if(open) setError('Could not read the network interfaces.') })
    return ()=>{ open = false; cancelScan(); dialog.close() }
  },[])
  const available = !!networks?.some(row=>row.address === address)
  async function scan(network) {
    cancelScan()
    const id = pending.current = crypto.randomUUID()
    setFrames([])
    const off=api().onDanteInput(id,({frames})=>{
      if (frames && pending.current===id)setFrames(frames)
    })
    const timer=setInterval(()=>api().danteRenew(id),1500)
    detach.current=()=>{off(); clearInterval(timer)}
    setScanning(true)
    setReceivers([])
    setLevels({})
    setFlows(null)
    setError('')
    try {
      const result = await api().danteScan(id,network)
      if (pending.current !== id) return
      if (result.error) setError(result.error)
      else {
        if (result.limited) setError('This network has more devices than one scan can list. Some are missing here. Saved sources still connect.')
        setFlows(result.flows)
        setReceivers(result.receivers || [])
        setFlow(previous=>{
          if (!previous.name) return empty
          if (previous.receiver) {
            const rx=previous.receiver
            const device=result.receivers?.find(d=>d.device===rx.device && d.source===rx.source)
            const output=device?.rows.find(r=>r.rx===rx.rx)
            if(!output?.tx || !sameChannel(output.tx,previous) || output.tx.name!==previous.name || output.txLabel!==rx.txLabel || output.label!==rx.label) return empty
            return {...output.tx,secondChannel:null,receiver:{...rx,label:output.label,txLabel:output.txLabel}}
          }
          const row=result.flows.find(r=>previous.kind==='unicast' ? sameChannel(r,previous) :
            r.name===previous.name && r.group===previous.group)
          return !row || row.disabled || row.name!==previous.name ? empty :
            {...row,channel:previous.channel,secondChannel:previous.secondChannel,secondName:previous.secondName}
        })
      }
    } catch { if(pending.current === id) setError('Could not scan this network.') }
    finally {
      if (pending.current === id) setScanning(false)
    }
  }
  const count = Number.isInteger(flow.channels) && flow.channels > 0 && flow.channels <= 64 ? flow.channels : 0
  const options = Array.from({length:count}, (_,i)=>i+1)
  const tx = flows?.filter(row=>row.kind==='unicast') || []
  const bundles = flows?.filter(row=>row.kind!=='unicast') || []
  const unicast = flow.kind==='unicast'
  const mix = unicast && tx.find(r=>!r.disabled && r.device===flow.device && r.source===flow.source && r.channel===flow.secondChannel)
  const valid = available && !scanning && (unicast
    ? tx.some(row=>sameChannel(row,flow) && !row.disabled) && (!flow.secondChannel || (mix && mix.name===flow.secondName))
    : validGroup(flow.group) && (manual || !!flow.name) &&
    BITS.includes(flow.bits) && RATES.includes(flow.sampleRate) && channel(flow.channel,count) &&
    (!flow.secondChannel || (channel(flow.secondChannel,count) && flow.channel !== flow.secondChannel)))
  function apply() {
    if (!valid || busy || locked) return
    const route = { ...flow, address }
    setAudioDeviceId(DANTE_INPUT,route)
    close()
    listen?.(DANTE_INPUT)
  }
  function changeMode(value) {
    if (manual === value) return
    cancelScan()
    setScanning(false)
    setError('')
    setManual(value)
    const {group,sampleRate,bits,channels,channel,secondChannel} = flow
    setFlow(value && !unicast ? {group,sampleRate,bits,channels,channel,secondChannel} : empty)
    if (!value && available) void scan(address)
  }
  return <dialog className={styles.sheet} ref={ref} aria-label="Dante input" aria-modal="true" onCancel={close}>
    {children}
    <SafetyStrip close={close}/>
    <div className={styles.title}>
      <h2>Dante input</h2>
      <label>Network interface
      <select aria-label="Dante network" disabled={!networks?.length} value={available ? address : ''} onChange={e=>{
        cancelScan(); setScanning(false); setAddress(e.target.value); setFlows(null); setReceivers([]); setFlow(empty); setError('')
        if (e.target.value && !manual) void scan(e.target.value)
      }}>
        <option value="">{!networks ? 'Loading…' : !networks.length ? 'No IPv4 network available' : 'Choose the Dante network'}</option>
        {networks?.map(n=><option key={n.address} value={n.address}>{n.name} · {n.address}</option>)}
      </select>
    </label>
    </div>
    <div className={styles.tabs}>
      <button aria-pressed={!manual} onClick={()=>changeMode(false)}>Find flows</button>
      <button aria-pressed={manual} onClick={()=>changeMode(true)}>Enter manually</button>
    </div>
    {manual ? <>
      <label>Multicast address
        <input aria-label="Multicast address" spellCheck={false} placeholder="239.255.x.x" value={flow.group}
          onChange={e=>update({group:e.target.value.trim()})}/>
      </label>
      {flow.group && !validGroup(flow.group) && <p role="alert">Use a Dante multicast address between 239.255.0.0 and 239.255.255.255.</p>}
      <div className={styles.row}>
        <label>Flow channels<input type="number" min="1" max="64" value={flow.channels || ''} onChange={e=>{
          const channels = Number(e.target.value)
          update({channels,channel:channel(flow.channel,channels)?flow.channel:1,
            secondChannel:channel(flow.secondChannel,channels)?flow.secondChannel:null})
        }}/></label>
        <label>Sample rate<select value={flow.sampleRate} onChange={e=>update({sampleRate:Number(e.target.value)})}>
          {RATES.map(n=><option key={n} value={n}>{rateLabel(n)}</option>)}
        </select></label>
        <label>Bit depth<select value={flow.bits} onChange={e=>update({bits:Number(e.target.value)})}>
          {BITS.map(n=><option key={n} value={n}>{n} bit</option>)}
        </select></label>
      </div>
    </> : <>
      <div className={styles.scan}>
        <span role="status">{scanning ? 'Reading Dante devices and receiver patch…' : flows ?
          receivers.length+' receivers · '+tx.length+' transmit channels · '+bundles.length+' multicast flows' : 'Choose a network to scan'}</span>
        <button className={ui.btnSecondary} disabled={!available || scanning} onClick={()=>scan(address)}>{flows ? 'Refresh patch' : 'Scan'}</button>
      </div>
      {flows?.length === 0 && !receivers.length && <p role="status">No transmitters found. Check Ethernet, the selected interface and Local Network access, then scan again.</p>}
      {!scanning && (tx.length>0 || receivers.length>0) && <DanteRouter rows={tx} flow={flow} select={setFlow}
        receivers={receivers} frames={frames} levels={levels} record={record} busy={busy} setBusy={setBusy} monitoring={monitoring}/>}
      {bundles.length>0 && <div className={styles.results}>
        {bundles.map(row=><button key={row.name} aria-pressed={flow.name===row.name && flow.group===row.group}
          onClick={()=>setFlow({...row,channel:1,secondChannel:null})}>
          {row.name}<small>{[row.device,row.source,'Multicast',describe(row)].filter(Boolean).join(' · ')}</small>
        </button>)}
      </div>}
      {unicast && !scanning && <p className={styles.patch}><b>{flow.receiver && flow.receiver.device+' RX '+flow.receiver.rx+' ← '}{flow.device}</b> · {flow.source} · {format(flow)}<br/>
        Input A · TX {flow.channel} · {flow.name}{mix ? '  +  Mix B · TX '+mix.channel+' · '+mix.name : ' · Mono'}</p>}
      {!unicast && !flow.name && tx.length>0 && <p>Choose a patched receiver output or a transmitter channel. Scanning leaves the patch unchanged.</p>}
    </>}
    {error && <p role="alert">{error}</p>}
    {!unicast && (manual || flow.name) && !scanning && <div className={styles.row}>
      <label>Input channel<select value={flow.channel} onChange={e=>{
        const n = Number(e.target.value)
        update({channel:n,secondChannel:flow.secondChannel===n ? null : flow.secondChannel})
      }}>{options.map(n=><option key={n} value={n}>Channel {n}</option>)}</select></label>
      <label>Mix with<select value={flow.secondChannel || ''} onChange={e=>update({secondChannel:Number(e.target.value)||null})}>
        <option value="">None · mono</option>
        {options.filter(n=>n!==flow.channel).map(n=><option key={n} value={n}>Channel {n}</option>)}
      </select></label>
    </div>}
    {valid && <DanteMonitor key={JSON.stringify([address,flow])} route={{...flow,address}} record={record} busy={busy} setMonitoring={setMonitoring}/>}
    <footer>
      {!listen && audioDeviceId===DANTE_INPUT && <button className={styles.reset} onClick={()=>{setAudioDeviceId(null);close()}}>Use system input</button>}
      <button className={ui.btnSecondary} onClick={close}>Cancel</button>
      <button className={ui.btnPrimary} disabled={!valid || scanning || busy} onClick={apply}>{listen?'Listen to Dante':'Use Dante'}</button>
    </footer>
  </dialog>
}
