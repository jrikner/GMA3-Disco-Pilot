import { rigKey } from '../engine/calibration.js'
import { COLOUR_POOL, DIMMER_POOL, MOVEMENT_POOL, MATRICKS_POOL } from '../engine/looks.js'

// A rekordbox number is local to the media. Match across decks by credit and
// complete beat grid. Keep titles, addresses and media IDs out of storage.
function fingerprint(text) {
  let a = 2166136261, b = 5381
  for (let i = 0; i < text.length; i++) {
    const n = text.charCodeAt(i)
    a = Math.imul(a ^ n, 16777619)
    b = Math.imul(b, 33) ^ n
  }
  return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36)
}

export function songKey({title, artist, grid}) {
  if (!title || !grid?.length) return null
  const name = [title, artist || ''].map(s => s.normalize('NFC').trim().toLowerCase())
  return fingerprint(JSON.stringify([name, grid.map(p => [p.ms,p.beat])]))
}

const scopes = new WeakMap()
export function memoryKey(session, song) {
  if (!song || !session) return null
  if (!scopes.has(session)) scopes.set(session, fingerprint(JSON.stringify([
    'visible-v2',session.name, rigKey(session),session.fixtureGroups,session.show?.colorMode,session.show?.colorPresets,session.show?.presetEvidence, session.show?.positionPreset, session.show?.groupPositions,
    session.avoidColors, session.emphasizeColors, session.show?.colourPresets, session.show?.library ?? 'full',
    ...(session.show?.wada?.enabled ? [session.show.wada,session.show.colorMode,session.show.colorPresets] : []),
  ])))
  return scopes.get(session) + '/' + song
}

// No numeric cue addresses, positions, flash settings, intensities or commands.
export function cleanLook(value) {
  const valid = (pool, id) => pool.some(item => item.id === id)
  if (!value || !valid(COLOUR_POOL,value.colour) || (value.movement!==null && !valid(MOVEMENT_POOL,value.movement)) ||
      (value.dimmer!==null && !valid(DIMMER_POOL,value.dimmer)) || !valid(MATRICKS_POOL,value.variant)) return null
  const { colour, movement, dimmer, variant, dimmerVariant = variant } = value
  if (!valid(MATRICKS_POOL,dimmerVariant)) return null
  return { colour, movement, dimmer, variant,
    ...(dimmer && dimmerVariant !== variant ? {dimmerVariant} : {}) }
}

export function captureLook(stage) {
  if (!stage.running || stage.listening || stage.blackout || stage.white || stage.frozen ||
      stage.hold || stage.inDrop || !stage.program || !stage.layers) return null
  return cleanLook({colour:stage.layers.colour, movement:stage.layers.movement?.form ?? null,
    dimmer:stage.layers.dimmer?.effect ?? null,
    dimmerVariant:stage.layers.dimmer ? stage.shownMatricks?.dimmer ?? stage.program.dimmerVariant : undefined,
    variant:stage.layers.movement ? stage.shownMatricks?.movement ?? stage.program.variant :
      stage.layers.dimmer ? stage.shownMatricks?.dimmer ?? stage.program.variant : stage.program.variant})
}

const storageKey = 'disco-pilot.track-looks.v1'
export function readLooks(storage) {
  try {
    const entries = JSON.parse(storage.getItem(storageKey))
    return Object.fromEntries(entries.slice(-200).filter(e => Array.isArray(e) && typeof e[0] === 'string' &&
      cleanLook(e[1])).map(([k,v]) => [k,cleanLook(v)]))
  } catch { return {} }
}

export function editLooks(storage, key, value) {
  if (!key || (value !== null && !cleanLook(value))) throw Error('This look cannot be saved.')
  const entries = Object.entries(readLooks(storage)).filter(([k]) => k !== key)
  if (value) entries.push([key,cleanLook(value)])
  const kept = entries.slice(-200)
  storage.setItem(storageKey, JSON.stringify(kept))
  return Object.fromEntries(kept)
}
