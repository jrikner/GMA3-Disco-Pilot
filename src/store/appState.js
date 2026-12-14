/**
 * Global app state (Zustand).
 *
 * The setup (rig, console address, show numbers, command overrides, audio
 * input) is persisted, so a restart mid-show comes straight back to the
 * dashboard with nothing to re-enter. Live values are never persisted.
 */

import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { DEFAULT_SHOW_CONFIG } from '../ma3/showPlan.js'
import { DEFAULT_OSC_PREFIX } from '../osc/client.js'

export const DEFAULT_SESSION = {
  name: '',
  fixtureGroups: [],      // [{ id, fixtureType, maGroupName, attributes: { pt, rgb, colorWheel, ... } }]
  avoidColors: [],        // [{ h, s, l, label }]
  emphasizeColors: [],    // [{ h, s, l, label }]
  tonightContexts: [],    // ['edm', 'hiphop', ...]
  show: { ...DEFAULT_SHOW_CONFIG },
  actions: {},            // action id → operator's own command ("-" = send nothing)
  builtAt: null,          // when the build script was last sent to the console
  builtLibrary: null,     // the library size it was built with ('full' | 'compact')
}

// Compare the durable references before JSON serialization. Meter updates are transient.
export function setupStorage(storage) {
  let previous
  return {
    ...storage,
    seed(state) { previous = state },
    setItem(key, value) {
      const state = value.state
      if (previous && state.session === previous.session && state.audioDeviceId === previous.audioDeviceId
          && state.inputGain === previous.inputGain && state.autoInputGain === previous.autoInputGain
          && ['host', 'port', 'prefix'].every(k => state.osc[k] === previous.osc[k])) return
      const result = storage.setItem(key, value)
      previous = state
      return result
    },
    removeItem(key) { previous = undefined; return storage.removeItem(key) },
  }
}

const local = createJSONStorage(() => window.localStorage)
const storage = local && setupStorage(local)
const useStore = create(persist((set, get) => ({
  // ── Navigation ──────────────────────────────────────────────────────────────
  djAddress: '',
  setDjAddress: djAddress => set({ djAddress }),
  screen: 'home',  // 'home' | 'wizard' | 'dashboard'
  wizardStep: 0,
  setScreen: (screen) => set({ screen }),
  setWizardStep: (step) => set({ wizardStep: step }),

  // ── Session (the setup) ─────────────────────────────────────────────────────
  session: { ...DEFAULT_SESSION },
  updateSession: (patch) => set((s) => ({ session: { ...s.session, ...patch } })),
  updateShow: (patch) => set((s) => ({
    session: { ...s.session, show: { ...DEFAULT_SHOW_CONFIG, ...s.session.show, ...patch } },
  })),
  setAction: (id, command) => set((s) => {
    const actions = { ...(s.session.actions || {}) }
    if (String(command ?? '').trim()) actions[id] = command
    else delete actions[id]
    return { session: { ...s.session, actions } }
  }),
  resetSession: () => get().replaceSession({}),
  replaceSession: (session) => set({
    session: { ...DEFAULT_SESSION, ...session, show: { ...DEFAULT_SHOW_CONFIG, ...session.show } },
    wizardStep: 0, history: [], djAddress: "",
    overrides: { lockedGenre: null, disabledPhasers: {}, manualBpm: null, blackout: false, holdFreeze: false },
    live: { ...useStore.getInitialState().live },
  }),

  // ── Console link ────────────────────────────────────────────────────────────
  osc: {
    host: '127.0.0.1',
    port: 8000,
    prefix: DEFAULT_OSC_PREFIX,
    ready: false,       // socket open — UDP gives no delivery confirmation
    reachable: null,    // did grandMA3 answer: true | false | null (unknown)
    lastError: null,
  },
  updateOsc: (patch) => set((s) => ({ osc: { ...s.osc, ...patch } })),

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
  setAudioDeviceId: (id) => set({ audioDeviceId: id }),
  inputGain: 1.6,
  autoInputGain: true,
  setInputGain: (value) => set({ inputGain: Math.min(8, Math.max(0.25, value)) }),
  setAutoInputGain: (value) => set({ autoInputGain: !!value }),

  // ── Session history ─────────────────────────────────────────────────────────
  history: [],  // [{ ts, genre, bpm, confidence }]
  appendHistory: (entry) => set((s) => ({ history: [...s.history.slice(-499), entry] })),
  clearHistory: () => set({ history: [] }),
}), {
  name: 'disco-pilot',
  storage,
  onRehydrateStorage: () => state => storage?.seed(state),
  version: 3,
  partialize: (s) => ({
    session: s.session,
    osc: { host: s.osc.host, port: s.osc.port, prefix: s.osc.prefix },
    audioDeviceId: s.audioDeviceId,
    inputGain: s.inputGain,
    autoInputGain: s.autoInputGain,
  }),
  merge: (persisted, current) => ({
    ...current,
    ...persisted,
    session: {
      ...current.session,
      ...(persisted?.session || {}),
      show: { ...DEFAULT_SHOW_CONFIG, ...(persisted?.session?.show || {}) },
    },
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

export default useStore
