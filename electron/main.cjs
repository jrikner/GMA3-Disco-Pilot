const { app, BrowserWindow, Menu, MenuItem, ipcMain, session, systemPreferences } = require('electron')
const path = require('path')
const { Client, Server } = require('node-osc')
const { openReceive } = require('./oscReceive.cjs')
const http = require('http')
const https = require('https')
const fs = require('fs')
const os = require('os')
const { execFile } = require('child_process')

const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged

let mainWindow
let oscClient = null
let oscServer = null
let oscServerPort = null

// Closing a socket twice throws "Not running", and on macOS the app outlives
// its window, so every close goes through here and forgets the handle.
function closeOscClient() {
  try { oscClient?.close() } catch { /* already closed */ }
  oscClient = null
}
function closeOscServer() {
  try { oscServer?.close() } catch { /* already closed */ }
  oscServer = null
}
let microphonePermissionState = {
  granted: process.platform === 'darwin' ? null : true,
  error: null,
}

function fetchJsonViaNode(url, timeoutMs = 10000, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (!url || typeof url !== 'string') {
      reject(new Error('A valid URL string is required'))
      return
    }

    const parsed = new URL(url)
    const client = parsed.protocol === 'http:' ? http : https

    const req = client.get(url, {
      headers: {
        'Accept': 'application/json,text/plain,*/*',
        'User-Agent': 'GMA3-Disco-Pilot/1.0 (+https://github.com)',
      },
    }, (res) => {
      const { statusCode = 0, headers } = res

      if ([301, 302, 307, 308].includes(statusCode) && headers.location) {
        res.resume()
        if (redirectCount >= 5) {
          reject(new Error(`Too many redirects while requesting ${url}`))
          return
        }
        const nextUrl = new URL(headers.location, url).toString()
        fetchJsonViaNode(nextUrl, timeoutMs, redirectCount + 1).then(resolve).catch(reject)
        return
      }

      if (statusCode < 200 || statusCode >= 300) {
        res.resume()
        reject(new Error(`HTTP ${statusCode} from ${url}`))
        return
      }

      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        try {
          const raw = Buffer.concat(chunks).toString('utf8')
          resolve(JSON.parse(raw))
        } catch (error) {
          reject(new Error(`Invalid JSON from ${url}: ${error.message}`))
        }
      })
    })

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Timeout fetching ${url}`))
    })

    req.on('error', reject)
  })
}

function sendMicrophonePermissionState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('permissions:microphone', microphonePermissionState)
  }
}

function normalizeAppUrl(value = '') {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function isTrustedAppUrl(value = '') {
  const normalized = normalizeAppUrl(value)
  if (!normalized) return false

  if (isDev) {
    return normalized.startsWith('http://localhost:5173') || normalized.startsWith('http://127.0.0.1:5173')
  }

  return normalized === 'file://' || normalized.startsWith('file://')
}

function isTrustedAppRequest(webContents, details = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return false
  if (webContents !== mainWindow.webContents) return false

  const candidateUrls = [
    details.requestingOrigin,
    details.securityOrigin,
    details.embeddingOrigin,
    details.requestingUrl,
    typeof webContents.getURL === 'function' ? webContents.getURL() : '',
  ]

  if (candidateUrls.some(isTrustedAppUrl)) {
    return true
  }

  if (!isDev) {
    return candidateUrls.every((value) => !normalizeAppUrl(value))
  }

  return false
}

function updateDeniedMicrophonePermission() {
  microphonePermissionState = {
    granted: false,
    error: 'Microphone access was denied in macOS. Enable microphone access for GMA3 Disco Pilot in System Settings → Privacy & Security → Microphone.',
  }
  sendMicrophonePermissionState()
}

const rendererCsp = require('./csp.cjs').rendererCsp({ isDev })

function registerContentSecurityPolicy() {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.resourceType !== 'mainFrame') {
      callback({ responseHeaders: details.responseHeaders })
      return
    }

    const responseHeaders = { ...details.responseHeaders }
    responseHeaders['Content-Security-Policy'] = [rendererCsp]
    callback({ responseHeaders })
  })
}

function registerPermissionHandlers() {
  const permissionHandler = (webContents, permission, callback, details = {}) => {
    if (permission === 'media' || permission === 'audioCapture') {
      const trustedRequest = isTrustedAppRequest(webContents, details)
      const allowed = trustedRequest && microphonePermissionState.granted !== false
      if (trustedRequest && !allowed) {
        updateDeniedMicrophonePermission()
      }
      callback(allowed)
      return
    }

    callback(false)
  }

  const permissionCheckHandler = (webContents, permission, requestingOrigin, details = {}) => {
    if (permission === 'media' || permission === 'audioCapture') {
      const trustedRequest = isTrustedAppRequest(webContents, { ...details, requestingOrigin })
      const allowed = trustedRequest && microphonePermissionState.granted !== false
      if (trustedRequest && !allowed) {
        updateDeniedMicrophonePermission()
      }
      return allowed
    }

    return false
  }

  session.defaultSession.setPermissionRequestHandler(permissionHandler)
  session.defaultSession.setPermissionCheckHandler(permissionCheckHandler)
}

async function requestMicrophoneAccess() {
  if (process.platform !== 'darwin') {
    microphonePermissionState = { granted: true, error: null }
    return
  }

  const currentStatus = systemPreferences.getMediaAccessStatus('microphone')
  if (currentStatus === 'granted') {
    microphonePermissionState = { granted: true, error: null }
    return
  }

  const granted = await systemPreferences.askForMediaAccess('microphone')
  microphonePermissionState = granted
    ? { granted: true, error: null }
    : {
        granted: false,
        error: 'Microphone access was denied in macOS. Enable microphone access for GMA3 Disco Pilot in System Settings → Privacy & Security → Microphone.',
      }
}

function probeOscHost(host) {
  return new Promise((resolve) => {
    const target = String(host || '').trim()
    if (!target) {
      resolve({ reachable: false, error: 'Host is required' })
      return
    }

    const pingArgs = process.platform === 'darwin'
      ? ['-c', '1', '-t', '1', target]
      : ['-c', '1', '-W', '1', target]

    execFile('ping', pingArgs, { timeout: 2000 }, (error) => {
      if (!error) {
        resolve({ reachable: true })
        return
      }

      if (error.code === 'ENOENT') {
        resolve({
          reachable: null,
          warning: 'Ping is unavailable on this system, so the console could not be verified.',
        })
        return
      }

      resolve({
        reachable: false,
        warning: 'No ping reply from that address. Check the IP and that both machines are on the same network.',
      })
    })
  })
}

const djLink = require('./djLink.cjs')
const trackBridge = require('./trackBridge.cjs')
let stopDj, djGeneration, djAddress, stopTracks, closingTracks
function endTracks() {
  if (stopTracks) closingTracks = stopTracks()
  stopTracks = null
  return closingTracks
}
app.on('before-quit', () => stopListening())
function stopListening() {
  endTracks()
  stopDj?.()
  stopDj = null
  djGeneration = null
}
function currentFrame(event) {
  return mainWindow && !mainWindow.isDestroyed() && event.senderFrame === mainWindow.webContents.mainFrame
}
const stopDante = require('./danteIpc.cjs').registerDante(ipcMain, currentFrame)
app.on('before-quit', stopDante)
ipcMain.handle('audio:microphone', async event => {
  if (!currentFrame(event)) return false
  if (app.commandLine.hasSwitch('use-fake-device-for-media-stream')) return true
  await requestMicrophoneAccess()
  sendMicrophonePermissionState()
  return microphonePermissionState.granted
})
ipcMain.handle('djlink:interfaces', event => currentFrame(event) ? djLink.interfaces() : [])
ipcMain.handle('djlink:stop', (event, generation) => {
  if (currentFrame(event) && generation === djGeneration) stopListening()
})
ipcMain.handle('djlink:start', async (event, address, generation) => {
  if (!currentFrame(event)) return { error: 'Unknown window.' }
  stopListening()
  try {
    djGeneration = generation
    djAddress = address
    if (closingTracks) await closingTracks
    if (djGeneration !== generation || !currentFrame(event)) return
    stopDj = djLink.listen(address, state => {
      if (generation !== djGeneration || event.sender.isDestroyed()) return
      if (state.error) endTracks()
      event.sender.send('djlink:state', { ...state, generation })
    })
    return { success: true }
  } catch (error) { return { error: error.message } }
})

ipcMain.handle('djlink:tracks', async (event, enabled, generation) => {
  if (!currentFrame(event) || generation !== djGeneration || !stopDj) return { error: 'Select a DJ network first.' }
  if (!enabled) { await endTracks(); return {} }
  const network = djLink.interfaces().find(i => i.address === djAddress && !i.internal)
  if (!network) return { error: 'Select the network connected to the players.' }
  if (closingTracks) await closingTracks
  if (generation !== djGeneration || !currentFrame(event) || stopTracks) return {}
  const reader = stopDj
  const archive = app.isPackaged ? path.join(process.resourcesPath, 'beat-link', 'bridge.jar')
    : path.join(app.getAppPath(), 'release', 'track-intel', 'bridge', 'bridge.jar')
  const send = packet => {
    if (reader === stopDj && !event.sender.isDestroyed()) event.sender.send('djlink:track', { ...packet, generation })
  }
  try {
    reader.delegateDiscovery(true)
    stopTracks = trackBridge.launch(archive, network.address, packet => {
      if (packet.type === 'device') reader.announce(packet)
      else send(packet)
    }, error => {
      if (reader !== stopDj) return
      stopTracks = null
      try { reader.delegateDiscovery(false) } catch { /* disconnected */ }
      send({ type: 'stopped', error })
    })
    return {}
  } catch (error) {
    try { reader.delegateDiscovery(false) } catch { /* disconnected */ }
    return { error: error.message }
  }
})

// Keep the native File menu and the setup toolbar on the same save path.
// No menu command can operate the console or change playback.
let saveSetupItem
function addSetupMenu() {
  const menu = Menu.getApplicationMenu()
  const file = menu?.items.find(item => item.role === 'filemenu' || item.label === 'File')
  if (!file?.submenu) return
  saveSetupItem = new MenuItem({
    id: 'save-setup', label: 'Save Setup…', accelerator: 'CommandOrControl+S', enabled: false,
    click: () => {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) {
        mainWindow.webContents.send('setup:save')
      }
    },
  })
  file.submenu.insert(0, new MenuItem({ type: 'separator' }))
  file.submenu.insert(0, saveSetupItem)
  Menu.setApplicationMenu(menu)
}
ipcMain.on('setup:can-save', (event, enabled) => {
  if (saveSetupItem && currentFrame(event)) saveSetupItem.enabled = enabled === true
})

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#1c1c1e',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  const disableSave = () => { if (saveSetupItem) saveSetupItem.enabled = false }
  mainWindow.on('closed', disableSave)
  mainWindow.webContents.on('did-start-loading', disableSave)
  mainWindow.webContents.on('render-process-gone', disableSave)
  mainWindow.on('closed', stopDante)
  mainWindow.webContents.on('did-start-loading', stopDante)
  mainWindow.webContents.on('render-process-gone', stopDante)
  mainWindow.on('closed', stopListening)
  mainWindow.webContents.on('did-start-loading', stopListening)
  mainWindow.webContents.on('render-process-gone', stopListening)
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', event => event.preventDefault())
  mainWindow.webContents.on('did-finish-load', () => {
    sendMicrophonePermissionState()
  })

  if (isDev) {
    mainWindow.loadURL(process.env.DISCO_DEV_URL || 'http://localhost:5173')
    if (process.env.DISCO_DEVTOOLS) mainWindow.webContents.openDevTools()
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }
}

// ── OSC Client ──────────────────────────────────────────────────────────────

function localAddresses() {
  const out = []
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal) out.push(item.address)
    }
  }
  return out
}

const { networkRoute } = require('./networkRoute.cjs')
ipcMain.handle('net:route', (event, options) => {
  if (event.senderFrame !== mainWindow?.webContents.mainFrame) return { error: 'Unknown window.' }
  return networkRoute(options)
})

ipcMain.handle('osc:connect', async (_, { host, port } = {}) => {
  try {
    const target = String(host || '').trim()
    const targetPort = Number(port)
    if (!target) return { success: false, error: 'Enter the console IP address.' }
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
      return { success: false, error: 'Port must be 1–65535.' }
    }
    closeOscClient()
    oscClient = new Client(target, targetPort)

    const probe = await probeOscHost(target)
    return {
      success: true,
      reachable: probe.reachable,
      warning: probe.warning || null,
      localAddresses: localAddresses(),
    }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

ipcMain.handle('osc:send', (_, { address, args = [] } = {}) => {
  if (!oscClient) return { success: false, error: 'Not connected' }
  if (typeof address !== 'string' || !address.startsWith('/')) {
    return { success: false, error: 'Invalid OSC address' }
  }
  return new Promise((resolve) => {
    try {
      oscClient.send(address, ...args, (err) => {
        resolve(err ? { success: false, error: err.message } : { success: true })
      })
    } catch (err) {
      resolve({ success: false, error: err.message })
    }
  })
})

ipcMain.handle('osc:disconnect', () => {
  closeOscClient()
  return { success: true }
})

// ── OSC Receive (for MA3 feedback) ──────────────────────────────────────────

async function startReceive(port) {
  // One listener serves the show import, the console check and the live
  // layout; asking again for the port that is already open must not drop it.
  if (oscServer && oscServerPort === port) return { success: true }
  closeOscServer()
  oscServerPort = null
  const opened = await openReceive(port, { createServer: (p) => new Server(p, '0.0.0.0') })
  if (!opened.success) return opened
  oscServer = opened.server
  oscServerPort = port
  oscServer.on('message', (msg, rinfo) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      // `from` lets the app drop live-layout presses that do not come from the console.
      mainWindow.webContents.send('osc:received', { address: msg[0], args: msg.slice(1), from: rinfo?.address || '' })
    }
  })
  return { success: true }
}

// One at a time: two parts of the app asking at once must not probe the port the other just opened.
let receiveQueue = Promise.resolve()
ipcMain.handle('osc:startReceive', (_, { port } = {}) => {
  const next = receiveQueue.then(() => startReceive(port))
  receiveQueue = next.catch(() => {})
  return next.catch((err) => ({ success: false, error: err.message }))
})

// ── File Save (LUA plugin download) ─────────────────────────────────────────

ipcMain.handle('plugin:export', async (event, pair) => {
  if (event.senderFrame !== mainWindow?.webContents.mainFrame) throw Error('Unknown window.')
  const folder = await require('./exportPlugin.cjs')(app.getPath('downloads'), pair)
  require('electron').shell.showItemInFolder(folder)
  return folder
})

ipcMain.handle('file:save', async (_, { defaultName, content, fileType }) => {
  const { dialog } = require('electron')
  const filters = fileType === 'json' ? [{ name: 'JSON', extensions: ['json'] }]
    : fileType === 'csv'
    ? [{ name: 'CSV', extensions: ['csv'] }]
    : fileType === 'xml'
      ? [{ name: 'XML File', extensions: ['xml'] }]
      : fileType === 'txt'
        ? [{ name: 'Text', extensions: ['txt'] }]
        : [{ name: 'LUA Script', extensions: ['lua'] }]
  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: defaultName,
    filters,
  })
  if (result.canceled) return { success: false }
  fs.writeFileSync(result.filePath, content, 'utf8')
  return { success: true, filePath: result.filePath }
})

// ── Session Profile Persistence ──────────────────────────────────────────────

const profilesDir = path.join(app.getPath('userData'), 'profiles')

function profilePath(name) {
  if (typeof name !== 'string') return null
  const safe = name.normalize('NFC')
  if (!/^[\p{L}\p{M}\p{N} ._-]{1,80}$/u.test(safe) || !safe.trim() || safe === '.' || safe === '..') return null
  return path.join(profilesDir, safe + '.json')
}

ipcMain.handle('profile:save', (_, { name, data, overwrite }) => {
  if (!fs.existsSync(profilesDir)) fs.mkdirSync(profilesDir, { recursive: true })
  const filePath = profilePath(name)
  if (!filePath) return { success: false, error: 'Use letters, numbers, spaces, dots, underscores or dashes, up to 80 characters.' }
  if (fs.existsSync(filePath) && !overwrite) return { success: false, error: 'This setup already exists. Refresh and confirm replacement.' }
  const temp = filePath + '.tmp'
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(temp, filePath)
  return { success: true }
})

ipcMain.handle('profile:load', (_, { name }) => {
  const filePath = profilePath(name)
  if (!filePath || !fs.existsSync(filePath)) return { success: false, error: 'Not found' }
  const data = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  return { success: true, data }
})

ipcMain.handle('profile:list', () => {
  if (!fs.existsSync(profilesDir)) return { success: true, profiles: [] }
  const files = fs.readdirSync(profilesDir).filter(f => f.endsWith('.json'))
  return { success: true, profiles: files.map(f => f.slice(0, -5).normalize('NFC')) }
})

// ── Remote JSON Fetch (CORS-safe fixture library access) ───────────────────

ipcMain.handle('net:fetchJson', async (_, { url, timeoutMs = 10000 } = {}) => {
  try {
    const data = await fetchJsonViaNode(url, timeoutMs)
    return { success: true, data }
  } catch (error) {
    return { success: false, error: error.message }
  }
})

// ── App Lifecycle ────────────────────────────────────────────────────────────

// Only one process may own this profile's OSC socket and recovery marker.
const ownsProfile = app.requestSingleInstanceLock()
if (!ownsProfile) app.quit()
else app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady()) createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
})

if (ownsProfile) app.whenReady().then(async () => {
  addSetupMenu()
  registerContentSecurityPolicy()
  registerPermissionHandlers()
  // Ask for microphone access only if local device capture is requested.
  createWindow()
})

app.on('window-all-closed', () => {
  closeOscClient()
  closeOscServer()
  if (process.platform !== 'darwin') app.quit()
})

app.on('activate', () => {
  if (ownsProfile && BrowserWindow.getAllWindows().length === 0) createWindow()
})
