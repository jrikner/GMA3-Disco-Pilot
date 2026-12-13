/**
 * Console drawer: connection, every action's command (editable, testable) and
 * the full command log.
 */

import React, { useState } from 'react'
import useStore from '../store/appState.js'
import * as oscClient from '../osc/client.js'
import { listActions } from '../engine/lightingEngine.js'
import { fillTemplate } from '../ma3/commands.js'
import ConsoleConnection from '../wizard/ConsoleConnection.jsx'

const input = {
  width: '100%', background: '#0a0a12', color: '#e0e0e0', border: '1px solid #2a2a3a',
  borderRadius: 6, padding: '6px 8px', fontSize: 12, fontFamily: 'SF Mono, Menlo, monospace',
}

export default function ConsolePanel({ plan, onClose }) {
  const { session, setAction } = useStore()
  const [tab, setTab] = useState('actions')
  const actions = listActions(plan)
  const groups = [...new Set(actions.map((a) => a.group))]
  const log = oscClient.getLog().slice().reverse()

  const test = (action) => {
    const override = session.actions?.[action.id]
    const command = fillTemplate(override?.trim() ? override : action.command, { bpm: 120 })
    if (command && command !== '-') oscClient.sendCmd(command, { action: 'test' })
  }

  return (
    <div
      style={{ position: 'fixed', inset: 0, background: '#000a', zIndex: 50, display: 'flex', justifyContent: 'flex-end' }}
      onClick={onClose}
    >
      <div
        style={{ width: 'min(760px, 92vw)', height: '100%', background: '#0d0d16', borderLeft: '1px solid #1e1e2e', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 20px', borderBottom: '1px solid #1e1e2e' }}>
          {[['actions', 'Commands'], ['connection', 'Connection'], ['log', 'Log']].map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              style={{
                padding: '6px 14px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer',
                border: `1px solid ${tab === id ? '#6366f1' : '#2a2a3a'}`,
                background: tab === id ? '#1e1e3a' : '#12121a', color: tab === id ? '#a5b4fc' : '#888',
              }}
            >
              {label}
            </button>
          ))}
          <div style={{ flex: 1 }} />
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: '#888', fontSize: 18, cursor: 'pointer' }}>✕</button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: 20 }}>
          {tab === 'connection' && <ConsoleConnection compact />}

          {tab === 'actions' && (
            <>
              <p style={{ fontSize: 12, color: '#888', lineHeight: 1.6, marginBottom: 16 }}>
                Each row is one thing the app does and the MA3 command it sends.
                Type your own command to drive sequences you programmed yourself
                (for example <code>Go+ Sequence 12</code>), or <code>-</code> to send nothing.
                <strong style={{ color: '#ccc' }}> Test</strong> sends the command now.
              </p>
              {groups.map((group) => (
                <div key={group} style={{ marginBottom: 20 }}>
                  <div style={{ fontSize: 10, color: '#666', textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 8 }}>{group}</div>
                  {actions.filter((a) => a.group === group).map((action) => (
                    <div key={action.id} style={{ display: 'grid', gridTemplateColumns: '190px 1fr 56px', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                      <span style={{ fontSize: 12, color: '#aaa' }}>{action.label}</span>
                      <input
                        style={input}
                        value={session.actions?.[action.id] ?? ''}
                        placeholder={action.command || '(nothing)'}
                        onChange={(e) => setAction(action.id, e.target.value)}
                        aria-label={`Command for ${action.label}`}
                      />
                      <button
                        onClick={() => test(action)}
                        style={{ padding: '6px 0', borderRadius: 6, fontSize: 11, cursor: 'pointer', border: '1px solid #2a2a3a', background: '#12121a', color: '#aaa' }}
                      >
                        Test
                      </button>
                    </div>
                  ))}
                </div>
              ))}
            </>
          )}

          {tab === 'log' && (
            <div style={{ fontFamily: 'SF Mono, Menlo, monospace', fontSize: 11, lineHeight: 1.7 }}>
              {log.length === 0 && <div style={{ color: '#666' }}>Nothing sent yet.</div>}
              {log.map((entry, i) => (
                <div key={`${entry.ts}-${i}`} style={{ display: 'flex', gap: 10, color: entry.ok ? '#9ca3af' : '#fca5a5' }}>
                  <span style={{ color: '#555', flexShrink: 0 }}>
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
    </div>
  )
}
