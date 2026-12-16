/**
 * Console drawer: connection, every action's command (read-only, testable) and
 * the full command log.
 */

import React, { useEffect, useRef, useState } from 'react'
import * as oscClient from '../osc/client.js'
import { listActions } from '../engine/lightingEngine.js'
import { testCommand } from '../ma3/commands.js'
import { getOutputState, liveSend } from '../engine/show.js'
import ConsoleConnection from '../wizard/ConsoleConnection.jsx'
import ui from '../wizard/Wizard.module.css'
import styles from './Dashboard.module.css'

export default function ConsolePanel({ control, plan, onClose, locked, rehearsal }) {
  const [preview, setPreview] = useState('')
  const [tab, setTab] = useState('connection')
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()
  const actions = listActions(plan).filter(action =>
    !term || [action.group, action.label, action.command].some(value => String(value ?? '').toLowerCase().includes(term)))
  const groups = [...new Set(actions.map((a) => a.group))]
  const log = oscClient.getLog().slice().reverse()

  const test = (action) => {
    if (locked || getOutputState().mode !== 'rehearsal') return
    const { command, missing } = testCommand(action.command)
    if (!command || command === '-') return setPreview('No command for this action.')
    if (missing.length) return setPreview('Missing example values for ' + missing.join(', '))
    setPreview(command)
    liveSend(command, 'test')
  }

  const dialog = useRef(null)
  useEffect(() => {
    const panel = dialog.current
    panel.showModal()
    return () => panel.close()
  }, [])

  return (
    <dialog ref={dialog} className={styles.scrim} aria-modal="true" aria-label="Console"
      onCancel={onClose} onClick={event => { if (event.target === dialog.current) onClose() }}>
      <div className={styles.drawer}>
        <div className={styles.drawerHeader}>
          <div className={styles.segmented} role="group" aria-label="Console view">
            {[['connection', 'Connection'], ['actions', 'Commands'], ['log', 'Log']].map(([id, label]) => (
              <button key={id} aria-pressed={tab === id} className={tab === id ? styles.on : ''} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </div>
          <div style={{ flex: 1 }} />
          {control && <button className={styles.btnSmall} onClick={() => { control.takeOver(); onClose() }}>Take Over</button>}
          <button className={ui.btnPrimary} onClick={onClose}>Done</button>
        </div>

        {tab === 'actions' && <div className={styles.search}>
          <input type="search" className={ui.input} value={query} aria-label="Search commands"
            placeholder="Search by name, group or command" onChange={event => setQuery(event.target.value)} />
        </div>}
        <div key={tab} style={{ flex: 1, overflowY: 'auto', padding: 20 }}>
          {tab === 'connection' && <ConsoleConnection compact />}

          {tab === 'actions' && (
            <>
              <p className={ui.stepDesc}>
                Edit looks in grandMA3 presets. Test previews commands in rehearsal only.
              </p>
              <p role="status" style={{ overflowWrap: 'anywhere' }}>
                {locked ? 'Disarm and finish verification or recovery before testing.' : preview && 'Simulation · ' + preview}
              </p>
              {actions.length === 0 && <p className={ui.hint}>No matching commands.</p>}
              {groups.map((group) => (
                <div key={group} style={{ marginBottom: 20 }}>
                  <div className={ui.label}>{group}</div>
                  {actions.filter((a) => a.group === group).map((action) => (
                    <div key={action.id} style={{ display: 'grid', gridTemplateColumns: '190px 1fr auto', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                      <span>{action.label}</span>
                      <input
                        className={ui.input}
                        style={{ fontFamily: 'var(--mono)', fontSize: 12 }}
                        readOnly value={action.command || '(nothing)'}
                        aria-label={`Command for ${action.label}`}
                      />
                      <button className={ui.btnSecondary} disabled={locked || !rehearsal} onClick={() => test(action)}>Test</button>
                    </div>
                  ))}
                </div>
              ))}
            </>
          )}

          {tab === 'log' && (
            <div style={{ fontFamily: 'var(--mono)', fontSize: 11, lineHeight: 1.7, userSelect: 'text' }}>
              {log.length === 0 && <div style={{ color: 'var(--label-2)' }}>Nothing sent yet.</div>}
              {log.map((entry, i) => (
                <div key={`${entry.ts}-${i}`} style={{ display: 'flex', gap: 10, overflowWrap: 'anywhere', color: entry.ok ? 'var(--label)' : 'var(--red)' }}>
                  <span style={{ color: 'var(--label-2)', flexShrink: 0 }}>
                    {new Date(entry.ts).toLocaleTimeString([], { hour12: false })}
                  </span>
                  <span style={{ flex: 1 }}>{entry.command}</span>
                  {!entry.ok && <span>{entry.error}</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </dialog>
  )
}
