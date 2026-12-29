import React, { useEffect, useRef, useState } from 'react'
import { output } from '../engine/show.js'
import { getStatus, cmdAddress } from '../osc/client.js'
import { DANTE_INPUT } from '../audio/dante.js'
import { listAudioDevices } from '../audio/capture.js'
import { measureLink, noGoReasons } from '../ma3/selfTest.js'
import { recordEvent } from './recorder.js'
import useStore from '../store/appState.js'

export default function Preflight({session, control, showLocked}) {
  const live = useStore(s => s.live)
  const updateShow = useStore(s => s.updateShow)
  const audioDeviceId = useStore(s => s.audioDeviceId)
  const backup = session.show?.backupInput
  const [inputs, setInputs] = useState([])
  useEffect(() => {
    let open = true
    listAudioDevices().then(list => { if (open) setInputs(list.filter(d => d.deviceId && d.label && !['default', 'communications'].includes(d.deviceId) && d.deviceId !== audioDeviceId)) }).catch(() => {})
    return () => { open = false }
  }, [audioDeviceId])
  const [lag, setLag] = useState(0)
  useEffect(() => {
    let last = performance.now()
    const timer = setInterval(() => {
      const t = performance.now()
      setLag(Math.max(0, t-last-500))
      last = t
    },500)
    return () => clearInterval(timer)
  },[])
  const socket = getStatus()
  const {age,current,depth,oldestMs,perSecond} = output.diagnostics()
  const {show, pending, interrupted, problem} = control.state
  const rows = [
    ['Show', current ? 'pass':'unknown', show || 'Verify the console'],
    ['Console connection', socket.ready ? 'pass':'blocked',socket.ready ? socket.host+' · '+socket.port+' '+cmdAddress(socket.prefix) : 'Disconnected'],
    ['Last reply',current ? 'pass':age == null ? 'unknown':'blocked',age == null ? 'No current verification' : age+' ms'],
    ['Preview and targets',current && (control.canArm || control.armed) ? 'pass':'unknown','Recipe build and preset references'],
    ['Build record',session.buildInventory ? 'warning':'unknown',session.buildInventory ? 'Local record only':'No local record'],
    ['Rig',session.fixtureGroups?.length ? 'warning':'unknown','Confirm capabilities in Design'],
    ['Audio',live.audioError ? 'blocked' : !live.isCapturing ? 'unknown' : live.isSilent || live.noSignal ? 'warning':'pass',live.audioError || (live.isCapturing ? live.noSignal ? 'No input signal' : live.isSilent ? 'Silent':'Monitoring' : 'Listening stopped')],
    ['Backup audio input', !backup ? 'unknown' : live.backupInput || !inputs.some(d => d.deviceId === backup.id || d.label === backup.label) ? 'warning' : 'pass',
      !backup ? 'None chosen' : live.backupInput ? 'In use: ' + live.backupInput : inputs.some(d => d.deviceId === backup.id || d.label === backup.label) ? backup.label : backup.label + ' is not connected'],
    ['DJ timing',live.source === 'link' ? 'pass':'unknown',live.source === 'link' ? 'Passive listener':'Audio or manual timing'],
    ['Queue',oldestMs > 500 ? 'warning':'pass',depth+' queued · oldest '+oldestMs+' ms · '+perSecond+' dispatches/s'],
    ['Renderer',lag > 250 ? 'warning':'pass',Math.round(lag)+' ms timer delay'],
    ['Effects',interrupted ? 'blocked':pending.length ? 'warning':'pass',pending.join(', ') || 'No pending releases'],
    ['Recovery storage',interrupted || /storage/i.test(problem) ? 'blocked':control.armed ? 'pass':'unknown',control.armed ? 'Marker saved at ARM':'Checked on ARM'],
  ]
  const [test, setTest] = useState(null)
  const run = useRef(0)
  const latest = useRef(rows)
  latest.current = rows
  useEffect(() => () => { run.current++ }, [])
  async function selfTest() {
    const id = ++run.current
    const mine = () => id === run.current
    setTest({ running: true, sent: 0, total: 120, lost: 0, worstMs: 0 })
    const link = await measureLink({ stopped: () => !mine(), onProgress: progress => { if (mine()) setTest({ running: true, ...progress }) } })
    if (!mine()) return
    const reasons = noGoReasons(link, latest.current)
    setTest({ ...link, reasons, at: Date.now() })
    recordEvent({ type: 'selfTest', reason: (reasons.length ? 'No go · ' + reasons.join(' · ') : 'Go') + ` · ${link.answered} of ${link.sent} replies · worst ${link.worstMs} ms` })
  }
  return <>
    <h3>Show preflight</h3>
    <p> {control.armed ? 'Output is armed. Use DISARM to stop sending.' : control.listening ? 'Desk control is active. Resume Preview to return to rehearsal.' : control.blocked || (control.canArm ? 'Console verified. ARM sends the current look.' : 'Use Verify Console on the playback screen to check the show and its targets.')}</p>
    <table><tbody>{rows.map(([name,status,detail]) => <tr key={name}>
      <th scope="row">{name}</th><td data-status={status}>{status}</td><td>{detail}</td>
    </tr>)}</tbody></table>
    <div>
      {test?.running
        ? <button onClick={() => { run.current++; setTest(null) }}>Stop self-test</button>
        : <button disabled={control.example || control.armed || !socket.ready} title={control.armed ? 'Run it before ARM' : undefined} onClick={selfTest}>Run 60 s self-test</button>}
      {!test && <p>Measures lost and late replies from the desk for a minute, then combines them with the checks above. It changes nothing on the desk. Verify the console and start audio first.</p>}
      {test?.running && <p role="status">{test.sent} of {test.total} pings sent · {test.lost} lost · slowest reply {test.worstMs} ms</p>}
      {test?.reasons && <div role="status" data-self-test="">
        <strong data-status={test.reasons.length ? 'blocked' : 'pass'}>{test.reasons.length ? 'NO GO' : 'GO'}</strong>
        {' · '}{test.answered} of {test.sent} replies · slowest {test.worstMs} ms · {new Date(test.at).toLocaleTimeString()}
        {test.reasons.length > 0 && <ul>{test.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
      </div>}
    </div>
    {problem && <p role="alert">{problem}</p>}
    <label><input type="checkbox" checked={Boolean(session.show?.holdOnLoss)} disabled={showLocked || control.armed || control.busy || control.held || control.example}
      onChange={e => updateShow({holdOnLoss:e.target.checked})}/> If this app or its connection is lost, keep Base, Colour and Position on</label>
    <p>{session.show?.holdOnLoss
      ? 'Flash, strobe, movement, dimmer effects and beams still stop within about 8 seconds. The rest stays until you ARM again or turn it off on the desk.'
      : 'All Disco Pilot playback is released within about 8 seconds.'} Applies from the next ARM.</p>
    <label>Backup audio input <select aria-label="Backup audio input" value={backup?.id || ''} disabled={showLocked || control.armed || control.busy || control.held || control.example}
      onChange={e => updateShow({backupInput: e.target.value ? {id:e.target.value, label:inputs.find(d => d.deviceId === e.target.value)?.label || ''} : null})}>
      <option value="">None</option>
      {backup && !inputs.some(d => d.deviceId === backup.id) && <option value={backup.id}>{backup.label} (not connected)</option>}
      {inputs.map(d => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}
    </select></label>
    <p>If the {audioDeviceId === DANTE_INPUT ? 'Dante' : 'main'} input drops out while listening and one reconnect fails, this input takes over until the main one is stable again. Both switches are announced. The monitor output never changes.</p>
    <p>Take Over stops automation immediately and requests a one-second release of all Disco Pilot playback.
      Shorter effect limits still apply. Other desk playback and shared speed masters stay in place.
      Check the desk if release is unconfirmed.</p>
  </>
}
