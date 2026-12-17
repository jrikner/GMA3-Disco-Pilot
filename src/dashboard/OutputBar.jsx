import React from 'react'
import styles from './Dashboard.module.css'
import { cmdAddress } from '../osc/client.js'
import { Icon } from '../WorkspaceBar.jsx'

export default function OutputBar({ control, osc, session, layout, hasShow, setupLocked, openSetup, overrides,
  whiteOn, toggleWhite, setBlackout, setHoldFreeze }) {
  const { armed, rehearsal, example, listening, busy, held, blocked, state, canArm } = control
  const showAction = blocked && !example && !listening && !armed && !held && !busy
  const target = osc.host ? osc.host + ':' + osc.port + ' ' + cmdAddress(osc.prefix) : 'No console address'
  const heading = held ? 'Output interrupted' : listening ? 'Desk control' : example ? 'Offline example'
    : busy ? 'Checking console' : armed ? 'Live output' : canArm ? 'Verified · Output disarmed' : rehearsal ? 'Rehearsal' : 'Output disarmed'
  const message = held ? 'Check the original console.' : listening ? 'Use the desk for blackout. Other looks may remain active.'
    : example ? 'This rig is simulated. Changes are temporary.'
    : state.problem || (busy ? 'Waiting for the show and fixture check…' : blocked || (
      armed ? 'To rehearse offline, choose DISARM, then Rehearsal. Other looks can remain on the desk.' :
      canArm ? 'ARM sends the current look to the console.' :
      'To go live, choose Verify Console, then ARM.'))
  return <footer className={styles.outputBar} data-live={armed}>
    <div className={styles.outputInfo}>
      <div className={styles.destination}>
        <strong>{heading}</strong>
        {!example && <span title={target}>{state.verified && state.show ? state.show + ' · ' : ''}{target}</span>}
      </div>
      <div role="status" className={state.problem || held ? styles.warning : undefined}>{message}</div>
      {!example && session.show?.liveLayout && <div>{armed ? layout.message : 'Layout paused while disarmed'}</div>}
    </div>
    {showAction && <button className={styles.link} disabled={setupLocked} onClick={() => openSetup(hasShow ? 4 : 1)}>
      {hasShow ? 'Review Build' : 'Add Fixture Groups'}<Icon name="right" size={14} />
    </button>}
    <div data-pads="" className={styles.panicRow} role="group" aria-label="Playback overrides">
      <button className={styles.panicBtn} aria-keyshortcuts="F" aria-pressed={overrides.holdFreeze}
        title="Pause automatic audio and genre updates. Manual controls remain available."
        onClick={() => setHoldFreeze(!overrides.holdFreeze)}>
        {overrides.holdFreeze ? 'Resume Input' : 'Freeze Input'}<kbd aria-hidden="true">F</kbd>
      </button>
      <button className={`${styles.panicBtn} ${whiteOn ? styles.panicWhiteOn : ''}`}
        disabled={overrides.blackout || (!armed && !rehearsal) || held} aria-pressed={whiteOn}
        onClick={toggleWhite} title="Latch the white look until released">
        {whiteOn ? 'End All White' : 'All White'}
      </button>
      <button className={`${styles.panicBtn} ${styles.panicBlackout}`}
        aria-keyshortcuts="B" aria-pressed={overrides.blackout} onClick={() => setBlackout(!overrides.blackout)}
        title={armed ? 'Stop the programmed look. Press again to restore.' : 'Local preview only. Use the desk for live blackout.'}>
        {overrides.blackout ? (listening ? 'End preview blackout' : 'End Blackout') : listening ? 'Preview blackout' : 'Blackout'}<kbd aria-hidden="true">B</kbd>
      </button>
    </div>
  </footer>
}
