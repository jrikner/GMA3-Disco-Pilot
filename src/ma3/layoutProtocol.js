import { layoutIdentity, layoutTiles, layoutMacroCount, TILES } from './liveLayout.js'

export const LEASE_MS = 4000
export const nonce = () => crypto.randomUUID().replaceAll('-', '')
export const validId = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)
export function poolNumber(value) {
  return /^\d{1,4}$/.test(String(value)) ? Number(value) : null
}
export function validLayoutRecord(record) {
  const slot = n => Number.isSafeInteger(n) && n > 0 && n <= 9999
  const block = (rows, length) => Array.isArray(rows) && rows.length === 2 &&
    rows.every(slot) && rows[1] === rows[0] + length - 1
  return record?.protocol === 3 && validId(record.token)
    && [record.slot,record.layout,record.pool].every(slot)
    && Array.isArray(record.available) && record.available.every(k=>typeof k==='string')
    && record.plugin === layoutIdentity(record.available).plugin
    && block(record.macros,layoutMacroCount(record.available)) && block(record.appearances,TILES.length)
    && Array.isArray(record.steps) && record.steps.every(s=>typeof s==='string')
}
export function paired(record, available) {
  return validLayoutRecord(record) && record.status === 'installed'
    && record.plugin === layoutIdentity(available).plugin
}

// Only the guarded entry point installed after byte-for-byte verification.
// Exact grammar is also enforced at the playback boundary.
export function allowedLayoutCommand(command) {
  const match = /^Lua "DPPanel_[a-f0-9]{32}\('(hello [a-f0-9]{32} ((?:\d{1,3}\.){3}\d{1,3}) 9124|sync [a-f0-9]{32} \d{1,16} [1-9]\d{0,14} [0-9]+ [aynr] (.+))'\)"$/.exec(command)
  if (!match || command.length > 1400) return false
  if (match[2]) return match[2].split('.').every(n => Number(n) <= 255)
  const tiles = match[3].split('|')
  return tiles.length === TILES.length && tiles.every((value, i) =>
    value.startsWith((i + 1) + '.') && /^\d+\.[1-5]\.[\w .:,!+\-\/()]{0,24}$/.test(value))
}
export function panel(token, request) {
  if (!validId(token) || !/^[\w .:,!+\-\/()|]+$/.test(request)) throw Error('Invalid panel request.')
  return `Lua "DPPanel_${token}('${request}')"`
}

export function controller({ record, available, host, now = Date.now, session = nonce() }) {
  if (!paired(record, available)) throw Error('Install or reconnect the current layout in Setup.')
  let challenge, frame = 0, lastPress = 0, receipt = 'a', pending, shown, requested = null
  const send = request => {
    const command = panel(record.token, request)
    if (!allowedLayoutCommand(command)) throw Error('Invalid panel frame.')
    return command
  }
  return {
    next(states, force = false) {
      const t = now()
      if (pending && t - pending.at < 1250) return
      if (pending || shown && (t < shown.at || t - shown.at >= LEASE_MS)) {
        challenge = shown = pending = null
        lastPress = frame = 0
        receipt = 'a'
      }
      if (!challenge) {
        requested = t
        return send(`hello ${session} ${host} 9124`)
      }
      const picture = states.join('|')
      if (!force && shown && picture === shown.picture && t - shown.at < 1500) return
      pending = { at: t, picture }
      const list = states.map((state,i) => (i + 1) + '.' + state).join('|')
      return send(`sync ${session} ${challenge} ${++frame} ${lastPress} ${receipt} ${list}`)
    },
    ack(payload) {
      const [id, boot, seq, kind, ...rest] = payload.split(' ')
      if (id !== session) return
      if (seq === '0' && kind === 'challenge' && /^\d{1,16}$/.test(boot) && !challenge && requested != null && now() - requested < 1500) {
        challenge = boot
        requested = null
        return 'pair'
      }
      if (kind === 'error' && !challenge && requested != null) return rest.join(' ')
      if (boot !== challenge || seq !== String(frame) || !pending || now() - pending.at >= 1250) return
      if (kind === 'ok') { shown = pending; pending = null; return 'ok' }
      if (kind === 'error') {
        shown = pending = challenge = null
        return rest.join(' ')
      }
    },
    /** `black`: the app is already in Blackout. */
    press(payload, states, black = false) {
      const [id, boot, seq, serial, action, ...extra] = payload.split(' ')
      if (id !== session || boot !== challenge || !/^\d+$/.test(serial) || !Number.isSafeInteger(+serial)
        || +serial <= lastPress || extra.length || !layoutTiles(available).some(t => action && t.action === action)) return
      lastPress = +serial
      // Going dark is always wanted, whatever the picture showed. Everything else, and coming back, needs a current one.
      const dark = action === 'blackout' && !black
      const valid = dark || shown && !pending && seq === String(frame) && now() >= shown.at && now() - shown.at < LEASE_MS &&
        shown.picture === states.join('|')
      receipt = valid ? 'y' : 'n'
      shown = null // one press per acknowledged picture, even on a lost receipt
      return valid ? action : false
    },
  }
}
