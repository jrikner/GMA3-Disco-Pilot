import React, { useMemo, useState } from 'react'
import { denyAll, effectiveGroup, inspectSource, patchKey, permissionKeys } from '../fixtures/routes.js'
import { buildRecipePlan } from '../ma3/showPlan.js'
import { recipeLines } from '../ma3/recipePolicy.js'
import { groupRef } from '../ma3/commands.js'
import * as consoleClient from '../osc/client.js'
import { importShow } from '../ma3/importShow.js'
import { recommendGroups } from '../ma3/recommend.js'
import useStore from '../store/appState.js'
import styles from './Wizard.module.css'

const titles = {pt:'Aim',motion:'Relative motion',dimmer:'Dimmer',flash:'Hit and fast dimmer',rgb:'RGB',colorWheel:'Wheel / CMY',
  zoom:'Zoom',iris:'Iris',prism:'Prism',frost:'Frost',gobo:'Gobo'}
const requires = key => ({motion:'pt',flash:'dimmer'})[key] || key
const labels = keys => keys.map(k=>titles[k]).join(', ') || 'None'

function preview(session, name) {
  const plan = buildRecipePlan(session)
  if (!plan.script.length) return {rows:[],warnings:plan.warnings}
  let emitted
  try { emitted=recipeLines(plan.script) }
  catch (e) { return {rows:[],warnings:[e.message]} }
  const rows = Object.entries(plan.sequences).flatMap(([role,no])=>{
    const cues = Object.entries(emitted[no] || {}).flatMap(([cue,lines])=>lines
      .filter(line=>groupRef(line.group)===groupRef(name))
      .map(line=>cue+' → '+line.preset+(line.matricks?' · MAtricks '+line.matricks:'')))
    return cues.length ? [{role,no,cues}] : []
  })
  return {rows,warnings:plan.warnings.filter(w=>w.includes(name)||w.includes('distinct colour')||w.includes('White'))}
}

// Edits are local until Apply. Reject both a stale draft and a late inspector reply.
export default function FixtureRoutes({group,session}) {
  const [opened,open]=useState(false)
  const [draft,setDraft]=useState(null)
  const [undo,setUndo]=useState(null)
  const [seq,setSeq]=useState('')
  const [cue,setCue]=useState('')
  const [readResult,setResult]=useState(null)
  const socket=consoleClient.getStatus().connectionId
  const source=readResult?.session===session && readResult.socket===socket ? readResult.source : null
  const setSource=source=>setResult({source,session,socket})
  const [busy,reading]=useState(false)
  const name=group.maGroupName
  const g=draft?.group || group
  const active=effectiveGroup(g)
  const positions=draft?.positions || session.show.groupPositions || {}
  const own=Object.hasOwn(positions,name)
  const aim=own ? positions[name] : session.show.positionPreset
  const change=(patch={},next=positions)=>setDraft({group:{...g,...patch},positions:next,initial:draft?.initial||session})
  const member=(sf,patch)=>change({permissions:denyAll(),memberChoices:{...g.memberChoices,[sf]:{...g.memberChoices?.[sf],...patch}}})
  const classify=patch=>change({...patch,permissions:denyAll()})
  const candidate=useMemo(()=>({...session,fixtureGroups:session.fixtureGroups.map(x=>x===group?g:x),
    show:{...session.show,groupPositions:positions}}),[session,group,g,positions])
  const result=useMemo(()=>opened?preview(candidate,name):null,[candidate,name,opened])
  const before=useMemo(()=>draft && opened?preview(session,name):null,[draft,session,name,opened])
  function apply() {
    if (useStore.getState().session!==draft?.initial) return
    const store=useStore.getState()
    store.updateSession({fixtureGroups:candidate.fixtureGroups,show:candidate.show,builtAt:null,builtLibrary:null})
    setUndo({group,positions:session.show.groupPositions || {},initial:useStore.getState().session})
    setDraft(null)
    setSource(null)
  }
  async function inspect() {
    const n=Number(seq), c=Number(cue)
    if (![n,c].every(x=>Number.isSafeInteger(x)&&x>0&&x<=9999)) return setSource({error:'Enter numbers from 1 to 9999.'})
    if (!consoleClient.matchesDestination(useStore.getState().osc)) return setSource({error:'Test this destination first.'})
    reading(true)
    setSource(null)
    try {
      const result=await importShow({seqFrom:n,seqTo:n})
      if (useStore.getState().session!==session || socket!==consoleClient.getStatus().connectionId ||
          !consoleClient.matchesDestination(useStore.getState().osc)) return
      if (!result.success) return setSource({error:result.error})
      const read=recommendGroups(result.dump).find(r=>r.no===g.evidence?.no)
      if (!read || patchKey(read)!==patchKey(g)) return setSource({error:'Patch changed. Import again.'})
      setSource(inspectSource(result.dump,n,c,g))
    } catch (e) {setSource({error:e.message})}
    finally {reading(false)}
  }
  return <details aria-label={'Routes for '+name} className={styles.advanced} onToggle={e=>{if(e.target===e.currentTarget) open(e.currentTarget.open)}}>
    <summary>Routing and protection · {active.hazard?'Held · '+active.hazardReason:'Aim '+(aim||'none')}</summary>
    {opened && <>
      <p className={styles.hint}>Detected {g.detected?.fixtureType || g.fixtureType} · {g.hazardReason || (g.evidence?'selected console channels':'manual setup, needs a console check')}. Changing classification clears permissions. Re-enable only the intended functions.</p>
      <div className={styles.row}>
        <label>Classification <select value={g.effect==null?'auto':g.effect?'fx':'light'} onChange={e=>classify({effect:e.target.value==='auto'?undefined:e.target.value==='fx'})}>
          <option value="auto">Detected · {g.hazard?'Effects':'Lighting'}</option><option value="light">Lighting</option><option value="fx">Effects</option>
        </select></label>
        <label><input type="checkbox" checked={!!g.protected} onChange={e=>classify({protected:e.target.checked})}/> Protect entire group</label>
        {g.reviewRequired && <button className={styles.btnSecondary} onClick={()=>classify({reviewRequired:false})}>I reviewed the changed patch</button>}
      </div>
      {g.evidence && <details><summary>Inspect {g.evidence.count} members and subfixtures</summary>
        {g.evidence.members.map(m=>{
          const choice=g.memberChoices?.[m.sf] || {}
          return <div key={m.sf}>
            <p>Fixture {m.fid} / {m.sf} · {m.type} · {m.mode} · {m.reason || (m.unknown?'Unknown load':'Lighting')} · {m.attrs.join(', ')}</p>
            <label>Override <select value={choice.effect?'fx':choice.lighting?'light':'auto'} onChange={e=>classify({
              memberChoices:{...g.memberChoices,[m.sf]:{...choice,effect:e.target.value==='auto'?undefined:e.target.value==='fx',lighting:e.target.value==='light'}}})}>
              <option value="auto">Detected</option><option value="light">Verified lighting</option><option value="fx">Effects</option>
            </select></label>
            <label><input type="checkbox" checked={!!choice.protected} onChange={e=>member(m.sf,{protected:e.target.checked})}/> Protect</label>
            {permissionKeys.filter(k=>m.capabilities?.[k]).map(k=><label key={k}>
              <input type="checkbox" checked={choice.capabilities?.[k]!==false} onChange={e=>member(m.sf,{capabilities:{...choice.capabilities,[k]:e.target.checked}})}/>{titles[k]}</label>)}
          </div>
        })}
      </details>}
      <p className={styles.hint}>Detected capabilities · {labels(permissionKeys.filter(k=>g.detected?.attributes?.[k]))}</p>
      <p className={styles.hint}>Allow Disco Pilot to control these functions. Unchecked functions stay with the desk.</p>
      <div className={styles.capabilities}>{permissionKeys.map(k=>{
        const supported=g.attributes[requires(k)] && active.attributes[requires(k)]!==false
        const available=g.attributes[requires(k)] && (!g.evidence || g.evidence.members.every(m=>m.capabilities?.[requires(k)] &&
          g.memberChoices?.[m.sf]?.capabilities?.[requires(k)]!==false)) && (!['motion','flash'].includes(k) || supported)
        return <label key={k} className={styles.checkboxLabel}><input type="checkbox" disabled={!available || active.hazard}
          checked={!!available && !!supported && active.attributes[k]!==false && !active.hazard}
          onChange={e=>change({permissions:{...g.permissions,[k]:e.target.checked}})}/>{titles[k]}</label>
      })}</div>
      <label>Base aim and cycle <select value={own?(aim?'explicit':'none'):'inherit'} onChange={e=>{
        const next=Object.assign(Object.create(null),positions)
        if (e.target.value==='inherit') delete next[name]
        else next[name]=e.target.value==='none'?'':session.show.positionPreset||' '
        change({source:undefined},next)
      }}><option value="inherit">Inherited · {session.show.positionPreset || 'none'}</option>
        <option value="none">None</option><option value="explicit">Explicit</option></select></label>
      {own && <input className={styles.input} aria-label={'Aim presets for '+name} value={aim} placeholder="2.11, 2.12" onChange={e=>change({source:undefined},{...positions,[name]:e.target.value})}/>}
      <details><summary>Inspect a recipe source · read only</summary>
        <label>Sequence <input size="5" disabled={busy} value={seq} onChange={e=>{setSeq(e.target.value);setSource(null)}}/></label>
        <label>Cue <input size="5" disabled={busy} value={cue} onChange={e=>{setCue(e.target.value);setSource(null)}}/></label>
        <button className={styles.btnSecondary} disabled={busy||!g.evidence} onClick={inspect}>Read original source</button>
        {source?.error && <p role="alert">{source.error}</p>}
        {source?.preset && <button className={styles.btnSecondary} onClick={()=>{
          if (socket!==consoleClient.getStatus().connectionId || !consoleClient.matchesDestination(useStore.getState().osc)) return setSource(null)
          if (source.preset.startsWith('2.')) change({source},{...positions,[name]:source.preset})
          else change({colourSource:source})
        }}>Use original preset {source.preset}</button>}
      </details>
      {[g.source,g.colourSource].filter(Boolean).map(s=><p key={s.preset}>Sequence {s.sequence} cue {s.cue} → {s.preset}</p>)}
      {g.colourSource && <button onClick={()=>change({colourSource:undefined})}>Clear colour override</button>}
      <p>{before && 'Before · '+(before.rows.map(r=>r.role+' '+r.no).join(', ')||'held')+' → '} {result.rows.length?'Disco Pilot · proposed sequence destinations':'Desk control · no generated lines'}</p>
      {before && <details><summary>Review changes to sources and destinations</summary>
        {[...new Set([...before.rows,...result.rows].map(row=>row.role))].map(role=>{
          const old=before.rows.find(row=>row.role===role), next=result.rows.find(row=>row.role===role)
          if (JSON.stringify(old)===JSON.stringify(next)) return null
          const text=row=>row?'Sequence '+row.no+' · '+row.cues.join(', '):'Desk'
          return <p key={role}>{role} · {text(old)} → {text(next)}</p>
        })}
      </details>}
      {result.rows.map(r=><details key={r.role}><summary>{r.role} · Sequence {r.no} · {r.cues.length} references</summary><p>Cue → preset · {r.cues.join(', ')}</p></details>)}
      {result.warnings.map((w,i)=><p key={i} className={styles.hint}>{w}</p>)}
      <div className={styles.row}>
        <button className={styles.btnSecondary} onClick={()=>change({effect:undefined,protected:false,memberChoices:{},permissions:g.hazard || g.evidence?.members.some(m=>m.unknown || m.effect) ? denyAll():{},
          attributes:g.detected?.attributes||g.attributes,fixtureType:g.detected?.fixtureType||g.fixtureType,source:undefined,colourSource:undefined},Object.fromEntries(Object.entries(positions).filter(([key])=>key!==name)))}>Reset decisions</button>
        <button className={styles.btnSecondary} disabled={!draft} onClick={()=>setDraft(null)}>Cancel</button>
        <button className={styles.btnSecondary} disabled={undo?.initial!==session} onClick={()=>setDraft(undo)}>Undo to preview</button>
        <button className={styles.btnSecondary} disabled={draft?.initial!==session} onClick={apply}>Apply routes</button>
      </div>
      {draft && draft.initial!==session && <p role="alert">Setup changed. Cancel and review this group again.</p>}
    </>}
  </details>
}
