import React, { useEffect, useRef, useState } from 'react'
import { endpoint, fresh, identity, matchDevice } from '../djlink/liveDeck.js'
import { linkLabel } from '../djlink/lastLink.js'
import useStore from '../store/appState.js'
import TrackPanel from './TrackPanel.jsx'
import styles from './DjLink.module.css'

const SCAN_MS = 6000
const playerLabel = d => 'Player ' + d.number
const names = { mixer: 'Mixer', software: 'Software', other: 'Device' }
const label = d => d.role === 'player' ? playerLabel(d) : names[d.role]
const tempo = bpm => Number(bpm.toFixed(2)) + ' BPM'

export default function DjLink() {
  const { djAddress: address, setDjAddress, djState, djChoice, djMixer, djScan, scanDj, chooseDj,
    chooseMixer, live, overrides, djLast, resumeDj } = useStore()
  const { listening, error, devices, channels, blocked } = djState
  const [networks, setNetworks] = useState([])
  const [problem, setProblem] = useState('')
  const [now, setNow] = useState(Date.now)
  const latest = useRef(0)
  async function refresh() {
    const id = ++latest.current
    try {
      const result = await window.electronAPI?.djInterfaces?.()
      if (id !== latest.current) return
      setNetworks(result || [])
      setProblem(result ? '' : 'Device discovery requires the desktop app.')
    } catch (e) { if (id === latest.current) setProblem(e.message) }
  }
  useEffect(() => {
    refresh()
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => { clearInterval(timer); latest.current++ }
  }, [])

  const scan = () => {
    refresh()
    setNow(Date.now())
    scanDj()
  }
  const scanning = address && !error && now - djScan < SCAN_MS
  const deck = typeof djChoice === 'object' ? djChoice : null
  const pairedDeck = matchDevice(devices, deck)
  const pairedMixer = matchDevice(devices, djMixer)
  const missing = [!pairedDeck && deck, !pairedMixer && djMixer].filter(Boolean)
  const rows = [...devices].sort((a,b) => a.number - b.number || a.address.localeCompare(b.address))
  const count = devices.filter(d => d.seen >= djScan).length
  const absent = address && address !== '*' && !networks.some(n => n.address === address)
  const active = djState.live
  const selected = active && fresh(active, Date.now()) ? active : null
  const status = !address ? 'Off' : error ? 'Disconnected' : !listening ? 'Starting…'
    : scanning ? 'Scanning…' : count + (count === 1 ? ' device found' : ' devices found')
  const timing = overrides.manualBpm ? 'Manual tempo · ' + tempo(overrides.manualBpm)
    : overrides.holdFreeze ? 'Input frozen' : !live.isCapturing ? 'Listening stopped'
    : selected && live.source === 'link' ? playerLabel(selected) + ' · ' + tempo(selected.effectiveBpm)
    : live.bpm && live.source !== 'link' ? 'Audio · ' + tempo(live.bpm) : 'Audio · waiting for music'
  const guidance = !address ? 'Scan all local networks, or choose the network connected to the decks for automatic timing.'
    : blocked && djChoice !== 'audio' ? blocked
    : !live.isCapturing ? 'Start Listening on the playback screen to use deck timing. Discovery works without audio.'
    : overrides.manualBpm ? 'Use Auto Tempo on the playback screen to release your manual tempo.'
    : djChoice === 'audio' ? 'Pair a player for its tempo, or choose Automatic to follow the mix.'
    : deck && !selected ? 'Waiting for fresh on-air beats from ' + playerLabel(deck) + '. Audio is the fallback.'
    : !channels ? 'No mixer data. A player in headphones can supply tempo.'
    : deck ? 'Only the paired player can supply tempo while on air.' : 'Automatic follows an on-air player and switches to audio if beats stop.'

  return <section className={styles.link} aria-label="Pro DJ Link">
    <div className={styles.header}>
      <h3>Pro DJ Link</h3>
      <span role="status">{status}</span>
      {!address && djLast && <button onClick={() => { refresh(); void resumeDj() }}>Resume {linkLabel(djLast)}</button>}
      <button onClick={scan} disabled={Boolean(scanning)}>{error ? 'Retry Scan' : 'Scan for Devices'}</button>
    </div>
    <div className={styles.group}>
      <label className={styles.network}>Network
        <select aria-label="DJ interface" value={address} onChange={e => setDjAddress(e.target.value)}>
          <option value="">Off · audio only</option>
          <option value="*">All local networks</option>
          {absent && <option value={address}>{address} · unavailable</option>}
          {networks.map(i => <option key={i.name + i.address} value={i.address}>
            {i.internal ? 'Local test' : i.name} · {i.address}
          </option>)}
        </select>
      </label>
      {address && <div className={styles.row}>
        <strong>Tempo</strong>
        <span className={styles.timing}>{timing}</span>
        <div role="group" aria-label="Tempo selection" className={styles.segment}>
          <button aria-pressed={djChoice === 'audio'} onClick={() => chooseDj('audio')}>Audio only</button>
          <button aria-pressed={djChoice === 'auto'} onClick={() => chooseDj('auto')}>Automatic</button>
          {deck && <span className={styles.pin}>{playerLabel(deck)}</span>}
        </div>
      </div>}
    </div>
    {(error || problem) && <p role="alert" className={styles.problem}>{error || problem}</p>}
    {djState.conflicts?.length>0 && <p role="alert">Duplicate player {djState.conflicts.join(', ')}. Pair a specific player for beats only. Mixer and analysis ignored for these numbers.</p>}
    <p>{guidance}</p>
    {address && <>
      <TrackPanel available={listening && networks.some(n => !n.internal && n.address === address)}
        devices={rows} selected={selected} following={live.isCapturing && live.source === 'link' &&
          !overrides.manualBpm && !overrides.holdFreeze}/>
      <h3>Devices</h3>
      <div className={styles.group}>
        {!rows.length && !missing.length && <p className={styles.empty}>
          {scanning ? 'Listening for players and mixers…' : error ? 'Check the network and retry the scan.'
            : 'No devices yet. Check the Ethernet connection and network selection. New devices appear automatically.'}
        </p>}
        {[...missing, ...rows].map(d => {
          const offline = missing.includes(d)
          const mixer = d.role === 'mixer'
          const player = d.role === 'player'
          const paired = offline || d === pairedDeck || d === pairedMixer
          const current = !offline && selected && endpoint(selected) === endpoint(d)
          const duplicate = player && rows.some(other => other !== d && other.number === d.number && other.role === 'player')
          const air = channels?.[d.number - 1]
          const onAir = d.channels?.flatMap((enabled,i) => enabled ? [i+1] : [])
          const details = offline ? 'Disconnected · waiting to reconnect'
            : player ? [fresh(d, Date.now()) ? tempo(d.effectiveBpm) + ' · Beat ' + d.beatInBar + ' of 4' : 'Waiting for beats',
                air == null ? null : air ? 'On air' : 'Off air', duplicate ? 'Duplicate player number' : null].filter(Boolean).join(' · ')
            : mixer ? !onAir ? 'Waiting for channels' : onAir.length ? 'On air · ' + onAir.join(', ') : 'No channels on air'
            : 'Discovery only'
          return <div key={endpoint(d) + '/' + (d.mac || '') + '/' + offline} className={styles.row}>
            <div className={styles.device}>
              <strong>{label(d)}{d.name ? ' · ' + d.name : ''}</strong>
              <small>{d.address}</small>
            </div>
            <div className={styles.detail}>
              {paired && <strong>Paired</strong>}
              {mixer && !paired && djState.mixer === d && <strong>Automatic mixer</strong>}
              {current && live.source === 'link' && live.isCapturing && !overrides.manualBpm && !overrides.holdFreeze &&
                <strong>Tempo source</strong>}
              <small>{details}</small>
            </div>
            {(player || mixer) && <button aria-label={(paired ? 'Unpair ' : 'Pair ') + label(d) + ' at ' + d.address}
              onClick={() => mixer ? chooseMixer(paired ? null : identity(d)) : chooseDj(paired ? 'audio' : identity(d))}>
              {paired ? 'Unpair' : 'Pair'}
            </button>}
          </div>
        })}
      </div>
      <p>The last network and pairs stay on this Mac: after a restart, press Resume. Unpair a player to return to audio. Unpair a mixer to use automatic on-air detection.</p>
    </>}
    {!address && <p>Scanning listens for broadcasts without sending commands. Your tempo stays on audio until you choose a source.</p>}
  </section>
}
