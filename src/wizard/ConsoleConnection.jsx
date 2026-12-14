import React, { useState } from 'react'
import useStore from '../store/appState.js'
import * as oscClient from '../osc/client.js'
import styles from './Wizard.module.css'
import { pingConsole } from '../ma3/importShow.js'

export const TEST_COMMAND = `Lua "Printf('Disco Pilot connected')"`

export default function ConsoleConnection({ compact = false }) {
  const { osc, updateOsc } = useStore()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)

  const connect = async () => {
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
      setResult({ tone: 'bad', msg: `Socket opened but sending failed: ${sent.error}` })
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

  return (
    <div>
      {!compact && (
        <>
          <h2 className={styles.stepTitle}>Connect to your console</h2>
          <p className={styles.stepDesc}>
            Disco Pilot controls grandMA3 over the network. It works with a console or with
            grandMA3 onPC. If onPC runs on this Mac, keep the address 127.0.0.1.
          </p>
        </>
      )}

      <div className={styles.card}>
        <div className={styles.label}>First, on grandMA3</div>
        <ol style={{ lineHeight: 1.9, paddingLeft: 20 }}>
          <li>Open <strong>Menu → In &amp; Out → OSC</strong> and add a line</li>
          <li>Set <strong>Port</strong> to 8000, <strong>Prefix</strong> to gma3 and <strong>Mode</strong> to UDP</li>
          <li>Set <strong>Receive</strong> and <strong>Receive Command</strong> to Yes</li>
          <li>Turn on <strong>Enable Input</strong> at the top of the OSC menu</li>
        </ol>
      </div>

      <div className={styles.card}>
        <div className={styles.row}>
          <div style={{ flex: 1 }}>
            <div className={styles.label}>Console IP address</div>
            <input
              className={styles.input}
              placeholder="192.168.1.100"
              value={osc.host}
              onChange={(e) => updateOsc({ host: e.target.value })}
            />
          </div>
          <button className={styles.btnPrimary} onClick={connect} disabled={busy} style={{ minWidth: 130 }}>
            {busy ? 'Sending…' : 'Test Connection'}
          </button>
        </div>

        {result && <div className={`${styles.notice} ${styles[result.tone]}`} role="status">{result.msg}</div>}

        <details className={styles.advanced} style={{ margin: '10px 0 0' }}>
          <summary>Advanced</summary>
          <div className={styles.row}>
            <div style={{ flex: 1 }}>
              <div className={styles.label}>Port</div>
              <input
                type="number"
                className={styles.input}
                value={osc.port}
                onChange={(e) => updateOsc({ port: Number(e.target.value) })}
              />
            </div>
            <div style={{ flex: 1 }}>
              <div className={styles.label}>Prefix</div>
              <input
                className={styles.input}
                placeholder="(none)"
                value={osc.prefix}
                onChange={(e) => updateOsc({ prefix: e.target.value })}
              />
            </div>
          </div>
          <p className={styles.hint}>
            Commands go to <code>{oscClient.cmdAddress(osc.prefix)}</code>. The network gives no reply,
            so the console's Command Line History is the proof a command arrived.
          </p>
        </details>
      </div>
    </div>
  )
}
