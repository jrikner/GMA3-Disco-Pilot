import { create } from 'zustand'
import { memoryKey, readLooks, editLooks } from '../djlink/trackMemory.js'
import { endpoint } from '../djlink/liveDeck.js'
import { trackView, updateTrack } from '../djlink/trackData.js'
import useStore from '../store/appState.js'

const idle = { follow: true, looks: {}, status: 'off', tracks: {}, error: '', toggle: null }
export const useTracks = create(() => idle)

export function subscribeTracks(api, generation) {
  if (!api.djTracks || !api.onDjTrack) return () => {}
  let active = true
  const change = patch => { if (active) useTracks.setState(patch) }
  const toggle = async enabled => {
    change({ status: enabled ? 'starting' : 'stopping', tracks: {}, error: '' })
    try {
      const result = await api.djTracks(enabled, generation)
      if (result?.error || !enabled) change({ status: 'off', error: result?.error || '', tracks: {} })
    } catch { change({ status: 'off', error: 'Could not reach the track reader.', tracks: {} }) }
  }
  let looks = {}
  try { looks = readLooks(window.localStorage) } catch { /* storage disabled */ }
  change({ ...idle, looks, toggle })
  const off = api.onDjTrack(packet => {
    if (!active || packet.generation !== generation) return
    if (packet.type === 'stopped') return change({ status: 'off', error: packet.error, tracks: {} })
    const { status, tracks } = useTracks.getState()
    if (status !== 'starting' && status !== 'ready') return
    if (packet.type === 'ready') return change({ status: 'ready', number: packet.number })
    const key = endpoint(packet)
    const device = useStore.getState().djState.devices.find(d => endpoint(d) === key)
    const next = updateTrack(tracks[key], packet, device, Date.now())
    if (next || tracks[key]) change({ tracks: { ...tracks, [key]: next } })
  })
  const timer = setInterval(() => {
    const { tracks } = useTracks.getState()
    const keys = Object.keys(tracks)
    if (!keys.length) return
    const now = Date.now()
    const stale = keys.filter(k => !tracks[k] || now - tracks[k].at >= 2500)
    if (stale.length) {
      const remaining = { ...tracks }
      stale.forEach(k => delete remaining[k])
      change({ tracks: remaining })
    }
  }, 250)
  return () => {
    active = false
    clearInterval(timer)
    off()
    useTracks.setState(idle)
  }
}

export function useCurrentTrack() {
  const deck = useStore(s => s.djState.live)
  const record = useTracks(s => deck && s.tracks[endpoint(deck)])
  return trackView(record, deck, Date.now())
}

// Feed only a small, current musical decision to the audio clock. Neither
// raw network payloads nor the stored library travel to the command queue.
export function currentGuidance(deck, state, now) {
  const { status, tracks, follow, looks } = useTracks.getState()
  if (!deck || status !== 'ready' || !follow || state.live.noSignal) return null
  const view = trackView(tracks[endpoint(deck)], deck, now)
  if (!view?.playingGrid) return null
  const { session, beforeExample } = state
  const key = !beforeExample && memoryKey(session, view.song)
  if (!view.guidance && !key) return null
  return { ...(view.guidance || { ...view.playingGrid, kind:'audio' }), look: key ? looks[key] : null,
    customColours: Boolean(session.avoidColors?.length || session.emphasizeColors?.length) }
}

export function storeTrackLook(key, look) {
  useTracks.setState({ looks: editLooks(window.localStorage, key, look) })
}
