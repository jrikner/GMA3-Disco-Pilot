const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  djInterfaces: () => ipcRenderer.invoke('djlink:interfaces'),
  djStart: address => ipcRenderer.invoke('djlink:start', address),
  djStop: () => ipcRenderer.invoke('djlink:stop'),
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

  // Profile persistence
  profileSave: (opts) => ipcRenderer.invoke('profile:save', opts),
  profileLoad: (opts) => ipcRenderer.invoke('profile:load', opts),
  profileList: () => ipcRenderer.invoke('profile:list'),

  // Network helper (runs in main process to avoid renderer CORS issues)
  netFetchJson: (opts) => ipcRenderer.invoke('net:fetchJson', opts),
})
