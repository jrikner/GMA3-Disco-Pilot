import React, { useState } from 'react'
import useStore from '../store/appState.js'
import styles from './Wizard.module.css'
import { importShow } from '../ma3/importShow.js'
import { recommend, buildPatch, uncoveredGroups } from '../ma3/recommend.js'
import { NAMED_COLORS, SEQUENCE_SLOTS } from '../ma3/showPlan.js'

// Kept outside the component so the review survives moving between steps.
let last = null

function startPicks(rec) {
  return {
    groupNos: rec.groups.filter((g) => g.recommended).map((g) => g.no),
    useColors: rec.usePresets,
    usePosition: Boolean(rec.position?.strong),
    useNumbers: rec.numbers.seqConflict || Boolean(rec.numbers.beatConflict || rec.numbers.moveConflict),
  }
}

function GroupRow({ group, checked, onToggle }) {
  return (
    <label className={styles.checkboxLabel} style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
      <input type="checkbox" checked={checked} onChange={onToggle} />
      <span style={{ flex: 1 }}>
        <strong>{group.name || `Group ${group.no}`}</strong>
        <span className={styles.hint}> · Group {group.no} · {group.count} × {group.typeName}{group.pure ? '' : ' and others'} · {group.fixtureType}</span>
      </span>
      {group.hazard && <span className={`${styles.tag} ${styles.bad}`}>Effects device</span>}
    </label>
  )
}

export default function ImportFromConsole() {
  const { session, updateSession, updateShow } = useStore()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [replyHost, setReplyHost] = useState('')
  const [state, setState] = useState(last)
  const [applied, setApplied] = useState(false)

  const remember = (next) => { last = next; setState(next) }
  const setPicks = (patch) => {
    const picks = { ...state.picks, ...patch }
    const rec = recommend(state.dump, session.show, picks)
    remember({ ...state, picks, rec })
  }

  const run = async () => {
    setBusy(true)
    setError('')
    setApplied(false)
    const result = await importShow({ replyHost, seqFrom: session.show.seqStart, seqTo: session.show.seqStart + SEQUENCE_SLOTS.length - 1 })
    setBusy(false)
    if (!result.success) { setError(result.error); return }
    const rec = recommend(result.dump, session.show)
    remember({ dump: result.dump, rec, picks: startPicks(rec) })
  }

  const apply = () => {
    const patch = buildPatch(state.rec, state.picks, session.show)
    updateSession({ fixtureGroups: patch.fixtureGroups })
    updateShow(patch.show)
    setApplied(true)
  }

  const rec = state?.rec
  const picks = state?.picks
  const toggleGroup = (no) => setPicks({
    groupNos: picks.groupNos.includes(no) ? picks.groupNos.filter((n) => n !== no) : [...picks.groupNos, no],
  })
  const suggested = rec?.groups.filter((g) => g.recommended) || []
  const others = rec?.groups.filter((g) => !g.recommended) || []
  const matched = rec ? NAMED_COLORS.filter((c) => rec.colors[c.key]) : []
  const numbers = rec?.numbers
  const uncovered = rec ? uncoveredGroups(rec, picks.groupNos) : []

  return (
    <div className={styles.card}>
      <div className={styles.label}>Import from grandMA3</div>
      <p className={styles.hint} style={{ marginTop: 0 }}>
        Reads the groups, fixture types and presets from the show that is open on the console and
        suggests a setup. Nothing is changed on the console.
      </p>
      <div className={styles.row} style={{ alignItems: 'center' }}>
        <button className={styles.btnSecondary} onClick={run} disabled={busy}>
          {busy ? 'Reading the show…' : rec ? 'Import again' : 'Import from console'}
        </button>
        {state?.dump && (
          <span className={styles.hint}>
            {state.dump.show || 'Show'}: {rec.groups.length} groups, {state.dump.color.length} colour presets, {state.dump.pos.length} position presets
          </span>
        )}
      </div>
      {error && <p className={styles.hint} role="alert" style={{ color: 'var(--red)' }}>{error}</p>}
      <details className={styles.advanced} style={{ margin: '8px 0 0' }}>
        <summary>Console on another computer</summary>
        <div className={styles.label}>This computer's address, as the console sees it</div>
        <input
          className={styles.input} style={{ maxWidth: 220 }} placeholder="Automatic"
          value={replyHost} onChange={(e) => setReplyHost(e.target.value)}
        />
        <p className={styles.hint}>Leave empty unless the import gets no answer. The console answers on UDP port 9124.</p>
      </details>

      {rec && (
        <div style={{ marginTop: 16, display: 'grid', gap: 14 }}>
          <div>
            <div className={styles.label}>Lights — one group per fixture type is ticked</div>
            <div style={{ display: 'grid', gap: 4 }}>
              {suggested.map((g) => (
                <GroupRow key={g.no} group={g} checked={picks.groupNos.includes(g.no)} onToggle={() => toggleGroup(g.no)} />
              ))}
              {!suggested.length && <p className={styles.hint}>No group holds a single recognised fixture type. Pick from the list below.</p>}
            </div>
            <details className={styles.advanced} style={{ margin: '8px 0 0' }}>
              <summary>Other groups ({others.length})</summary>
              <div style={{ display: 'grid', gap: 4, maxHeight: 260, overflowY: 'auto' }}>
                {others.map((g) => (
                  <GroupRow key={g.no} group={g} checked={picks.groupNos.includes(g.no)} onToggle={() => toggleGroup(g.no)} />
                ))}
              </div>
            </details>
          </div>

          <div>
            <label className={styles.checkboxLabel}>
              <input type="checkbox" checked={picks.useColors} disabled={!matched.length} onChange={(e) => setPicks({ useColors: e.target.checked })} />
              Use my colour presets ({matched.length} of {NAMED_COLORS.length} colours matched)
            </label>
            {uncovered.length > 0 && (
              <p className={styles.hint} style={{ color: 'var(--red)' }}>
                These presets hold no values for {uncovered.map((g) => g.name || `Group ${g.no}`).join(', ')}. With presets on,
                those groups get no colour; leave this off to mix RGB instead.
              </p>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', marginTop: 6 }}>
              {matched.map((c) => (
                <span key={c.key} className={styles.hint} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span className={styles.swatch} style={{ background: `hsl(${c.h} ${c.s}% ${c.l}%)` }} />
                  {c.label} → {rec.colors[c.key].preset} {rec.colors[c.key].name}
                </span>
              ))}
            </div>
          </div>

          {rec.position && (
            <label className={styles.checkboxLabel}>
              <input type="checkbox" checked={picks.usePosition} onChange={(e) => setPicks({ usePosition: e.target.checked })} />
              Point moving lights at position preset {rec.position.preset} “{rec.position.name}”
              {rec.position.more?.length > 0 && ` and change position with the looks (${rec.position.more.map((p) => p.name).join(', ')})`}
              {!rec.position.strong && <span className={styles.hint}> · a guess from the name</span>}
            </label>
          )}

          <div>
            <label className={styles.checkboxLabel}>
              <input
                type="checkbox" checked={picks.useNumbers} disabled={numbers.seqStart == null}
                onChange={(e) => setPicks({ useNumbers: e.target.checked })}
              />
              Use sequences {numbers.seqStart ?? '?'}–{(numbers.seqStart ?? 0) + SEQUENCE_SLOTS.length - 1} and
              speed masters {numbers.beatSpeedMaster ?? '?'} and {numbers.moveSpeedMaster ?? '?'}
            </label>
            {numbers.seqConflict && (
              <p className={styles.hint} style={{ color: 'var(--red)' }}>
                Sequences {session.show.seqStart}–{session.show.seqStart + SEQUENCE_SLOTS.length - 1}
                {numbers.seqConflict === 'not-checked'
                  ? ' were not checked, so Build will not write there. Use the suggested numbers or run the import again.'
                  : ' already hold something in this show. Building there would overwrite it.'}
              </p>
            )}
            {(numbers.beatConflict || numbers.moveConflict) && (
              <p className={styles.hint} style={{ color: 'var(--red)' }}>
                Speed master {[numbers.beatConflict && `${session.show.beatSpeedMaster} (${numbers.beatConflict})`, numbers.moveConflict && `${session.show.moveSpeedMaster} (${numbers.moveConflict})`].filter(Boolean).join(' and ')} is
                already in use. Disco Pilot would take over its tempo.
              </p>
            )}
          </div>

          <div className={styles.row} style={{ alignItems: 'center' }}>
            <button className={styles.btnPrimary} onClick={apply} disabled={!picks.groupNos.length}>
              Apply to setup
            </button>
            <span className={styles.hint}>
              {applied ? 'Applied. Check the groups below.' : `Replaces the groups below with the ${picks.groupNos.length} ticked.`}
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
