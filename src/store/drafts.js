import { normalizeSetup } from './validateSetup.js'

const single = 'disco-pilot.previous-draft' // one draft, from versions before the list
const key = 'disco-pilot.previous-drafts'
const KEEP = 5

function stored(storage) {
  let drafts = []
  try { drafts = JSON.parse(storage.getItem(key)) } catch { /* unreadable: start again */ }
  if (Array.isArray(drafts)) return drafts
  const old = storage.getItem(single)
  try { return old ? [JSON.parse(old)] : [] } catch { return [] }
}

/** Keep this draft in front of the last four. When storage is full the oldest go first, never this one. */
export function protectDraft(storage, session, profileName) {
  const draft = { session: normalizeSetup(session), profileName, at: Date.now() }
  const same = JSON.stringify(draft.session)
  let drafts = [draft, ...stored(storage).filter(d => JSON.stringify(d?.session) !== same)].slice(0, KEEP)
  for (; drafts.length; drafts = drafts.slice(0, -1)) {
    const snapshot = JSON.stringify(drafts)
    try { storage.setItem(key, snapshot) } catch { continue }
    if (storage.getItem(key) === snapshot) { storage.removeItem?.(single); return }
  }
  throw Error('Could not protect this draft. Save a separate copy before replacing it.')
}

/** Newest first. A damaged one is left out and does not hide the others. */
export function previousDrafts(storage) {
  return stored(storage).flatMap(d => {
    try { return [{ session: normalizeSetup(d.session), name: d.profileName || d.session.name?.trim() || 'Previous draft', at: d.at, draft: true }] }
    catch { return [] }
  })
}
