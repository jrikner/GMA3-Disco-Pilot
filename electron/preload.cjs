const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  isolated: process.argv.includes('--disco-isolated'),
  trackData: process.argv.includes('--disco-track-data'),
  requestMicrophone: () => ipcRenderer.invoke('audio:microphone'),
  danteOutput: () => ipcRenderer.invoke('dante:output'),
  danteInterfaces: () => ipcRenderer.invoke('dante:interfaces'),
  danteScan: (id,address) => ipcRenderer.invoke('dante:scan',id,address),
  danteRenew: id => ipcRenderer.send('dante:renew',id),
  danteCancel: id => ipcRenderer.invoke('dante:cancel',id),
  danteStart: (id,route) => ipcRenderer.invoke('dante:start',id,route),
  danteStop: id => ipcRenderer.invoke('dante:stop',id),
  onDanteInput: (id,cb) => {
    const listener = (_,token,payload) => {
      if (token !== id) return
      try { cb(payload) }
      finally { if (payload.samples) ipcRenderer.send('dante:ack',id) }
    }
    ipcRenderer.on('dante:input', listener)
    return () => ipcRenderer.removeListener('dante:input', listener)
  },
  djInterfaces: () => ipcRenderer.invoke('djlink:interfaces'),
  djStart: (address, generation) => ipcRenderer.invoke('djlink:start', address, generation),
  djStop: generation => ipcRenderer.invoke('djlink:stop', generation),
  djTracks: (enabled, generation, number, load) => ipcRenderer.invoke('djlink:tracks', enabled, generation, number, load),
  onDjTrack: cb => {
    const listener = (_, state) => cb(state)
    ipcRenderer.on('djlink:track', listener)
    return () => ipcRenderer.removeListener('djlink:track', listener)
  },
  onDjState: cb => {
    const listener = (_, state) => cb(state)
    ipcRenderer.on('djlink:state', listener)
    return () => ipcRenderer.removeListener('djlink:state', listener)
  },

  // OSC
  networkRoute: (opts) => ipcRenderer.invoke('net:route', opts),
  oscConnect: (opts) => ipcRenderer.invoke('osc:connect', opts),
  oscSend: (msg) => ipcRenderer.invoke('osc:send', msg),
  oscDisconnect: () => ipcRenderer.invoke('osc:disconnect'),
  oscStartReceive: (opts) => ipcRenderer.invoke('osc:startReceive', opts),
  onOscReceived: (cb) => {
    // Several parts of the app listen at once (show import, live layout):
    // stopping one must not stop the others.
    const listener = (_, data) => cb(data)
    ipcRenderer.on('osc:received', listener)
    return () => ipcRenderer.removeListener('osc:received', listener)
  },

  // Permissions
  onMicrophonePermission: (cb) => {
    const listener = (_, data) => cb(data)
    ipcRenderer.on('permissions:microphone', listener)
    return () => ipcRenderer.removeListener('permissions:microphone', listener)
  },

  // File operations
  exportPlugin: (opts) => ipcRenderer.invoke('plugin:export', opts),
  fileSave: (opts) => ipcRenderer.invoke('file:save', opts),

  // Show log
  logAppend: (opts) => ipcRenderer.invoke('log:append', opts),
  logReveal: () => ipcRenderer.invoke('log:reveal'),

  // Profile persistence
  setArmed: on => ipcRenderer.send('output:armed', on),
  onRelease: callback => {
    const listener = () => callback()
    ipcRenderer.on('output:release', listener)
    return () => ipcRenderer.removeListener('output:release', listener)
  },
  released: () => ipcRenderer.send('output:released'),
  setSaveEnabled: enabled => ipcRenderer.send('setup:can-save', enabled),
  onSaveSetup: callback => {
    const listener = () => callback()
    ipcRenderer.on('setup:save', listener)
    return () => ipcRenderer.removeListener('setup:save', listener)
  },
  profileSave: (opts) => ipcRenderer.invoke('profile:save', opts),
  profileLoad: (opts) => ipcRenderer.invoke('profile:load', opts),
  profileList: () => ipcRenderer.invoke('profile:list'),

  // Network helper (runs in main process to avoid renderer CORS issues)
  netFetchJson: (opts) => ipcRenderer.invoke('net:fetchJson', opts),
})
