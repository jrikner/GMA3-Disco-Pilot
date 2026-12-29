// Stable within one patch. Include order and grid because MAtricks is selection-sensitive.
// sf is the selected subfixture, fid its root. Protect the whole family on overlap.
export function patchKey(group) {
  const e = group.evidence
  return e ? JSON.stringify([e.show, e.pool, e.no, e.members.map(m =>
    [m.fid,m.sf,m.grid,m.type,m.mode,m.attrs,m.frost,m.patch,m.ancestors??[],!!m.ancestryIncomplete])]) : null
}

export function memberProblem(group) {
  if (!group.evidence) return ''
  const {members, count} = group.evidence
  if (!members.length || members.length !== count || new Set(members.map(m => m.sf)).size !== count) return 'Incomplete or duplicate selection'
  for (const m of members) {
    const id = 'Fixture ' + (m.fid || '?') + ' / ' + m.sf
    if (missingFamily(m)) return id + ' · missing fixture ancestry'
    if (!m.fid || !Number.isSafeInteger(m.sf) || !m.mode || !m.type || !m.attrs?.length || m.incomplete) return id + ' · incomplete mode or channels'
    const decision = group.memberChoices?.[m.sf]
    if (decision?.protected) return id + ' · protected'
    if (decision?.effect ?? m.effect) return id + ' · ' + (m.reason || 'treated as effects')
    if (m.unknown && !decision?.lighting) return id + ' · unknown load, review lighting identity'
  }
  return ''
}

export function effectiveGroup(group) {
  const attributes = {...group.attributes}
  const permissions = group.permissions || {}
  // Editing the group cannot create a missing channel on a member.
  // Member overrides can restrict the selection, never broaden its patch evidence.
  if (group.evidence && attributes.dimmer!==true) attributes.dimmer=false
  for (const key of Object.keys(attributes)) {
    if (permissions[key] === false || group.evidence?.members.some(m =>
      group.memberChoices?.[m.sf]?.capabilities?.[key] === false ||
      (permissionKeys.includes(key) && !['motion','flash'].includes(key) && m.capabilities?.[key]!==true))) attributes[key] = false
  }
  if (permissions.dimmer === false) attributes.dimmer = false
  if (permissions.motion === false) attributes.motion = false
  if (permissions.flash === false) attributes.flash = false
  const reason = group.reviewRequired ? 'Patch changed · review before use'
    : group.protected ? 'Protected by operator'
    : (group.effect ?? group.hazard) ? group.hazardReason || 'Marked as effects'
    : memberProblem(group)
  return {...group, attributes, hazard:Boolean(reason), hazardReason:reason}
}

export function reviewedGroup(group, prior) {
  if (!prior || !group.evidence) return group
  if (patchKey(group) !== patchKey(prior)) return {...group,reviewRequired:true,permissions:denyAll(group)}
  return {...prior, evidence:group.evidence, maGroupName:group.maGroupName,
    hazard:group.hazard, hazardReason:group.hazardReason, detected:group.detected}
}

export const permissionKeys = ['dimmer','flash','pt','motion','rgb','colorWheel','iris','zoom','frost','prism','gobo']
export function denyAll() {
  return Object.fromEntries(permissionKeys.map(k=>[k,false]))
}

/** The capability boxes in Lights. An attribute that is off is never used, so un-ticking needs no permission
 * change. Ticking allows the function again, except on a group that is blocked as a whole until reviewed. */
export function tickCapability(group, key, on) {
  const permissions = {...group.permissions}
  if (on && !permissionKeys.every(k=>permissions[k]===false)) delete permissions[key]
  return {...group, attributesCustomized:true, permissions, attributes:{...group.attributes,[key]:on}}
}

function missingFamily(m) {
  return !m.fid || m.ancestryIncomplete || (m.ancestors!=null &&
    (!Array.isArray(m.ancestors) || m.ancestors.some(id=>!id)))
}

function family(m) {
  const values=[m.fid,...(m.ancestors||[])]
  // Some releases expose a dotted subfixture path, others give a local
  // numeric FID. Read the actual ancestors and compare normalized roots too.
  return ['sf:'+m.sf,...values.flatMap(id=>{
    const value=String(id).trim()
    return [value,value.split('.')[0]].map(fid=>'fid:'+(/^[0-9]+$/.test(fid)?Number(fid):fid))
  })]
}

export function intersects(a,b) {
  const left=a.evidence?.members, right=b.evidence?.members
  if (!left || !right) return null
  if (left.length!==a.evidence.count || !left.length || left.some(missingFamily)) return 'unknown (incomplete held selection)'
  const keys=new Set(left.flatMap(family))
  for (const member of right) {
    if (missingFamily(member)) return 'unknown (incomplete ancestry)'
    const shared=family(member).find(k=>keys.has(k))
    if (shared) return shared.replace(/^fid:/,'')
  }
  return null
}

// Only accept absolute, static values for the requested attribute family.
// Selective data must reach each selected subfixture, not just another of the same type.
export function presetProblem(group, ref, evidence) {
  if (!group.evidence) return ''
  const p = evidence?.[ref]
  const aim = ref.startsWith('2.')
  const reason = group.maGroupName + ' · ' + ref + ' · '
  if (!p || p.invalid || !p.coverage?.length) return reason+'unreadable, mixed or relative preset'
  for (const m of group.evidence.members) {
    const rows = p.coverage.filter(([sf,,,ti]) => /^(Universal)$/i.test(p.m) ||
      (/^Global$/i.test(p.m) && ti === m.ti) || (/^Selective$/i.test(p.m) && sf === m.sf))
    const names = new Set(rows.filter(r=>Number.isFinite(r[2])).map(r=>r[1]))
    const allowed = name => aim ? ['Pan','Tilt'].includes(name)
      : (group.attributes.rgb && /^ColorRGB_[RGBW]$/.test(name)) ||
        (group.attributes.colorWheel && /^(Color[12]|ColorRGB_[CMY])$/.test(name))
    if (!names.size || rows.some(r=>!Number.isFinite(r[2]) || !allowed(r[1]) || !m.attrs.includes(r[1])) ||
      (aim && !(names.has('Pan') && names.has('Tilt')))) return reason+'incompatible with fixture '+m.fid+' / '+m.sf
  }
  return ''
}

export function whiteSource(p) {
  if (!p?.coverage?.length || p.invalid) return false
  const entries = new Map()
  for (const [sf,name,value] of p.coverage) {
    if (!/^ColorRGB_[RGBW]$/.test(name) || !Number.isFinite(value)) return false
    if (!entries.has(sf)) entries.set(sf,{})
    entries.get(sf)[name]=value
  }
  return [...entries.values()].every(({ColorRGB_R:r,ColorRGB_G:g,ColorRGB_B:b,ColorRGB_W:w}) =>
    r===g && g===b && (r>0 || w>0))
}

export function inspectSource(dump, sequence, cue, group) {
  const seq = dump?.seq?.filter(s=>s.no===sequence)
  const cues = seq?.[0]?.recipe?.filter(c=>c.cue===cue)
  const part = cues?.[0]?.parts?.[0]
  const line = part?.lines?.[0]
  const error = 'Need one untracked part with one original position or colour preset for this group, without commands, direct values or modifiers.'
  if (seq?.length!==1 || seq[0].tracking!==false || cues?.length!==1 || cues[0].parts.length!==1 ||
      part?.part!==0 || part.timing!=='default' || part.cooked!==true || part.direct!==0 || part.command!=='' || !Array.isArray(part.lines) || part.lines.length!==1 ||
      !line || Object.keys(line).some(k=>!['group','preset','matricks'].includes(k)) ||
      !group.evidence || line?.group!==group.evidence.no || !/^[24]\.[1-9]\d*$/.test(line?.preset) || line.matricks!==0) return {error}
  const proof = presetEvidence(dump)
  const effective=effectiveGroup(group)
  if (effective.hazard || (line.preset.startsWith('2.') && !effective.attributes.pt)) return {error:'Review protection and permissions first.'}
  const problem = presetProblem(effective,line.preset,proof)
  return problem ? {error:problem} : {sequence,cue,group:line.group,preset:line.preset}
}

export function presetEvidence(dump) {
  return Object.fromEntries(['pos','color'].flatMap(key=>(dump[key]||[]).map(p=>[(key==='pos'?'2.':'4.')+p.no,p])))
}

// Bind target calibration to the exact measured source, independently of
// the fixture mount. A re-recorded preset invalidates only its angles.
export function targetKey(session,ref) {
  const p=session.show?.presetEvidence?.[ref]
  return p ? JSON.stringify([p.m,p.coverage]) : null
}
