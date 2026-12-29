import { TONIGHT_CONTEXTS } from '../profiles/genreProfiles.js'
export const shortcuts={' ':'Tap tempo',b:'Blackout',d:'Drop',f:'Freeze input',n:'Next look',r:'Resend',0:'Auto genre',...Object.fromEntries(TONIGHT_CONTEXTS.map(({label},i)=>[i+1,label])),g:'Downbeat',a:'Arm next drop',w:'All White (hold to flash)',h:'Hold look',e:'Flash accent',l:'Lock tempo to this deck',k:'Next deck'}
const key='disco-performance-keys'
export function shortcutMap(){
  try{return JSON.parse(localStorage.getItem(key))||{}}catch{return {}}
}
export function updateShortcut(action,value){
  const map=shortcutMap()
  if(value && Object.keys(shortcuts).some(k=>k!==action && (map[k]??k)===value)) throw Error('Key in use. Clear the other action first.')
  localStorage.setItem(key,JSON.stringify({...map,[action]:value}))
  globalThis.dispatchEvent?.(new Event('shortcut-change'))
}
export function shortcutFor(key,map=shortcutMap()){
  return map.disabled ? null : Object.keys(shortcuts).find(k=>(map[k]??k)===key)
}

export function keyLabel(action,map=shortcutMap()){
  let key=map.disabled ? '' : map[action]??action
  if(key && shortcutFor(key,map)!==action) key='' // an older remap already uses this key
  return key===' ' ? 'Space' : key?.toUpperCase() || undefined
}
