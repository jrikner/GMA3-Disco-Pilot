import { useEffect, useRef } from 'react'
import useStore from '../store/appState.js'

export default function useDjLink() {
  const latest = useRef(null)
  const address = useStore(s => s.djAddress)
  useEffect(() => {
    const api = window.electronAPI
    const update = useStore.getState().updateLive
    latest.current = null
    update({ djStatus: address ? 'starting' : 'not found', source: 'audio' })
    if (!address || !api?.onDjState) return
    let active = true
    const receive = state => {
      if (!active) return
      latest.current = state
      const count = state.devices?.length ?? 0
      const djStatus = state.error || ('listening, ' + count + (count === 1 ? ' device' : ' devices'))
      if (useStore.getState().live.djStatus !== djStatus) update({ djStatus })
    }
    const unsubscribe = api.onDjState(receive)
    api.djStart(address).then(result => { if (result?.error) receive(result) })
      .catch(error => receive({ error: error.message }))
    return () => {
      active = false
      latest.current = null
      unsubscribe()
      void api.djStop()
    }
  }, [address])
  return latest
}
