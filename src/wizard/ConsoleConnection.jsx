import React, { useState } from 'react'
import useStore from '../store/appState.js'
import * as oscClient from '../osc/client.js'
import styles from './Wizard.module.css'
import { getOutputState, onOutputChange } from '../engine/show.js'
import { pingConsole } from '../ma3/importShow.js'

export const TEST_COMMAND = `Lua "Printf('Disco Pilot connected')"`

export default function ConsoleConnection({ compact = false }) {
  const { osc, updateOsc } = useStore()
  const output = React.useSyncExternalStore(onOutputChange, getOutputState)
  const blocked = output.mode === 'armed' || output.interrupted || output.pending.length > 0
  const fieldId = React.useId()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)

  const [checking, setChecking] = useState(false)
  const networkHint = 'Check the cable and address. On Mac, allow Disco Pilot in System Settings → Privacy & Security → Local Network, then retry.'

  const checkNetwork = async () => {
    setChecking(true)
    setResult(null)
    try {
      const route = await window.electronAPI.networkRoute({ host: osc.host, port: osc.port })
      setResult(route.error
        ? { tone: 'bad', msg: `${route.error} ${networkHint}` }
        : { tone: 'ok', msg: `Route to ${osc.host} via ${route.iface} ${route.address} · peer ${route.peer}. No command sent. Console response untested.` })
    } catch (error) {
      setResult({ tone: 'bad', msg: error.message })
    } finally {
      setChecking(false)
    }
  }

  const connect = async () => {
    if (blocked || oscClient.getStatus().building) return
    try {
      await testConnection()
    } catch (error) {
      setResult({ tone: 'bad', msg: error.message })
    } finally {
      setBusy(false)
    }
  }

  const testConnection = async () => {
    setBusy(true)
    setResult(null)
    const res = await oscClient.connect({ host: osc.host, port: osc.port, prefix: osc.prefix })
    if (!res?.success) {
      updateOsc({ ready: false, reachable: null, lastError: res?.error || 'Could not open the socket' })
      setResult({ tone: 'bad', msg: res?.error || 'Could not open the socket.' })
      setBusy(false)
      return
    }
    const sent = await oscClient.sendCmd(TEST_COMMAND, { action: 'test' })
    const mine = (res.localAddresses || []).join(', ')
    if (!sent.success) {
      updateOsc({ ready: true, reachable: false, lastError: sent.error })
      setResult({ tone: 'bad', msg: `Socket opened but sending failed: ${sent.error}${/EHOSTUNREACH|ENETUNREACH|EACCES|EPERM/.test(sent.error) ? ' ' + networkHint : ''}` })
      setBusy(false)
      return
    }
    // UDP gives no delivery confirmation, so ask grandMA3 to answer.
    const ping = await pingConsole()
    const portInUse = /reply port/i.test(ping.error || '')
    updateOsc({ ready: true, reachable: ping.success, lastError: ping.success ? null : portInUse ? ping.error : 'grandMA3 did not answer' })
    if (ping.success) {
      setResult({ tone: 'ok', msg: `grandMA3 ${ping.version} answered. Its Command Line History shows "Disco Pilot connected".` })
    } else if (portInUse) {
      setResult({ tone: 'bad', msg: ping.error })
    } else if (res.reachable === false) {
      setResult({ tone: 'bad', msg: `Nothing answers at ${osc.host}. Check the address and that both machines are on the same network. This computer: ${mine || 'no network address'}.` })
    } else {
      setResult({
        tone: 'bad',
        msg: `No answer from grandMA3 at ${osc.host}:${osc.port}. Check that grandMA3 is running, OSC input is enabled with Receive Command on, and that the port and prefix here match the OSC line${osc.prefix ? ` (prefix "${osc.prefix}")` : ' (no prefix)'}.`,
      })
    }
    setBusy(false)
  }

  const status = oscClient.getStatus()
  const change = patch => {
    setResult(null)
    updateOsc({ ...patch, ready: false, reachable: null, lastError: null })
  }
  return (
    <div>
      {!compact && <h2 className={styles.stepTitle}>grandMA3 connection</h2>}
      <div className={styles.card}>
        <div className={styles.oscFields}>
          <div>
            <label className={styles.label} htmlFor={fieldId + '-host'}>Console IP address</label>
            <input id={fieldId + '-host'}
              className={styles.input}
              placeholder="192.168.1.100"
              value={osc.host}
              disabled={busy || checking || blocked} onChange={(e) => change({ host: e.target.value })}
            />
          </div>
          <div>
            <label className={styles.label} htmlFor={fieldId + '-port'}>Port</label>
            <input id={fieldId + '-port'}
              type="number"
              className={styles.input}
              value={osc.port}
              disabled={busy || checking || blocked} onChange={(e) => change({ port: Number(e.target.value) })}
            />
          </div>
          <div>
            <label className={styles.label} htmlFor={fieldId + '-prefix'}>Prefix</label>
            <input id={fieldId + '-prefix'}
              className={styles.input}
              placeholder="(none)"
              value={osc.prefix}
              disabled={busy || checking || blocked} onChange={(e) => change({ prefix: e.target.value })}
            />
          </div>
        </div>
        <div className={styles.row}>
          {window.electronAPI?.networkRoute && (
            <button className={styles.btnSecondary} onClick={checkNetwork} disabled={busy || checking}>
              {checking ? 'Checking…' : 'Check Network'}
            </button>
          )}
          <button className={compact ? styles.btnPrimary : styles.btnSecondary} onClick={connect} disabled={busy || checking || blocked} style={{ minWidth: 130 }}>
            {busy ? 'Sending…' : 'Test Connection'}
          </button>
        </div>

        {blocked && <p role="status">Disarm and resolve pending effects before changing connection.</p>}
        {status.ready && <p className={styles.hint}>
          Route · {status.iface} {status.replyHost} → {status.peer || status.host}:{status.port} {oscClient.cmdAddress()}
          {' · '}Reply to {status.replyHost}:9124 · {osc.reachable ? 'Answered' : 'Unconfirmed'}
          {' · '}{output.verified ? 'Verified '+output.show : 'Unverified'} · {output.mode==='armed'?'ARMED':'Disarmed'}
          {!oscClient.matchesDestination(osc) && ' · Edited settings pending. Test Connection to apply.'}
          {status.lastReply && <> · Last reply {new Date(status.lastReply.at).toLocaleTimeString()} · {status.lastReply.elapsed} ms</>}
        </p>}
        {result && <div className={`${styles.notice} ${styles[result.tone]}`} role="status">{result.msg}</div>}

        <p className={styles.hint}>
          Check Network reads the local route. Test Connection sends a diagnostic to <code>{oscClient.cmdAddress(osc.prefix)}</code>.
        </p>
      </div>
      <details className={styles.advanced}>
        <summary>grandMA3 OSC settings</summary>
        <ol style={{ lineHeight: 1.9, paddingLeft: 20 }}>
          <li>Open <strong>Menu → In &amp; Out → OSC</strong> and add an input line.</li>
          <li>Match the UDP port and prefix above. An empty prefix uses /cmd.</li>
          <li>Enable Receive, Receive Command and Enable Input.</li>
          <li>For onPC on this Mac, use 127.0.0.1.</li>
        </ol>
      </details>
    </div>
  )
}
