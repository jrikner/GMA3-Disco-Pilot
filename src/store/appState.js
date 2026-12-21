import { readLink, writeLink } from '../djlink/lastLink.js'
import { durableFields, normalizeSetup } from './validateSetup.js'
import {clampInputGain, gainModePatch} from '../audio/inputGain.js'
/**
 * Global app state (Zustand).
 *
 * Keep the rig, console address, show numbers and audio input across
 * restarts. Live values are never persisted.
 */

import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { DEFAULT_SHOW_CONFIG } from '../ma3/showPlan.js'
import { invalidateDestination, DEFAULT_OSC_PREFIX } from '../osc/client.js'

const SETUP_VERSION = 3
const { looks: _unused, ...showDefaults } = DEFAULT_SHOW_CONFIG

export const DEFAULT_SESSION = {
  name: '',
  fixtureGroups: [],      // [{ id, fixtureType, maGroupName, attributes: { pt, rgb, colorWheel, ... } }]
  avoidColors: [],        // [{ h, s, l, label }]
  emphasizeColors: [],    // [{ h, s, l, label }]
  tonightContexts: [],    // ['edm', 'hiphop', ...]
  show: showDefaults,
  builtAt: null,          // when the build script was last sent to the console
  builtLibrary: null,     // the library size it was built with ('full' | 'compact')
}

// Keep the inventory for safe cleanup. A setup that depended on command
// overrides or fixed cues must be built again before it can control the desk.
function recipeSession(session) {
  const hasCommands = session.actions && Object.keys(session.actions).length > 0
  const fixed = session.show?.looks != null && session.show.looks !== 'layers'
  const rebuild = fixed || hasCommands || (session.builtAt && !session.buildInventory?.protectedScript)
  if (!rebuild && !('actions' in session) && !Object.hasOwn(session.show || {}, 'looks')) return session
  const clean = { ...session, show: { ...session.show } }
  delete clean.actions
  delete clean.show.looks
  if (rebuild) {
    clean.builtAt = null
    clean.builtLibrary = null
    if (clean.buildInventory) {
      clean.buildInventory = { ...clean.buildInventory }
      delete clean.buildInventory.protectedScript
    }
  }
  return clean
}

function loadSession(session) {
  return recipeSession({ ...DEFAULT_SESSION, ...session, show: { ...showDefaults, ...session?.show } })
}

const listeners = new Set()
let saveStatus = {error:'',readOnly:false}
export const getSaveStatus = () => saveStatus
export function onSaveStatus(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function reportSave(error='',readOnly=false) {
  if(saveStatus.error===error && saveStatus.readOnly===readOnly) return
  saveStatus = {error,readOnly}
  for (const listener of listeners) listener()
}
export function retrySave() {
  storage?.retry()
}

// Preserve the previous bytes when JSON is damaged, the schema is newer,
// or a durable record is invalid. No automatic migration may write past this.
export function setupStorage(storage) {
  let previous, pending, readOnly=false
  function save(key,value) {
    if (readOnly) return
    pending = {key,value}
    try {
      durableFields(value.state)
      storage.setItem(key,value)
      pending = null
      reportSave()
    } catch (e) { reportSave('Unsaved changes · '+e.message) }
  }
  return {
    getItem(key) {
      try {
        const saved = storage.getItem(key)
        if (saved==null) return null
        const version = saved.version ?? 0
        if (!Number.isInteger(version) || version<0 || version>SETUP_VERSION) throw Error('Unsupported setup version '+version)
        const state = durableFields(saved.state)
        const session = recipeSession(state.session)
        const sanitized = {state:{...state,session},version}
        if (version === SETUP_VERSION && session !== state.session) save(key,sanitized)
        return sanitized
      } catch (e) {
        readOnly=true
        reportSave('Read-only recovery · '+e.message+'. The previous autosave is untouched. Save a separate setup.',true)
        return null
      }
    },
    seed(state) { previous = state },
    retry() { if (pending) save(pending.key,pending.value) },
    setItem(key, value) {
      const state = value.state
      if (previous && state.session === previous.session && state.audioDeviceId === previous.audioDeviceId
          && state.danteRoute === previous.danteRoute && state.inputGain === previous.inputGain && state.autoInputGain === previous.autoInputGain
          && state.manualInputGain === previous.manualInputGain && state.profileName === previous.profileName
          && ['host','port','prefix'].every(k => state.osc[k] === previous.osc[k])) return
      previous = state
      save(key,value)
    },
    removeItem(key) { if (!readOnly) { previous = undefined; return storage.removeItem(key) } },
  }
}

function durableSetup(s) {
  return {
    session: s.session,
    profileName:s.profileName,
    osc: { host: s.osc.host, port: s.osc.port, prefix: s.osc.prefix },
    audioDeviceId: s.audioDeviceId,
    danteRoute: s.danteRoute,
    inputGain: s.inputGain,
    manualInputGain: s.manualInputGain,
    autoInputGain: s.autoInputGain,
  }
}

// Local listening choices belong to this session only, never to a saved show.
const djDefaults = {
  djAddress: '', djChoice: 'audio', djMixer: null, djScan: 0, djAttempt: 0,
  djState: { devices: [], listening: false, status: 'Off' },
}

const local = createJSONStorage(() => window.localStorage)
const storage = local && setupStorage(local)
const useStore = create(persist((set, get) => ({
  // ── Navigation ──────────────────────────────────────────────────────────────
  ...djDefaults,
  setDjAddress: address => set(s => ({
    ...djDefaults, djAddress: address, djAttempt: s.djAttempt + 1,
    djChoice: address && address !== '*' && (!s.djAddress || s.djChoice === 'auto') ? 'auto' : 'audio',
  })),
  scanDj: () => set(s => ({
    djAddress: s.djAddress || '*', djScan: Date.now(),
    // Retry a failed listener. Never restart a healthy source during a scan.
    djAttempt: s.djAttempt + (s.djState.listening ? 0 : 1),
  })),
  chooseDj: djChoice => set({ djChoice }),
  chooseMixer: djMixer => set({ djMixer }),
  djLast: readLink(globalThis.window?.localStorage),
  // A network this Mac no longer has under that address is looked for everywhere: the pairing goes by hardware address.
  resumeDj: async () => {
    const { djLast: last, djAddress } = get()
    if (!last || djAddress) return
    const networks = await window.electronAPI?.djInterfaces?.().catch(() => null) ?? []
    if (get().djAddress) return
    get().setDjAddress(networks.some(n => n.address === last.address) ? last.address : '*')
    set({ djChoice: last.choice, djMixer: last.mixer, djScan: Date.now() })
  },
  screen: 'home',  // 'home' | 'wizard' | 'dashboard'
  wizardStep: 0,
  setScreen: (screen) => set({ screen }),
  setWizardStep: (step) => set({ wizardStep: step }),

  // Snapshot before replacing any fields. Even a reload during rehearsal must
  // leave the original setup, destination and audio preferences untouched.
  beforeExample: null,
  startExample: () => set(s => {
    if (s.beforeExample || s.screen !== 'home') return s
    const initial = useStore.getInitialState()
    return {
      beforeExample: s,
      screen: 'dashboard',
      ...djDefaults, run: null, history: [], live: initial.live, overrides: initial.overrides,
      session: {
        ...DEFAULT_SESSION,
        name: 'Band example',
        fixtureGroups: [{ id: 'example', fixtureType: 'Moving head', maGroupName: 'Example heads',
          attributes: { rgb: true, pt: true } }],
        tonightContexts: ['rock'],
        performance: { type: 'band', noFlash: true, noStrobe: true },
      },
    }
  }),
  // Live choices made on the dashboard (effect bans, Band or DJ, phase, drops). They outlast a visit
  // to Overview or Setup and end with this run: never saved, cleared when another setup opens.
  run: null,
  setRun: run => set({ run }),
  exitExample: () => set(s => s.beforeExample || s),

  // ── Session (the setup) ─────────────────────────────────────────────────────
  session: { ...DEFAULT_SESSION },
  profileName:null, savedSession:null,
  markSaved: (profileName,session) => set({profileName,savedSession:session}),
  updateSession: (patch) => set(s => ({ session: recipeSession({ ...s.session, ...patch }) })),
  updateShow: (patch) => set(s => ({
    session: recipeSession({ ...s.session, show: { ...showDefaults, ...s.session.show, ...patch } }),
  })),
  resetSession: () => get().replaceSession({}),
  replaceSession: (session,profileName=null) => {
    const next=loadSession(normalizeSetup({fixtureGroups:[],...session}))
    set({
    session:next,profileName,savedSession:profileName ? next : null,
    wizardStep: 0, history: [], run: null, ...djDefaults,
    overrides: { lockedGenre: null, disabledPhasers: {}, manualBpm: null, blackout: false, holdFreeze: false },
    live: { ...useStore.getInitialState().live },
    })
  },

  // ── Console link ────────────────────────────────────────────────────────────
  osc: {
    host: '127.0.0.1',
    port: 8000,
    prefix: DEFAULT_OSC_PREFIX,
    ready: false,       // socket open — UDP gives no delivery confirmation
    reachable: null,    // did grandMA3 answer: true | false | null (unknown)
    lastError: null,
  },
  updateOsc: patch => {
    const old=get().osc
    const changed=['host','port','prefix'].some(key=>key in patch && old[key]!==patch[key])
    if (changed) invalidateDestination()
    set({osc:{...old,...patch,...(changed && {ready:false,reachable:null,lastError:null})}})
  },

  // ── Live audio state ────────────────────────────────────────────────────────
  live: {
    bpm: 0,
    energy: 0,
    spectralCentroid: 0,
    isSilent: true,
    isCapturing: false,
    genre: 'unknown',
    genreConfidence: 0,
    topGenres: [],
    audioError: null,
    genreDetectorStatus: null,
  },
  updateLive: (patch) => set((s) => ({ live: { ...s.live, ...patch } })),

  // ── Operator overrides ──────────────────────────────────────────────────────
  overrides: {
    lockedGenre: null,
    disabledPhasers: {},  // { pulse: true, circle: true, ... }
    manualBpm: null,
    blackout: false,
    holdFreeze: false,
  },
  setLockedGenre: (genre) => set((s) => ({ overrides: { ...s.overrides, lockedGenre: genre } })),
  clearLockedGenre: () => set((s) => ({ overrides: { ...s.overrides, lockedGenre: null } })),
  setManualBpm: (bpm) => set((s) => ({ overrides: { ...s.overrides, manualBpm: bpm } })),
  clearManualBpm: () => set((s) => ({ overrides: { ...s.overrides, manualBpm: null } })),
  togglePhaser: (key) => set((s) => ({
    overrides: {
      ...s.overrides,
      disabledPhasers: { ...s.overrides.disabledPhasers, [key]: !s.overrides.disabledPhasers[key] },
    },
  })),
  setBlackout: (val) => set((s) => ({ overrides: { ...s.overrides, blackout: val } })),
  setHoldFreeze: (val) => set((s) => ({ overrides: { ...s.overrides, holdFreeze: val } })),

  // ── Audio input ─────────────────────────────────────────────────────────────
  audioDeviceId: null,
  danteRoute: null,
  setAudioDeviceId: (id, route) => set(s=>({ audioDeviceId:id, inputGain:clampInputGain(s.inputGain,id), ...(route ? {danteRoute:route} : {}) })),
  inputGain: 1.6,
  manualInputGain: 1.6,
  autoInputGain: true,
  setInputGain: (value) => set(s=>({ inputGain:clampInputGain(value,s.audioDeviceId) })),
  setAutoInputGain: (value) => set(s=>gainModePatch(s,value)),

  // ── Session history ─────────────────────────────────────────────────────────
  history: [],  // [{ ts, genre, bpm, confidence }]
  appendHistory: (entry) => set((s) => ({ history: [...s.history.slice(-499), entry] })),
  clearHistory: () => set({ history: [] }),
}), {
  name: 'disco-pilot',
  storage,
  onRehydrateStorage: () => state => storage?.seed(state),
  version: SETUP_VERSION,
  partialize: s => durableSetup(s.beforeExample || s),
  merge: (persisted, current) => ({
    ...current,
    ...(persisted ? durableFields(persisted) : {}),
    beforeExample: null,
    session: loadSession(persisted?.session),
    osc: { ...current.osc, ...(persisted?.osc || {}) },
  }),
  migrate: (persisted, version) => {
    const osc = persisted?.osc
    if (version < 3 && ['127.0.0.1', 'localhost'].includes(osc?.host) && osc.prefix === 'gma3') {
      return { ...persisted, osc: { ...osc, prefix: '' } }
    }
    return persisted
  },
}))

useStore.subscribe((s, p) => {
  if (!s.djAddress || s.beforeExample || (s.djAddress === p.djAddress && s.djChoice === p.djChoice && s.djMixer === p.djMixer)) return
  const djLast = { address: s.djAddress, choice: s.djChoice, mixer: s.djMixer }
  writeLink(globalThis.window?.localStorage, djLast)
  useStore.setState({ djLast })
})

export default useStore
