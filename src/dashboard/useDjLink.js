import { useLayoutEffect, useRef } from 'react'
import { subscribeTracks } from './useTracks.js'
import useStore from '../store/appState.js'
import { engine } from '../engine/show.js'
import { identity, matchDevice, selectLink, endpoint } from '../djlink/liveDeck.js'

export default function useDjLink() {
  const latest = useRef(null)
  const address = useStore(s => s.djAddress)
  const attempt = useStore(s => s.djAttempt)

  useLayoutEffect(() => {
    const api = window.electronAPI
    let active = true
    let packet = { devices: [], listening: false }
    let acknowledged = false
    const generation = crypto.randomUUID()
    function clearTiming() {
      engine.clearLinkTiming()
      const { live, updateLive } = useStore.getState()
      if (live.source === 'link') updateLive({ source: 'audio', bpm: null })
    }
    function refresh() {
      const { djChoice, djMixer } = useStore.getState()
      const { devices, listening, error } = packet
      const previous = latest.current?.live
      const next = selectLink(devices, djChoice, djMixer, previous, Date.now())
      const live = next.live
      if (previous && (!live || endpoint(live) !== endpoint(previous) ||
          (previous.mac && live.mac !== previous.mac))) clearTiming()
      latest.current = { live }
      const choice = typeof djChoice === 'object' && matchDevice(devices, djChoice)
      const mixer = matchDevice(devices, djMixer)
      const status = !address ? 'Off' : error ? 'Retry' : !listening ? 'Starting…'
        : live ? 'Player ' + live.number : typeof djChoice === 'object' ? 'P' + djChoice.number + ' waiting'
        : devices.length ? devices.length + (devices.length === 1 ? ' device' : ' devices') : 'Listening'
      const patch = { djState: { devices, listening, error, status, ...next } }
      // A beat can arrive before the first announcement. Pin the hardware
      // address as soon as the paired endpoint advertises it.
      if (choice?.mac && !djChoice.mac) patch.djChoice = identity(choice)
      if (mixer?.mac && !djMixer.mac) patch.djMixer = identity(mixer)
      useStore.setState(patch)
    }
    latest.current = null
    clearTiming()
    refresh()
    if (!address) return
    const receive = state => {
      if (!active || (state.generation && state.generation !== generation)) return
      packet = { devices: [], listening: false, ...state }
      if (!acknowledged && packet.listening) {
        acknowledged = true
        useStore.setState({ djScan: Date.now() })
      }
      refresh()
    }
    if (!api?.onDjState || !api.djStart) {
      receive({ error: 'Open the desktop app to listen for DJ devices.' })
      return
    }
    const unsubscribe = api.onDjState(receive)
    const stopTracks = subscribeTracks(api, generation)
    // Apply operator choices immediately, even when audio is frozen or stopped.
    const off = useStore.subscribe((next, prev) => {
      if (next.djAddress !== address || next.djAttempt !== attempt) {
        latest.current = null
        clearTiming()
      } else if (next.djChoice !== prev.djChoice || next.djMixer !== prev.djMixer) refresh()
    })
    api.djStart(address, generation).then(result => { if (result?.error) receive(result) })
      .catch(error => receive({ error: error.message }))
    return () => {
      active = false
      off()
      unsubscribe()
      stopTracks()
      latest.current = null
      clearTiming()
      void api.djStop(generation)
    }
  }, [address, attempt])
  return latest
}
