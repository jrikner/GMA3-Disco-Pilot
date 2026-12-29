import React, { useEffect } from 'react'
import useStore from '../store/appState.js'
import { engine } from '../engine/show.js'
import { expiry } from '../ma3/deskExpiry.js'
import useOutputControl from './useOutputControl.js'
import styles from './Dashboard.module.css'

/** What a failed dashboard leaves for the fallback: `live` is its plan and setup, `failed` stops its clean-up from releasing. */
export const crash = { live: null, failed: false }

// The desk timer and the console check live here now, so the look stays up until the operator decides.
function Controls({ plan, session }) {
  const osc = useStore(s => s.osc)
  const blackout = useStore(s => s.overrides.blackout)
  const setBlackout = useStore(s => s.setBlackout)
  const control = useOutputControl(plan, session, osc)
  const { armed, listening, state } = control
  useEffect(() => { if (armed) expiry.renew().catch(() => {}) }, [])
  const busy = armed || state.draining
  return <>
    <p role="status">{armed ? 'Output is still live. The current look holds, audio analysis has stopped.'
      : state.draining ? 'Releasing playback…'
      : state.interrupted || state.pending.length ? (state.problem || 'Output interrupted.') + ' Check the original console.'
      : 'Output is disarmed.'}</p>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {armed && <button className={styles.btnSmall} onClick={() => { engine.setBlackout(!blackout); setBlackout(!blackout) }}>
        {blackout ? 'End Blackout' : 'Blackout'}</button>}
      {!listening && armed && <button className={styles.btnSmall} onClick={() => control.takeOver()}>Take Over</button>}
      {armed && <button className={`${styles.btnSmall} ${styles.disarm}`} onClick={() => control.disarm()}>DISARM</button>}
      <button className={styles.btnSmall} disabled={busy} title={busy ? 'DISARM first' : 'Start the app screen again'}
        onClick={() => window.location.reload()}>Reload</button>
    </div>
  </>
}

export class CrashGuard extends React.Component {
  state = { error: null }
  static getDerivedStateFromError(error) {
    // Runs before the failed screen's clean-up.
    crash.failed = Boolean(crash.live)
    return { error }
  }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return <main role="alert" style={{ padding: '64px 32px', maxWidth: 640 }}>
      <h1 style={{ fontSize: 22 }}>The screen stopped working</h1>
      {crash.live && !this.props.last && <CrashGuard last><Controls {...crash.live}/></CrashGuard>}
      {(!crash.live || this.props.last) && <button className={styles.btnSmall} onClick={() => window.location.reload()}>Reload</button>}
      <p style={{ overflowWrap: 'anywhere', color: 'var(--label-2)' }}>{String(error?.message || error)}</p>
    </main>
  }
}
