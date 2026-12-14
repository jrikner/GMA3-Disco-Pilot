import React, { useEffect, useState } from 'react'
import { output, currentGate } from '../engine/show.js'
import { getStatus, cmdAddress } from '../osc/client.js'
import useStore from '../store/appState.js'

export default function Preflight({session, control}) {
  const live = useStore(s => s.live)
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
    ['Socket', socket.ready ? 'pass':'blocked',socket.ready ? socket.host+' · '+socket.port+' '+cmdAddress(socket.prefix) : 'Disconnected'],
    ['Reply',current ? 'pass':age == null ? 'unknown':'blocked',age == null ? 'No current verification' : age+' ms'],
    ['Preview and targets',current && control.canArm ? currentGate().override ? 'warning':'pass':'unknown',currentGate().override ? 'Operator exception' : 'At verification'],
    ['Ownership',session.buildInventory ? 'warning':'unknown',session.buildInventory ? 'Local record only':'No local record'],
    ['Rig',session.fixtureGroups?.length ? 'warning':'unknown','Confirm capabilities in Design'],
    ['Audio',live.isCapturing ? live.isSilent || live.noSignal ? 'warning':'pass':'blocked',live.audioError || (live.isCapturing ? live.isSilent ? 'Silent':'Monitoring' : 'Unavailable')],
    ['DJ timing',live.source === 'link' ? 'pass':'unknown',live.source === 'link' ? 'Passive listener':'Audio or manual timing'],
    ['Queue',oldestMs > 500 ? 'warning':'pass',depth+' queued · oldest '+oldestMs+' ms · '+perSecond+' dispatches/s'],
    ['Renderer',lag > 250 ? 'warning':'pass',Math.round(lag)+' ms timer delay'],
    ['Effects',interrupted ? 'blocked':pending.length ? 'warning':'pass',pending.join(', ') || 'No pending releases'],
    ['Recovery storage',interrupted || /storage/i.test(problem) ? 'blocked':control.armed ? 'pass':'unknown',control.armed ? 'Marker saved at ARM':'Checked on ARM'],
  ]
  return <>
    <h3>Show preflight</h3>
    <p>Read-only indicators. Verify and ARM remain separate. Use Home to compare and restore saved setups.</p>
    <table><tbody>{rows.map(([name,status,detail]) => <tr key={name}>
      <th scope="row">{name}</th><td data-status={status}>{status}</td><td>{detail}</td>
    </tr>)}</tbody></table>
    {problem && <p role="alert">{problem}</p>}
    <p>Takeover disarms automatic output and releases tracked effects. Ordinary looks can remain on the desk.</p>
    <button disabled={!control.armed} onClick={() => control.takeOver()}>Take over at console</button>
  </>
}
