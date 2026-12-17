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

export default function DanteInput({close, listen}) {
  const {audioDeviceId, danteRoute, setAudioDeviceId} = useStore()
  const ref = useRef(null)
  const pending = useRef(null)
  const [networks,setNetworks] = useState(null)
  const [address,setAddress] = useState(danteRoute?.address || '')
  const [scanning,setScanning] = useState(false)
  const [flows,setFlows] = useState(null)
  const [error,setError] = useState('')
  const [manual,setManual] = useState(!!danteRoute && !danteRoute.name)
  const [flow,setFlow] = useState(danteRoute || empty)
  const update = patch => setFlow(previous=>({...previous,...patch}))
  function cancelScan() {
    if (pending.current) void api().danteCancel(pending.current).catch(()=>{})
    pending.current = null
  }
  useEffect(()=>{
    const dialog = ref.current
    dialog.showModal()
    let open = true
    api().danteInterfaces().then(rows=>{
      if (!open) return
      setNetworks(rows)
      if (!address && rows.length === 1) setAddress(rows[0].address)
    }).catch(()=>{ if(open) setError('Could not read the network interfaces.') })
    return ()=>{ open = false; cancelScan(); dialog.close() }
  },[])
  const available = !!networks?.some(row=>row.address === address)
  async function scan() {
    cancelScan()
    const id = pending.current = crypto.randomUUID()
    setScanning(true)
    setFlows(null)
    setError('')
    try {
      const result = await api().danteScan(id,address)
      if (pending.current !== id) return
      if (result.error) setError(result.error)
      else setFlows(result.flows)
    } catch { if(pending.current === id) setError('Could not scan this network.') }
    finally {
      if (pending.current === id) { pending.current = null; setScanning(false) }
    }
  }
  const count = Number.isInteger(flow.channels) && flow.channels > 0 && flow.channels <= 64 ? flow.channels : 0
  const options = Array.from({length:count}, (_,i)=>i+1)
  const valid = available && validGroup(flow.group) && (manual || !!flow.name) &&
    BITS.includes(flow.bits) && RATES.includes(flow.sampleRate) && channel(flow.channel,count) &&
    (!flow.secondChannel || (channel(flow.secondChannel,count) && flow.channel !== flow.secondChannel))
  function apply() {
    if (!valid) return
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
    setFlow(value ? {group,sampleRate,bits,channels,channel,secondChannel} : empty)
  }
  return <dialog className={styles.sheet} ref={ref} aria-label="Dante input" onCancel={close}>
    <h2>Dante input</h2>
    <p>Listen to an existing multicast flow over Ethernet. This leaves routing on the transmitter unchanged.</p>
    <label>Network interface
      <select aria-label="Dante network" disabled={!networks?.length} value={available ? address : ''} onChange={e=>{
        cancelScan(); setScanning(false); setAddress(e.target.value); setFlows(null); setFlow(empty); setError('')
      }}>
        <option value="">{!networks ? 'Loading…' : !networks.length ? 'No IPv4 network available' : 'Choose the Dante network'}</option>
        {networks?.map(n=><option key={n.address} value={n.address}>{n.name} · {n.address}</option>)}
      </select>
    </label>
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
        <span>{scanning ? 'Listening for multicast flows…' : flows ? flows.length+' found' : 'Available flows'}</span>
        <button className={ui.btnSecondary} disabled={!available || scanning} onClick={scan}>{flows ? 'Scan again' : 'Scan'}</button>
      </div>
      {flows?.length === 0 && <p role="status">No flows found. Check Ethernet and Local Network access. Unicast channels won’t appear here.</p>}
      {flows?.length > 0 && <div className={styles.results}>
        {flows.map(row=><button key={row.name} aria-pressed={flow.name===row.name && flow.group===row.group}
          onClick={()=>setFlow({...row,channel:1,secondChannel:null})}>
          {row.name}<small>{describe(row)}</small>
        </button>)}
      </div>}
      {flow.name && !flows?.length && <p>Saved flow · {flow.name}<br/>{describe(flow)}</p>}
    </>}
    {error && <p role="alert">{error}</p>}
    {(manual || flow.name) && <div className={styles.row}>
      <label>Input channel<select value={flow.channel} onChange={e=>{
        const n = Number(e.target.value)
        update({channel:n,secondChannel:flow.secondChannel===n ? null : flow.secondChannel})
      }}>{options.map(n=><option key={n} value={n}>Channel {n}</option>)}</select></label>
      <label>Mix with<select value={flow.secondChannel || ''} onChange={e=>update({secondChannel:Number(e.target.value)||null})}>
        <option value="">None · mono</option>
        {options.filter(n=>n!==flow.channel).map(n=><option key={n} value={n}>Channel {n}</option>)}
      </select></label>
    </div>}
    <footer>
      {!listen && audioDeviceId===DANTE_INPUT && <button className={styles.reset} onClick={()=>{setAudioDeviceId(null);close()}}>Use system input</button>}
      <button className={ui.btnSecondary} onClick={close}>Cancel</button>
      <button className={ui.btnPrimary} disabled={!valid || scanning} onClick={apply}>{listen?'Listen to Dante':'Use Dante'}</button>
    </footer>
  </dialog>
}
