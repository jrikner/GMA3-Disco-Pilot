import * as consoleClient from '../osc/client.js'
import React, { useState } from 'react'
import useStore from '../store/appState.js'
import styles from './Wizard.module.css'
import { importShow } from '../ma3/importShow.js'
import { recommend, buildPatch, uncoveredGroups } from '../ma3/recommend.js'
import { importStage, fixtureMap } from '../engine/fixtureMap.js'
import { normalizeSetup } from '../store/validateSetup.js'
import { protectDraft } from '../store/drafts.js'
import { NAMED_COLORS, SEQUENCE_SLOTS } from '../ma3/showPlan.js'

// Kept outside the component so the review survives moving between steps.
let last = null
const hasManualNumbers = show => [show.sequenceMode,show.matricksMode,show.presetMode].includes('manual')

function startPicks(rec, show) {
  const prior = rec.groups.filter(g=>rec.previous.some(old=>old.id==='ma-'+g.no))
  return {
    groupNos: (prior.length ? prior : rec.groups.filter((g) => g.recommended)).map((g) => g.no),
    useColors: !prior.length && rec.usePresets,
    usePosition: !prior.length && Boolean(rec.position?.strong),
    useNumbers: !hasManualNumbers(show) && !show.exactSlots && !show.matricksStart && !Object.keys(show.presetStarts || {}).length &&
      Boolean(rec.numbers.seqConflict || rec.numbers.beatConflict || rec.numbers.moveConflict),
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
      {group.issue && <span className={styles.hint}>{group.issue}</span>}
      {group.hazard && <span className={`${styles.tag} ${styles.bad}`}>Excluded · {group.hazardReason}</span>}
    </label>
  )
}

export default function ImportFromConsole() {
  const { session, updateSession, osc } = useStore()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [replyHost, setReplyHost] = useState('')
  const [draft, setState] = useState(last)
  const socket=consoleClient.getStatus().connectionId
  const valid=()=>consoleClient.matchesDestination(useStore.getState().osc) && consoleClient.getStatus().connectionId===socket && useStore.getState().session===session
  const state=draft?.socket===socket && draft.session===session && consoleClient.matchesDestination(osc) ? draft : null
  const [applied, setApplied] = useState(null)

  const remember = (next) => { last = next; setState(next) }
  const setPicks = (patch) => {
    const picks = { ...state.picks, ...patch }
    const rec = recommend(state.dump, session.show, picks, session)
    remember({ ...state, picks, rec })
  }

  const run = async () => {
    if(!valid()) return setError('Test Connection for this destination first.')
    setBusy(true)
    setError('')
    setApplied(null)
    remember(null)
    try {
      const result = await importShow({ fixturesOnly: true, replyHost, seqFrom: session.show.seqStart, seqTo: session.show.seqStart + SEQUENCE_SLOTS.length - 1 })
      if (!valid()) return setError('Destination or setup changed. Read again.')
      if (!result.success) return setError(result.error)
      const rec = recommend(result.dump, session.show, {}, session)
      if (!rec.groups.length) return setError('The current MA data pool returned no populated groups. Check the pool and group selections.')
      remember({ socket, session, dump: result.dump, rec, picks: startPicks(rec, session.show) })
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  const apply = () => {
    if(!valid() || !state) return setError('Destination or setup changed. Read again.')
    try {
      const patch = buildPatch(state.rec, state.picks, session.show)
      const stage = importStage(session.performance?.stage, patch.fixtureGroups)
      if (stage) patch.performance = {...session.performance,stage}
      const next = normalizeSetup({...session,...patch,builtAt:null,builtLibrary:null})
      const summary = [
        'Apply the console selection and keep the previous draft?',
        'Replace '+session.fixtureGroups.length+' groups with '+patch.fixtureGroups.length+' selected groups.',
        pins.length ? 'Refresh '+pins.length+' stage markers using '+[...new Set(pins.map(p=>p.source))].join(' / ')+'.' : '',
        state.picks.useColors ? 'Use matched colour presets.' : '',
        state.picks.usePosition ? 'Use the proposed aims.' : '',
        state.picks.useNumbers ? 'Use Auto numbering, reset generated pool starts to '+next.show.seqStart+' and use speed masters '+next.show.beatSpeedMaster+' and '+next.show.moveSpeedMaster+'.' : '',
        'The build will need verification. No commands will be sent.',
      ]
      if (!window.confirm(summary.filter(Boolean).join('\n'))) return
      if (!valid()) throw Error('Draft changed. Read the console again.')
      protectDraft(window.localStorage,session,useStore.getState().profileName)
      updateSession(next)
      setApplied({session:useStore.getState().session, count:pins.length})
    } catch (e) { setError(e.message) }
  }

  const rec = state?.rec
  const picks = state?.picks
  const pins = rec ? [...fixtureMap(rec.groups.filter(g=>picks.groupNos.includes(g.no))).values()].flat() : []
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
      <div className={styles.importHead}>
        <div>
          <strong>grandMA3</strong>
          <span className={styles.hint}> · Read-only import of groups, fixture types and presets</span>
        </div>
        <button className={styles.btnSecondary} onClick={run} disabled={busy}>
          {busy ? 'Reading the show…' : rec ? 'Import again' : 'Import from console'}
        </button>
      </div>
      {applied?.session === session && applied.count > 0 && <p role="status" className={styles.hint}>
        Applied · {applied.count} fixture placements. Open Rehearsal → Tools → Stage to review the map.
      </p>}
      {state?.dump && (
        <p className={styles.hint}>
          {state.dump.show || 'Show'}: {rec.groups.length} groups, {state.dump.color.length} colour presets, {state.dump.pos.length} position presets
        </p>
      )}
      {error && <p className={styles.hint} role="alert" style={{ color: 'var(--red)' }}>{error}</p>}
      <details className={styles.advanced} style={{ margin: '8px 0 0' }}>
        <summary>Reply address</summary>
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
            <div className={styles.label}>Lights · {rec.previous.length ? 'review existing selections and changed groups' : 'one group per recognized fixture type is ticked'}</div>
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

          {!picks.usePosition && <div className={styles.hint}>Current aims kept · {rec.groups.filter(g=>picks.groupNos.includes(g.no) && g.attributes.pt).map(g=>
            g.maGroupName+' · '+((session.show.groupPositions?.[g.maGroupName] ?? session.show.positionPreset)||'None')).join(' / ')}</div>}
          {(rec.position || Object.keys(rec.groupPositions).length>0) && (
            <label className={styles.checkboxLabel}>
              <input type="checkbox" checked={picks.usePosition} onChange={(e) => setPicks({ usePosition: e.target.checked })} />
              Use these proposed aims · first preset is Base, followed by the cycle
              {rec.groups.filter(g=>picks.groupNos.includes(g.no) && g.attributes.pt).map(g=><span style={{display:'block'}} key={g.no}>
                {g.maGroupName} · {(rec.groupPositions[g.no] || (g.evidence || !rec.position ? [] : [rec.position,...rec.position.more])).map(p=>p.preset+' '+p.name).join(', ') || 'None'}
              </span>)}
            </label>
          )}

          <div>
            <label className={styles.checkboxLabel}>
              <input
                type="checkbox" checked={picks.useNumbers} disabled={numbers.seqStart == null}
                onChange={(e) => setPicks({ useNumbers: e.target.checked })}
              />
              {hasManualNumbers(session.show) ? 'Switch all pools to Auto and use sequences ' : 'Use sequences '}
              {numbers.seqStart ? numbers.offsets.map(n => numbers.seqStart + n).join(', ') : 'unavailable'} and
              speed masters {numbers.beatSpeedMaster ?? '?'} and {numbers.moveSpeedMaster ?? '?'}
            </label>
            {hasManualNumbers(session.show) && !picks.useNumbers
              ? <p className={styles.hint}>Your individual numbers stay in place. Check them in Build after importing.</p>
              : numbers.seqConflict && (
              <p className={styles.hint} style={{ color: 'var(--red)' }}>
                Sequences {numbers.offsets.map(n => session.show.seqStart + n).join(', ')}
                {numbers.seqConflict === 'not-checked'
                  ? ' were not checked, so Build will not write there. Use the suggested numbers or run the import again.'
                  : ' overlap existing objects. Check Console will find free destinations.'}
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
              Replaces the groups below with the {picks.groupNos.length} ticked.
              {pins.length > 0 && <> Updates the stage map with {pins.length} fixture placements · {[...new Set(pins.map(p=>p.source))].join(' / ')}.</>}
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
