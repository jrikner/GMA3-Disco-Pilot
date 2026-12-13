import React, { useState } from 'react'
import useStore from '../store/appState.js'
import * as oscClient from '../osc/client.js'
import styles from './Wizard.module.css'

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
    updateOsc({ ready: true, reachable: res.reachable ?? null, lastError: res.warning || null })
    const mine = (res.localAddresses || []).join(', ')
    if (!sent.success) {
      setResult({ tone: 'bad', msg: `Socket opened but sending failed: ${sent.error}` })
    } else if (res.reachable === false) {
      setResult({ tone: 'warn', msg: `Test message sent, but ${osc.host} does not answer ping. This computer: ${mine || 'no network address'}.` })
    } else {
      setResult({
        tone: 'ok',
        msg: 'Test message sent. Look at the console\'s Command Line History: it should show "Disco Pilot connected".',
      })
    }
    setBusy(false)
  }

  const tones = {
    ok: { background: '#052e16', border: '1px solid #166534', color: '#86efac' },
    warn: { background: '#1c1917', border: '1px solid #a16207', color: '#fcd34d' },
    bad: { background: '#2d0a0a', border: '1px solid #7f1d1d', color: '#fca5a5' },
  }

  return (
    <div>
      {!compact && (
        <>
          <h2 className={styles.stepTitle}>Console</h2>
          <p className={styles.stepDesc}>
            Disco Pilot types commands into the grandMA3 command line over OSC.
            Works with a console or grandMA3 onPC — on this computer use 127.0.0.1.
          </p>
        </>
      )}

      <div className={styles.card}>
        <div className={styles.label}>On grandMA3</div>
        <ol style={{ fontSize: 13, color: '#aaa', lineHeight: 1.9, paddingLeft: 20, marginTop: 10 }}>
          <li><strong style={{ color: '#e0e0e0' }}>Menu → In &amp; Out → OSC</strong>, add a line (or edit one)</li>
          <li>Set <strong style={{ color: '#e0e0e0' }}>Port</strong> 8000, <strong style={{ color: '#e0e0e0' }}>Prefix</strong> gma3, <strong style={{ color: '#e0e0e0' }}>Mode</strong> UDP</li>
          <li>Set <strong style={{ color: '#e0e0e0' }}>Receive</strong> and <strong style={{ color: '#e0e0e0' }}>Receive Command</strong> to Yes</li>
          <li>Turn on <strong style={{ color: '#e0e0e0' }}>Enable Input</strong> at the top of the OSC menu, and pick the network interface</li>
        </ol>
      </div>

      <div className={styles.card}>
        <div className={styles.row}>
          <div style={{ flex: 2 }}>
            <div className={styles.label}>Console IP address</div>
            <input
              className={styles.input}
              placeholder="192.168.1.100"
              value={osc.host}
              onChange={(e) => updateOsc({ host: e.target.value })}
            />
          </div>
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
        <div className={styles.row} style={{ marginTop: 16, alignItems: 'center' }}>
          <button className={styles.btnPrimary} onClick={connect} disabled={busy} style={{ minWidth: 190 }}>
            {busy ? 'Sending…' : 'Connect + send test'}
          </button>
          {result && (
            <div style={{ flex: 1, padding: '10px 16px', borderRadius: 8, fontSize: 13, ...tones[result.tone] }}>
              {result.msg}
            </div>
          )}
        </div>
        <p style={{ fontSize: 12, color: '#777', marginTop: 12, lineHeight: 1.6 }}>
          OSC over UDP has no reply, so the app cannot know a command arrived — the console's
          Command Line History is the proof. Commands go to <code>{oscClient.cmdAddress(osc.prefix)}</code>.
        </p>
      </div>
    </div>
  )
}
