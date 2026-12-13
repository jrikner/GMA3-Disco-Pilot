import React, { useEffect, useMemo, useRef, useState } from 'react'
import useStore from '../store/appState.js'
import * as oscClient from '../osc/client.js'
import {
  buildShowPlan, NAMED_COLORS, SEQUENCE_SLOTS, parseScriptText, removalCommands, scriptToText,
} from '../ma3/showPlan.js'
import { generateLuaPlugin, generatePluginXml } from '../ma3/luaExport.js'
import styles from './Wizard.module.css'

export default function BuildShow() {
  const { session, updateShow, updateSession, osc } = useStore()
  const show = session.show
  const plan = useMemo(() => buildShowPlan(session), [session])
  const generated = useMemo(() => scriptToText(plan.script), [plan])
  const [text, setText] = useState(generated)
  const [edited, setEdited] = useState(false)
  const [progress, setProgress] = useState(null) // { sent, total, done, error }
  const stopRef = useRef(false)

  useEffect(() => {
    if (!edited) setText(generated)
  }, [generated, edited])

  const commands = parseScriptText(text)
  const last = plan.sequences.looks + SEQUENCE_SLOTS.length - 1
  const running = progress && !progress.done

  const push = async (list) => {
    stopRef.current = false
    setProgress({ sent: 0, total: list.length, done: false })
    const result = await oscClient.runScript(list, {
      onProgress: (sent, total) => setProgress({ sent, total, done: false }),
      shouldStop: () => stopRef.current,
    })
    setProgress({ sent: result.sent, total: list.length, done: true, error: result.error || (stopRef.current ? 'Stopped' : null) })
    if (result.success) updateSession({ builtAt: Date.now() })
  }

  const saveFile = async (defaultName, content, fileType) => {
    const result = await window.electronAPI?.fileSave({ defaultName, content, fileType })
    if (result) return
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = defaultName
    a.click()
    URL.revokeObjectURL(url)
  }

  const exportPlugin = async () => {
    await saveFile('DiscoPilot.lua', generateLuaPlugin(commands), 'lua')
    await saveFile('DiscoPilot.xml', generatePluginXml({ luaFileName: 'DiscoPilot.lua' }), 'xml')
  }

  const field = { flex: 1, minWidth: 140 }

  return (
    <div>
      <h2 className={styles.stepTitle}>Build the show</h2>
      <p className={styles.stepDesc}>
        Disco Pilot stores its looks in a block of sequences of its own and drives them by number.
        It does not touch your executors, pages or existing sequences.
      </p>

      <div className={styles.card}>
        <div className={styles.row} style={{ flexWrap: 'wrap' }}>
          <div style={field}>
            <div className={styles.label}>First free sequence</div>
            <input
              type="number" min={1} className={styles.input} value={show.seqStart}
              onChange={(e) => updateShow({ seqStart: Number(e.target.value) })}
            />
            <p style={{ fontSize: 11, color: '#777', marginTop: 6 }}>
              Uses {plan.sequences.looks}–{last}. Anything already there is overwritten.
            </p>
          </div>
          <div style={field}>
            <div className={styles.label}>Speed master — beat</div>
            <input
              type="number" min={1} max={16} className={styles.input} value={show.beatSpeedMaster}
              onChange={(e) => updateShow({ beatSpeedMaster: Number(e.target.value) })}
            />
          </div>
          <div style={field}>
            <div className={styles.label}>Speed master — movement</div>
            <input
              type="number" min={1} max={16} className={styles.input} value={show.moveSpeedMaster}
              onChange={(e) => updateShow({ moveSpeedMaster: Number(e.target.value) })}
            />
          </div>
          <div style={field}>
            <div className={styles.label}>Position preset for movers</div>
            <input
              className={styles.input} placeholder="e.g. 2.1" value={show.positionPreset}
              onChange={(e) => updateShow({ positionPreset: e.target.value })}
            />
          </div>
        </div>
      </div>

      <div className={styles.card}>
        <div className={styles.label}>Colours</div>
        <div className={styles.checkboxRow} style={{ marginTop: 10 }}>
          <label className={styles.checkboxLabel}>
            <input type="radio" checked={show.colorMode === 'rgb'} onChange={() => updateShow({ colorMode: 'rgb' })} />
            Mix RGB directly (LED fixtures)
          </label>
          <label className={styles.checkboxLabel}>
            <input type="radio" checked={show.colorMode === 'presets'} onChange={() => updateShow({ colorMode: 'presets' })} />
            Use my colour presets (any fixture, incl. colour wheels)
          </label>
        </div>
        {show.colorMode === 'presets' && (
          <>
            <p style={{ fontSize: 12, color: '#888', margin: '12px 0 8px' }}>
              Enter the preset for each colour you have (pool.number, e.g. 4.3). Leave the rest empty —
              the nearest colour you did fill in is used.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 }}>
              {NAMED_COLORS.map((color) => (
                <label key={color.key} style={{ fontSize: 12, color: '#aaa', display: 'grid', gap: 4 }}>
                  <span>
                    <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 5, marginRight: 6, background: `hsl(${color.h} ${color.s}% ${color.l}%)` }} />
                    {color.label}
                  </span>
                  <input
                    className={styles.input}
                    placeholder="4.x"
                    value={show.colorPresets?.[color.key] ?? ''}
                    onChange={(e) => updateShow({ colorPresets: { ...show.colorPresets, [color.key]: e.target.value } })}
                  />
                </label>
              ))}
            </div>
          </>
        )}
        <label className={styles.checkboxLabel} style={{ marginTop: 14 }}>
          <input type="checkbox" checked={show.buildPhasers} onChange={(e) => updateShow({ buildPhasers: e.target.checked })} />
          Also build the dimmer pulse and mover phasers
        </label>
      </div>

      {plan.warnings.length > 0 && (
        <div className={styles.card} style={{ borderColor: '#92400e', background: '#1c0e00' }}>
          {plan.warnings.map((warning) => (
            <p key={warning} style={{ fontSize: 13, color: '#fcd34d', lineHeight: 1.6 }}>• {warning}</p>
          ))}
        </div>
      )}

      <div className={styles.card} style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px', background: '#1e1e2e', fontSize: 12, color: '#999' }}>
          <span>Build script — {commands.length} commands</span>
          <div style={{ flex: 1 }} />
          {edited && (
            <button className={styles.btnSecondary} style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => { setEdited(false); setText(generated) }}>
              Discard my edits
            </button>
          )}
        </div>
        <textarea
          value={text}
          onChange={(e) => { setText(e.target.value); setEdited(true) }}
          spellCheck={false}
          aria-label="Build script"
          style={{
            width: '100%', height: 260, padding: 16, border: 'none', outline: 'none', resize: 'vertical',
            background: '#0a0a12', color: '#a5b4fc', fontSize: 11, lineHeight: 1.6,
            fontFamily: 'SF Mono, JetBrains Mono, Menlo, monospace',
          }}
        />
      </div>

      <div className={styles.card} style={{ borderColor: '#92400e', background: '#1c0e00' }}>
        <p style={{ fontSize: 13, color: '#ddd', lineHeight: 1.7 }}>
          Sending this <strong>uses the programmer and lights the rig</strong> while it stores each cue.
          Do it during setup, not during the show. Watch the Command Line History for red error lines:
          a line the console rejects can be corrected above and sent again.
        </p>
      </div>

      <div className={styles.row} style={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <button
          className={styles.btnPrimary}
          disabled={running || !commands.length || !oscClient.isReady()}
          onClick={() => push(commands)}
          style={{ fontSize: 15, padding: '12px 28px' }}
        >
          {running ? `Sending ${progress.sent}/${progress.total}…` : `Send to console (${osc.host})`}
        </button>
        {running && (
          <button className={styles.btnSecondary} onClick={() => { stopRef.current = true }}>Stop</button>
        )}
        <button className={styles.btnSecondary} disabled={!commands.length} onClick={exportPlugin}>
          Export as Lua plugin
        </button>
        <button
          className={styles.btnSecondary}
          disabled={running || !oscClient.isReady()}
          onClick={() => {
            if (window.confirm(`Delete sequences ${plan.sequences.looks}–${last} on the console?`)) push(removalCommands(plan))
          }}
        >
          Remove from console
        </button>
        {!oscClient.isReady() && (
          <span style={{ fontSize: 13, color: '#fcd34d' }}>Connect to the console in step 1 first.</span>
        )}
        {progress?.done && (
          <span style={{ fontSize: 13, color: progress.error ? '#fca5a5' : '#86efac' }}>
            {progress.error
              ? `Stopped after ${progress.sent}/${progress.total}: ${progress.error}`
              : `Sent ${progress.sent} commands. Check the console, then go to the dashboard.`}
          </span>
        )}
      </div>

      <p style={{ fontSize: 12, color: '#777', marginTop: 16, lineHeight: 1.6 }}>
        Already have your own looks? Skip sending: in the dashboard, open <strong>Console → Commands</strong>
        {' '}and enter the command for each genre and effect.
      </p>
    </div>
  )
}
