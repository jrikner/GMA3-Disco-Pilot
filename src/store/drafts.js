import { normalizeSetup } from './validateSetup.js'

const key = 'disco-pilot.previous-draft'
export function protectDraft(storage, session, profileName) {
  const snapshot = JSON.stringify({session:normalizeSetup(session),profileName})
  storage.setItem(key,snapshot)
  if (storage.getItem(key)!==snapshot) throw Error('Could not protect this draft. Save a separate copy before replacing it.')
}
export function previousDraft(storage) {
  const value = storage.getItem(key)
  if (!value) return null
  const draft = JSON.parse(value)
  return {session:normalizeSetup(draft.session),name:draft.profileName || 'Previous draft',draft:true}
}
