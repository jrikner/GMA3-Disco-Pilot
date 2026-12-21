import {keyLabel} from './shortcuts.js'
import React from 'react'
import styles from './Dashboard.module.css'
import { cmdAddress } from '../osc/client.js'
import { Icon, SaveNotice } from '../WorkspaceBar.jsx'

export default function OutputBar({ bindings,control, osc, session, layout, hasShow, setupLocked, openSetup, overrides,
  hasWhite, whiteOn, toggleWhite, setBlackout, setHoldFreeze }) {
  const { armed, rehearsal, example, listening, busy, held, blocked, state, canArm } = control
  const showAction = blocked && !example && !listening && !armed && !held && !busy
  const target = osc.host ? osc.host + ':' + osc.port + ' ' + cmdAddress(osc.prefix) : 'No console address'
  const heading = state.draining ? 'Releasing · 1 s' : held ? 'Output interrupted' : listening ? 'Desk control' : example ? 'Offline example'
    : busy ? 'Checking console' : armed ? 'Live output' : canArm ? 'Verified · Output disarmed' : rehearsal ? 'Rehearsal' : 'Output disarmed'
  const message = state.draining ? 'Waiting for desk playback confirmation.' : held ? state.problem || 'Check the original console.' : listening ? 'Automation stopped. Use the desk for blackout.'
    : example ? 'This rig is simulated. Changes are temporary.'
    : state.problem || (busy ? 'Waiting for the show and fixture check…' : blocked || (
      armed ? 'To rehearse offline, choose DISARM, then Rehearsal. Take Over releases playback in 1 s.' :
      canArm ? 'ARM sends the current look to the console.' :
      'To go live, choose Verify Console, then ARM.'))
  return <footer className={styles.outputBar} data-live={armed}>
    <div className={styles.outputInfo}>
      <div className={styles.destination}>
        <strong>{heading}</strong>
        {!example && <span title={target}>{state.verified && state.show ? state.show + ' · ' : ''}{target}</span>}
      </div>
      <div role="status" className={state.problem || held ? styles.warning : undefined}>{message}</div>
      {!example && <SaveNotice className={styles.warning}/>}
      {!example && session.show?.liveLayout && <div>{armed ? layout.message : 'Layout paused while disarmed'}</div>}
    </div>
    {showAction && <button className={styles.link} disabled={setupLocked} onClick={() => openSetup(hasShow ? 4 : 1)}>
      {hasShow ? 'Review Build' : 'Add Fixture Groups'}<Icon name="right" size={14} />
    </button>}
    <div data-pads="" className={styles.panicRow} role="group" aria-label="Playback overrides">
      <button className={styles.panicBtn} aria-keyshortcuts={keyLabel('f',bindings)} aria-pressed={overrides.holdFreeze}
        title="Pause automatic audio and genre updates. Manual controls remain available."
        onClick={() => setHoldFreeze(!overrides.holdFreeze)}>
        {overrides.holdFreeze ? 'Resume Input' : 'Freeze Input'}{keyLabel('f',bindings) && <kbd aria-hidden="true">{keyLabel('f',bindings)}</kbd>}
      </button>
      <button className={`${styles.panicBtn} ${whiteOn ? styles.panicWhiteOn : ''}`}
        disabled={!hasWhite || overrides.disabledPhasers.hit || overrides.blackout || (!armed && !rehearsal) || held} aria-pressed={whiteOn}
        aria-keyshortcuts={keyLabel('w',bindings)}
        onClick={toggleWhite} title={overrides.disabledPhasers.hit?'Flash and White is muted under Effects':hasWhite?'Latch the white look until released. Hold the key to flash.':'Map a verified white source for all groups in Setup.'}>
        {whiteOn ? 'End All White' : 'All White'}{keyLabel('w',bindings) && <kbd aria-hidden="true">{keyLabel('w',bindings)}</kbd>}
      </button>
      <button className={`${styles.panicBtn} ${styles.panicBlackout}`}
        aria-keyshortcuts={keyLabel('b',bindings)} aria-pressed={overrides.blackout} onClick={() => setBlackout(!overrides.blackout)}
        title={armed ? 'Stop the programmed look. Press again to restore.' : 'Local preview only. Use the desk for live blackout.'}>
        {overrides.blackout ? (listening ? 'End preview blackout' : 'End Blackout') : listening ? 'Preview blackout' : 'Blackout'}{keyLabel('b',bindings) && <kbd aria-hidden="true">{keyLabel('b',bindings)}</kbd>}
      </button>
    </div>
  </footer>
}
