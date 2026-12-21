import { normalizeCalibration } from '../engine/calibration.js'

const record = value => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const text = v => typeof v === 'string'
const flag = v => typeof v === 'boolean'
const slot = n => Number.isSafeInteger(n) && n > 0 && n <= 9999
const list = (items, test) => Array.isArray(items) && items.every(test)
const map = (obj, test) => record(obj) && Object.values(obj).every(test)
const fields = (obj, shape) => record(obj) && Object.entries(shape).every(([key, test]) =>
  !(key in obj) || obj[key] === undefined || test(obj[key]))
const nullable = test => value => value == null || test(value)
const colour = c => record(c) && text(c.label) && [c.h,c.s,c.l].every(Number.isFinite)
const stage = value => fields(value, {
  groups: groups => map(groups, g => fields(g, {roles:v=>list(v,text), geometry:nullable(record),
    position:nullable(p=>record(p)&&Number.isFinite(p.x)&&Number.isFinite(p.y))})),
  excluded: items => list(items,text),
})
const scalar = v => v == null || ['string','number','boolean'].includes(typeof v)
// Shown and compared as they are in Routing: a nested object there would take the whole step down.
const attributes = v=>record(v) && Object.entries(v).every(([k,x])=>k==='frostOpen'
  ? x==null || x===false || (record(x) && slot(x.set) && flag(x.low)) : x===undefined || flag(x))
const member = m => record(m) && list(m.attrs,text) && fields(m,{fid:scalar,sf:scalar,type:scalar,mode:scalar,reason:scalar,
  unknown:scalar,effect:scalar,capabilities:nullable(attributes),grid:nullable(Array.isArray),ancestors:nullable(Array.isArray)})
const group = value => fields(value, {
  id: id => (text(id) && Boolean(id)) || Number.isFinite(id),
  maGroupName: name => text(name) || Number.isFinite(name),
  fixtureType:text, attributes, permissions:v=>map(v,flag),
  protected:flag, effect:nullable(flag), hazard:flag, hazardReason:scalar, reviewRequired:flag,
  profile:nullable(record), detected:v=>fields(v,{fixtureType:scalar,attributes:record}),
  memberChoices:v=>map(v,m=>fields(m,{effect:flag,protected:flag,lighting:flag,capabilities:c=>map(c,flag)})),
  evidence:nullable(e=>record(e) && list(e.members,member) && Number.isInteger(e.count)),
})
const master = nullable(item=>record(item) && slot(item.no) && item.no<=16 && text(item.name))
const numberingMode = v=>v==='auto'||v==='manual'
const show = value => fields(value,{
  seqStart:slot, matricksStart:slot, exactSlots:flag,
  sequenceMode:numberingMode, manualSequences:v=>map(v,slot),
  matricksMode:numberingMode, manualMatricks:v=>map(v,slot),
  presetMode:numberingMode, manualPresets:v=>map(v,slot),
  sequenceSlots:v=>map(v,slot), matricksSlots:v=>map(v,slot), presetStarts:v=>map(v,slot),
  masterBindings:v=>fields(v,{beat:master,move:master}),
  beatSpeedMaster:v=>slot(v)&&v<=16, moveSpeedMaster:v=>slot(v)&&v<=16,
  positionPreset:text, groupPositions:v=>map(v,text), colorPresets:v=>map(v,text),
  stageProgram:nullable(stage), buildPhasers:flag, liveLayout:flag, holdOnLoss:flag, backupInput:nullable(v=>record(v) && text(v.id) && text(v.label)),
  liveMacroStart:Number.isFinite, liveAppearanceStart:Number.isFinite, liveLayoutNumber:Number.isFinite,
  presetEvidence:nullable(v=>map(v,p=>fields(p,{coverage:rows=>list(rows,r=>Array.isArray(r)&&r.length>=3)}))),
  library:v=>['full','compact'].includes(v), colorMode:v=>['presets','rgb'].includes(v),
})
const performance = value => fields(value, {
  type:v=>['classic','band','dj'].includes(v), noFlash:flag, noStrobe:flag, strobeHz:Number.isFinite,
  locks:v=>map(v,flag), fades:v=>map(v,Number.isFinite), trims:v=>map(v,Number.isFinite),
  night:v=>list(v,p=>fields(p,{name:text,level:Number.isFinite,density:Number.isFinite,effects:flag})),
  direction:nullable(record), motifs:v=>list(v,record), stage:nullable(stage),
})
const pair = v=>list(v,slot)&&v.length===2&&v[1]>=v[0]
const layout = o => record(o) && (o.protocol!==3 || (pair(o.macros) && pair(o.appearances) && slot(o.pool) && slot(o.slot) && slot(o.layout) && list(o.steps,text))) && fields(o, {layout:slot, token:text,macros:v=>list(v,slot),appearances:v=>list(v,slot),
  available:v=>list(v,text),endpoint:text,show:text})
const inventory = o => fields(o, {id:text,show:text,endpoint:text,protectedScript:text,
  retained:v=>list(v,text),targets:t=>map(t,v=>list(v,x=>fields(x,{name:text})))})
const sessionFields = {
  name:text, fixtureGroups:rows=>list(rows,group),
  avoidColors:v=>list(v,colour), emphasizeColors:v=>list(v,colour), tonightContexts:v=>list(v,text),
  performance:nullable(performance), calibration:nullable(normalizeCalibration), show,
  builtAt:nullable(Number.isFinite), builtLibrary:nullable(text), buildInventory:nullable(inventory),
  layoutInventory:nullable(layout), layoutHistory:v=>list(v,layout), actions:nullable(record),
}
const pick = (value,keys) => Object.fromEntries(keys.filter(k=>Object.hasOwn(value,k)).map(k=>[k,value[k]]))

export function normalizeSetup(input) {
  if (!fields(input,sessionFields) || !Array.isArray(input.fixtureGroups)) throw Error('Invalid setup. Check fixture, routing and performance values.')
  const session=pick(input,Object.keys(sessionFields))
  const ids=new Set(), names=new Set()
  session.fixtureGroups=input.fixtureGroups.map((g,i)=>{
    const id=g.id ?? 'legacy-'+(i+1)
    const name=String(g.maGroupName ?? '').trim().toLowerCase()
    if (ids.has(String(id)) || (name && names.has(name))) throw Error('Duplicate fixture group or identifier at row '+(i+1)+'.')
    ids.add(String(id))
    names.add(name)
    // Legacy rows without capabilities require review. Do not infer permissions.
    return {...g,id,maGroupName:String(g.maGroupName ?? ''),...(g.attributes ? {} : {attributes:{dimmer:false},reviewRequired:true})}
  })
  return session
}

export function readProfile(data) {
  if (!record(data) || (data.version != null && (!Number.isInteger(data.version) || data.version<0 || data.version>3)))
    throw Error('Unsupported setup version. Open a compatible copy.')
  if(data.version===3 && Array.isArray(data.session?.fixtureGroups)){
    const missing=data.session.fixtureGroups.findIndex(g=>String(g?.maGroupName??'').trim() &&
      (!record(g.attributes) || !['dimmer','rgb','pt','zoom','colorWheel','strobe','frost','iris','gobo','prism'].some(k=>flag(g.attributes[k]))))
    if(missing>=0)throw Error('Missing fixture capabilities in row '+(missing+1)+'. Repair that group before opening.')
  }
  const session=normalizeSetup(data.session)
  for(const key of ['liveLayoutNumber','liveMacroStart','liveAppearanceStart']){
    if(session.show?.[key]!==undefined && session.show[key]!==0 && !slot(session.show[key])) throw Error('Invalid layout number. Use whole numbers from 0 to 9999.')
  }
  return session
}

export function durableFields(state) {
  if (!fields(state, {
    osc:v=>fields(v,{host:text,port:p=>Number.isSafeInteger(p)&&p>0&&p<=65535,prefix:text}),
    audioDeviceId:nullable(text), danteRoute:nullable(record),inputGain:Number.isFinite,
    manualInputGain:Number.isFinite,autoInputGain:flag,profileName:nullable(text),
  })) throw Error('Invalid application settings.')
  return {
    ...pick(state,['audioDeviceId','danteRoute','inputGain','manualInputGain','autoInputGain','profileName']),
    session:normalizeSetup(state.session),
    osc:pick(state.osc || {},['host','port','prefix']),
  }
}
