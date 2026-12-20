import { denyAll } from '../fixtures/routes.js'
import FixtureRoutes from './FixtureRoutes.jsx'
import React, { useRef, useState } from 'react'
import useStore from '../store/appState.js'
import styles from './Wizard.module.css'
import ImportFromConsole from './ImportFromConsole.jsx'
import {
  getDefaultCapabilities,
  getFixtureProfile,
  searchFixtureDefinitions,
} from '../fixtures/gdtfService.js'

const FIXTURE_TYPES = [
  'Moving Head (Beam)', 'Moving Head (Spot)', 'Moving Head (Wash)',
  'LED PAR', 'LED Bar / Batten', 'Strobe', 'Blinder', 'Other',
]

const BASE_ATTRIBUTES = {
  pt: false,
  rgb: false,
  colorWheel: false,
  strobe: false,
  dimmer: true,
  zoom: false,
  gobo: false,
}

const FIXTURE_TYPE_DEFAULTS = {
  'Moving Head (Beam)': { ...BASE_ATTRIBUTES, pt: true, colorWheel: true, strobe: true, dimmer: true, gobo: true },
  'Moving Head (Spot)': { ...BASE_ATTRIBUTES, pt: true, colorWheel: true, strobe: true, dimmer: true, zoom: true, gobo: true },
  'Moving Head (Wash)': { ...BASE_ATTRIBUTES, pt: true, rgb: true, strobe: true, dimmer: true, zoom: true },
  'LED PAR': { ...BASE_ATTRIBUTES, rgb: true, strobe: true, dimmer: true },
  'LED Bar / Batten': { ...BASE_ATTRIBUTES, rgb: true, strobe: true, dimmer: true },
  'Strobe': { ...BASE_ATTRIBUTES, strobe: true, dimmer: true },
  'Blinder': { ...BASE_ATTRIBUTES, dimmer: true, strobe: true },
  'Other': { ...BASE_ATTRIBUTES, dimmer: true },
}

const ATTRIBUTES = [
  { key: 'pt',         label: 'Pan / tilt' },
  { key: 'rgb',        label: 'RGB' },
  { key: 'colorWheel', label: 'Colour wheel' },
  { key: 'strobe',     label: 'Strobe' },
  { key: 'dimmer',     label: 'Dimmer' },
  { key: 'zoom',       label: 'Zoom' },
  { key: 'iris', label:'Iris' },
  { key: 'prism', label:'Prism' },
  { key: 'frost', label:'Frost' },
  { key: 'gobo',       label: 'Gobos' },
]

const getDefaultAttributes = (fixtureType) => ({
  ...BASE_ATTRIBUTES,
  ...(FIXTURE_TYPE_DEFAULTS[fixtureType] || FIXTURE_TYPE_DEFAULTS.Other),
})

const emptyGroup = () => ({
  id: Date.now() + Math.random(),
  fixtureType: FIXTURE_TYPES[0],
  maGroupName: '',
  attributes: getDefaultAttributes(FIXTURE_TYPES[0]),
})

export default function FixtureGroupGrid() {
  const { session, updateSession } = useStore()
  const revisions = useRef(new Map())
  const [profileUiState, setProfileUiState] = useState({})

  const [firstGroup] = useState(emptyGroup)
  const [collapsed, setCollapsed] = useState(new Set())
  const [newGroup, setNewGroup] = useState(null)
  const groups = session.fixtureGroups.length ? session.fixtureGroups : [firstGroup]
  const allCollapsed = groups.every(g => collapsed.has(g.id))
  const toggle = id => setCollapsed(previous => {
    const next = new Set(previous)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const update = (id, field, value) => {
    updateSession({
      fixtureGroups: groups.map(g =>
        g.id === id ? { ...g, [field]: value } : g
      ),
    })
  }

  const updateAttr = (id, attrKey, value) => {
    updateSession({
      fixtureGroups: groups.map(g =>
        g.id === id
          ? { ...g, attributesCustomized: true, permissions:{...g.permissions,[attrKey]:false}, attributes: { ...g.attributes, [attrKey]: value } }
          : g
      ),
    })
  }

  const updateProfileState = (id, patch) => {
    revisions.current.set(id,(revisions.current.get(id) || 0)+1)
    setProfileUiState((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || {}), ...patch },
    }))
  }

  const searchProfiles = async (group) => {
    const state = profileUiState[group.id] || {}
    const query = state.query || group.maGroupName || group.fixtureType

    updateProfileState(group.id, { loading: true, error: '', results: [] })
    const revision = revisions.current.get(group.id)
    let problem
    const results = await searchFixtureDefinitions({ query, reportError:message=>{problem=message} })
    if (revisions.current.get(group.id)!==revision) return
    if (useStore.getState().session!==session) return updateProfileState(group.id,{loading:false,error:'Setup changed. Search again.'})

    if (results.length === 0) {
      updateProfileState(group.id, {
        loading: false,
        results: [],
        error: problem ? problem+'. Retry Search or use manual type and attributes.' : 'No online profiles found. You can continue with manual type and attributes.',
      })
      return
    }

    updateProfileState(group.id, {
      loading: false,
      error: '',
      results,
      selectedProfileId: results[0].id,
      selectedModeName: results[0].modes?.[0]?.name || '',
    })
  }

  const updateFixtureType = (id, fixtureType) => {
    const defaults = getDefaultAttributes(fixtureType)
    updateSession({
      fixtureGroups: groups.map((g) => {
        if (g.id !== id) return g
        return {
          ...g,
          fixtureType,
          permissions:denyAll(),
          attributes: g.attributesCustomized ? g.attributes : defaults,
        }
      }),
    })
  }

  const importSelectedProfile = async (group) => {
    const state = profileUiState[group.id] || {}
    if (!state.selectedProfileId) return

    const profileSummary = (state.results || []).find(r => r.id === state.selectedProfileId)
    if (!profileSummary) return

    updateProfileState(group.id, { importing: true, error: '' })
    const revision = revisions.current.get(group.id)
    let problem
    const profile = await getFixtureProfile(profileSummary, state.selectedModeName, message=>{problem=message})
    if (revisions.current.get(group.id)!==revision) return
    if (useStore.getState().session!==session) return updateProfileState(group.id,{importing:false,error:'Setup changed. Import again.'})

    if (!profile) {
      updateProfileState(group.id, {
        importing: false,
        error: problem ? problem+'. Retry Import or use manual type and attributes.' : 'No exact readable mode. Check profile and mode. Manual workflow is still available.',
      })
      return
    }

    updateSession({
      fixtureGroups: groups.map(g =>
        g.id === group.id
          ? {
              ...g,
              permissions:denyAll(),
              profile:{id:profileSummary.id,mode:profile.selectedModeName,revision:profile.raw?.revision || null},
              fixtureType: g.attributesCustomized ? g.fixtureType : profile.fixtureType || g.fixtureType,
              attributes: g.attributesCustomized ? g.attributes : {
                ...getDefaultCapabilities(),
                ...(profile.capabilities || {}),
              },
            }
          : g
      ),
    })

    updateProfileState(group.id, {
      importing: false,
      importedLabel: `${profile.manufacturer} ${profile.model}${profile.selectedModeName ? ` (${profile.selectedModeName})` : ''}`,
      modes: profile.modes || [],
      selectedModeName: profile.selectedModeName || '',
      error: '',
    })
  }

  const addGroup = () => {
    const group = emptyGroup()
    setNewGroup(group.id)
    updateSession({ fixtureGroups: [...groups, group] })
  }

  const removeGroup = (id) => {
    updateSession({ fixtureGroups: groups.filter(g => g.id !== id) })
  }

  return (
    <div>
      <h2 className={styles.stepTitle}>Fixture groups</h2>

      <div className={styles.showName}>
        <label className={styles.label} htmlFor="show-name">Show name</label>
        <input
          id="show-name"
          className={styles.input}
          placeholder="e.g. Friday Club Night"
          value={session.name || ''}
          onChange={e => updateSession({ name: e.target.value })}
        />
      </div>

      <p className={styles.stepDesc}>Import groups or enter their grandMA3 names or numbers. Select only the attributes each group supports.</p>
      <ImportFromConsole />

      {groups.length > 1 && <div className={styles.groupTools}>
        <button className={styles.addBtn}
          onClick={() => setCollapsed(new Set(allCollapsed ? [] : groups.map(g => g.id)))}>
          {allCollapsed ? 'Expand all' : 'Collapse all'}
        </button>
      </div>}
      {groups.map((group, idx) => {
        const rowState = profileUiState[group.id] || {}
        const closed = collapsed.has(group.id)

        return (
          <div key={group.id} className={`${styles.card} ${styles.groupCard}`}>
            <div className={styles.groupHeading}>
              <button onClick={() => toggle(group.id)} aria-expanded={!closed} aria-controls={`group-fields-${idx}`}>
                <span aria-hidden="true">{closed ? '▸' : '▾'}</span>
                <span>Group {idx + 1}</span>
                {closed && <><strong>{group.maGroupName || 'Unnamed'}</strong><span>{group.fixtureType}</span></>}
              </button>
              {groups.length > 1 && (
                <button className={styles.deleteBtn} aria-label={`Remove group ${idx + 1}`} onClick={() => removeGroup(group.id)}>✕</button>
              )}
            </div>

            <div id={`group-fields-${idx}`} hidden={closed} className={styles.groupBody}>
              <div className={styles.row}>
                <div style={{ flex: 1 }}>
                  <label className={styles.label} htmlFor={`group-name-${idx}`}>grandMA3 group name or number</label>
                  <input
                    id={`group-name-${idx}`}
                    autoFocus={group.id === newGroup}
                    className={styles.input}
                    placeholder="e.g. Moving Heads or Group 3"
                    value={group.maGroupName}
                    onChange={e => update(group.id, 'maGroupName', e.target.value)}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <label className={styles.label} htmlFor={`group-type-${idx}`}>Fixture type</label>
                  <select
                    id={`group-type-${idx}`}
                    className={styles.input}
                    value={group.fixtureType}
                    onChange={e => updateFixtureType(group.id, e.target.value)}
                  >
                    {FIXTURE_TYPES.map(t => <option key={t}>{t}</option>)}
                  </select>
                </div>
              </div>

              <div className={styles.label} style={{ marginTop: 14 }}>Fixture capabilities</div>
              <p className={styles.hint}>Changing fixture type or profile clears output permissions. Review routing below before building.</p>
              <div className={styles.capabilities}>
                {ATTRIBUTES.map(attr => (
                  <label key={attr.key} className={styles.checkboxLabel}>
                    <input
                      type="checkbox"
                      checked={!!group.attributes[attr.key]}
                      onChange={e => updateAttr(group.id, attr.key, e.target.checked)}
                    />
                    {attr.label}
                  </label>
                ))}
              </div>

              {group.maGroupName && <FixtureRoutes group={group} session={session}/>}
              <details className={styles.advanced} style={{ margin: '10px 0 0' }}>
                <summary>Online fixture lookup</summary>
                <div className={styles.row}>
                  <div style={{ flex: 1 }}>
                    <input
                      className={styles.input}
                      aria-label="Search fixture profiles"
                      placeholder="Manufacturer or model"
                      value={rowState.query || ''}
                      onChange={(e) => updateProfileState(group.id, { query: e.target.value, loading:false, importing:false, results:[] })}
                    />
                  </div>
                  <button className={styles.btnSecondary} onClick={() => searchProfiles(group)}>
                    {rowState.loading ? 'Searching…' : 'Search'}
                  </button>
                </div>

                {rowState.results?.length > 0 && (
                  <div className={styles.row}>
                    <div style={{ flex: 3 }}>
                      <select
                        className={styles.input}
                        aria-label="Fixture profile"
                        value={rowState.selectedProfileId || ''}
                        onChange={(e) => {
                          const selected = rowState.results.find(r => r.id === e.target.value)
                          updateProfileState(group.id, {
                            selectedProfileId: e.target.value,
                            selectedModeName: selected?.modes?.[0]?.name || '',
                          })
                        }}
                      >
                        {rowState.results.map((result) => (
                          <option key={result.id} value={result.id}>
                            {result.manufacturer} — {result.model}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div style={{ flex: 2 }}>
                      <input
                        className={styles.input}
                        placeholder="Mode name (optional)"
                        value={rowState.selectedModeName || ''}
                        onChange={(e) => updateProfileState(group.id, { selectedModeName: e.target.value, importing:false })}
                      />
                    </div>
                    <button className={styles.btnSecondary} onClick={() => importSelectedProfile(group)}>
                      {rowState.importing ? 'Importing…' : 'Import'}
                    </button>
                  </div>
                )}

                {rowState.importedLabel && <p className={styles.hint}>Imported: {rowState.importedLabel}</p>}
                {rowState.error && <p className={styles.hint} style={{ color: 'var(--red)' }}>{rowState.error}</p>}
              </details>
            </div>
          </div>
        )
      })}

      <button className={styles.addGroup} onClick={addGroup}>
        + Add Group
      </button>
    </div>
  )
}
