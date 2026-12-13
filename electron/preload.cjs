const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  // OSC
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
    ipcRenderer.on('permissions:microphone', (_, data) => cb(data))
    return () => ipcRenderer.removeAllListeners('permissions:microphone')
  },

  // File operations
  fileSave: (opts) => ipcRenderer.invoke('file:save', opts),

  // Profile persistence
  profileSave: (opts) => ipcRenderer.invoke('profile:save', opts),
  profileLoad: (opts) => ipcRenderer.invoke('profile:load', opts),
  profileList: () => ipcRenderer.invoke('profile:list'),

  // Network helper (runs in main process to avoid renderer CORS issues)
  netFetchJson: (opts) => ipcRenderer.invoke('net:fetchJson', opts),
})
