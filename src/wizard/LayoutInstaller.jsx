import React, { useEffect, useRef, useState } from 'react'
import * as osc from '../osc/client.js'
import { pingConsole } from '../ma3/importShow.js'
import { ensureUninstaller } from '../ma3/uninstall.js'
import { nonce, paired, panel, poolNumber, validLayoutRecord } from '../ma3/layoutProtocol.js'
import {
  BUILT_ADDRESS, LIVE_PORT, layoutIdentity, layoutTiles, liveConfig, installCommands,
  parsePreview, previewLayout, pluginSource, pluginXml,
} from '../ma3/liveLayout.js'
import styles from './Wizard.module.css'

const fields = [
  ['liveMacroStart','Macro start','macroStart'],
  ['liveAppearanceStart','Appearance start','appearanceStart'],
  ['liveLayoutNumber','Layout number','layout'],
]
const describe = r => `Layout ${r.layout} · Plugin ${r.slot} · Macros ${r.macros.join('–')} · Appearances ${r.appearances.join('–')}`

export default function LayoutInstaller({show, plan, exclusive, current, session, updateSession, endpoint,
  updateShow, layoutState, setLayoutState, stopRef, ready, running, exporting, exportPair, exportFeedback}) {
  const [draft,setDraft] = useState({})
  const [proposed,setProposed] = useState(null)
  const [diagnosis,setDiagnosis] = useState(null)
  const stopTest = useRef(null)
  useEffect(() => () => stopTest.current?.(),[])
  const config = liveConfig(show,plan)
  const identity = layoutIdentity(config.available)
  const key = JSON.stringify([config,endpoint])
  const checked = proposed?.key === key ? proposed.record : null
  const record = session.layoutInventory
  const history = Array.isArray(session.layoutHistory) ? session.layoutHistory : []
  const safeHistory = history.filter(validLayoutRecord)
  const same = r => validLayoutRecord(r) && r.endpoint === endpoint && r.plugin === identity.plugin
  const retry = history.findLast(r => same(r) && r.status === 'partial')
  const valid = fields.every(([name,,prop])=>poolNumber(draft[name] ?? config[prop]) != null)
  const disabled = !ready || running || layoutState?.busy || !valid
  const operation = (verb,target,proof='') => exclusive(async () => {
    stopTest.current?.()
    setLayoutState({busy:true})
    const api = window.electronAPI
    const ping = await pingConsole({action:'build'})
    const status = osc.getStatus()
    if (!current() || !ping.success || ping.preview !== false || !ping.show || !status.peer) throw Error(ping.error || 'Confirm the console and leave Preview.')
    if (target && (target.endpoint !== endpoint || target.show !== ping.show)) throw Error('This installation belongs to another destination or show.')
    const id = nonce()
    const host = ping.replyHost || status.replyHost
    const installing = verb === 'build'
    let work = target && {...target,steps:[...(target.steps || [])]}
    const save = (extra={}) => updateSession({layoutHistory:[...history.filter(r=>r?.token!==work.token),{...work,steps:[...work.steps]}],...extra})
    const listening = await api.oscStartReceive({port:LIVE_PORT})
    if (!listening?.success) throw Error(listening?.error || 'No layout reply listener.')
    let commands
    if (verb === 'preview') commands = previewLayout({host,id,show:ping.show,config})
    else if (installing) {
      await ensureUninstaller(ping.show)
      if (!current() || stopRef.current) throw Error('Stopped before layout installation.')
      commands = installCommands({host,id,show:ping.show,config:{...config,token:target.token},record:target})
      work.status = 'partial'
      save()
    } else commands = [panel(target.token,`${verb} ${id} ${host} ${LIVE_PORT} ${target.macros[0]} ${target.appearances[0]} ${target.layout} ${proof}`)]
    let settle,timer,testing = false
    const answer = new Promise(resolve=>{settle=resolve})
    const listener = api.onOscReceived(({address,args,from})=>{
      if (!current() || status.peer !== from?.replace(/^::ffff:/,'') || address !== BUILT_ADDRESS) return
      const value = String(args?.[0] || '')
      if (!value.startsWith(id+' ')) return
      const text = value.slice(id.length+1)
      if (text.startsWith('step ') && installing) {
        work.steps.push(text.slice(5))
        setLayoutState({busy:true,message:'Confirmed ' + text.slice(5)})
      } else if (text.startsWith('key ') && verb === 'test') {
        setDiagnosis(d=>({...d,keys:[...new Set([...(d?.keys || []),text.slice(4)])]}))
      } else settle(text)
    })
    try {
      const sent = await osc.runScript(commands,{intervalMs:120,shouldStop:()=>stopRef.current || !current()})
      if (!sent.success) throw Error(sent.error || 'Stopped. Check the console before retrying.')
      timer = setTimeout(()=>settle('error No layout reply. Inspect console history before retrying.'),8000)
      const result = await answer
      if (!current()) throw Error('Console changed.')
      if (result.startsWith('error ')) throw Error(result.slice(6))
      if (verb === 'preview') {
        setProposed({key,record:{...parsePreview(result,{...config,token:nonce()}),endpoint,show:ping.show}})
        setLayoutState(null)
      } else if (installing && result === 'installed') {
        work.status = 'installed'
        save({layoutInventory:work})
        updateShow({liveLayout:true})
        setProposed(null)
        setLayoutState({message:'Installed and source checked. Test visible keys before arming.'})
      } else if (verb === 'test' && result === 'display') {
        testing = true
        setLayoutState({message:'Display receipt only. Press visible keys within four seconds to check the return path. Repeat as needed.'})
        setDiagnosis(d=>({keys:d?.token===target.token ? d.keys : [],token:target.token}))
        const timeout = setTimeout(listener,4200)
        stopTest.current = () => {clearTimeout(timeout); listener()}
      } else if (verb === 'review' && /^ticket \d{16}$/.test(result)) {
        setLayoutState({ticket:result.slice(7),token:target.token})
      } else if (verb === 'remove' && (result === 'removed' || result.startsWith('retained '))) {
        work.status = result === 'removed' ? 'removed' : 'retained'
        save({layoutInventory:null})
        updateShow({liveLayout:false})
        setLayoutState({message:result})
      } else throw Error('Unexpected console reply. Inspect before retrying.')
    } finally {
      clearTimeout(timer)
      if (installing && work.status === 'partial') save()
      if (!testing) listener?.()
    }
  })
  return <section>
    <div className={styles.label}>Live layout on the console</div>
    <p className={styles.hint}>{identity.layout} · Clear selection on the dedicated station. Preview searches forward. Installation also checks the standalone uninstaller. Stop can cancel transfer until the final command reaches the desk.</p>
    <div style={{display:'flex',flexWrap:'wrap',gap:12}}>
      {fields.map(([name,label,prop])=>{
        const value = draft[name] ?? config[prop]
        const invalid = poolNumber(value) == null
        return <label key={name}>{label}
          <input type="text" inputMode="numeric" className={styles.input} value={value} aria-invalid={invalid}
            onChange={e=>{
              const text=e.target.value
              setDraft({...draft,[name]:text})
              setProposed(null)
              if (poolNumber(text)!=null) updateShow({[name]:poolNumber(text)})
            }}/>
          {invalid && <span role="alert">Use 0–9999, whole numbers only.</span>}
        </label>
      })}
    </div>
    <p>0 searches from the first slot.</p>
    <button className={styles.btnSecondary} disabled={disabled || !valid} onClick={()=>operation('preview')}>Preview Layout</button>
    {checked && <p>{describe(checked)} <button className={styles.btnSecondary} disabled={disabled || !valid} onClick={()=>operation('build',checked)}>Install Layout on Console</button></p>}
    {retry && <p>Interrupted · {describe(retry)} · Last receipt {retry.steps?.at(-1) || 'unknown'} <button disabled={disabled} onClick={()=>operation('build',retry)}>Verify and resume</button></p>}
    {record && <p>Saved Layout {record.layout} · {record.show} · {record.endpoint}</p>}
    {record && !paired(record,config.available) && <p role="alert">Legacy or different layer buttons. Controls disabled. Install the current layout.</p>}
    {paired(record,config.available) && <>
      <button className={styles.btnSecondary} disabled={disabled} onClick={()=>operation('build',record)}>Verify and reconnect</button>
      <button className={styles.btnSecondary} disabled={disabled} onClick={()=>operation('test',record)}>Test Layout Sync</button>
      <label><input type="checkbox" checked={Boolean(show.liveLayout)} onChange={e=>updateShow({liveLayout:e.target.checked})}/> Enable remote controls while armed</label>
      <p>Disarm and wait four seconds to transfer control. Open Layout Viewer, switch Setup off and fit all elements.</p>
      {diagnosis?.token===record.token && <p role="status">Received keys · {diagnosis.keys.join(', ') || 'none'}<br/>Unchecked · {layoutTiles(record.available).map(t=>t.action).filter(a=>a&&!diagnosis.keys.includes(a)).join(', ') || 'none'}</p>}
      <button disabled={disabled} onClick={()=>operation('review',record)}>Review layout-only removal</button>
      {layoutState?.ticket && layoutState.token===record.token && <p>{describe(record)}. Keep plugin, files, changed and shared objects.
        <button disabled={disabled} onClick={()=>operation('remove',record,layoutState.ticket)}>Remove this layout within 30 seconds</button></p>}
    </>}
    {layoutState?.error && <p role="alert">{layoutState.error}</p>}
    {layoutState?.message && <p role="status">{layoutState.message}</p>}
    <details><summary>Layout history and plugin files</summary>
      {history.length!==safeHistory.length && <p role="alert">Incomplete or legacy installation records retained. Automatic retry disabled for those records.</p>}
      {safeHistory.map(r=><p key={r.token}>{r.status} · {describe(r)} · {r.show} · {r.endpoint} · {r.steps.length} receipts</p>)}
      <button className={styles.btnSecondary} disabled={exporting || !valid}
        onClick={()=>exportPair(identity.plugin,()=>[pluginSource({config}),pluginXml(undefined,config.available)])}>Export Plugin Files to Downloads</button>
      {exportFeedback(identity.plugin)}
      <p>Export is for inspection. Use Preview and Install to register a controllable generation.</p>
    </details>
  </section>
}
