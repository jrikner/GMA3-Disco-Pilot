const { app, BrowserWindow, Menu, MenuItem, ipcMain, powerSaveBlocker, session, systemPreferences } = require('electron')
const path = require('path')
const { Client, Server } = require('node-osc')
const { openReceive } = require('./oscReceive.cjs')
const {audioOnly,trusted,validateAction,validateDjStart}=require('./boundary.cjs')
const fetchJsonViaNode=require('./fixtureLookup.cjs')
const isolated=process.env.DISCO_ISOLATED==='1'
const fs = require('fs')
const os = require('os')
const { execFile } = require('child_process')

const isDev = !app.isPackaged

let mainWindow
let oscServer = null
let oscServerPort = null

// Closing a socket twice throws "Not running", and on macOS the app outlives
// its window, so every close goes through here and forgets the handle.
const osc = require('./oscConnect.cjs').createConnector({
  resolve: (host, port) => routeTo(host, port),
  open: (peer, port) => new Client(peer, port),
  probe: peer => probeOscHost(peer),
})
function closeOscServer() {
  try { oscServer?.close() } catch { /* already closed */ }
  oscServer = null
}
let microphonePermissionState = {
  granted: process.platform === 'darwin' ? null : true,
  error: null,
}

function sendMicrophonePermissionState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('permissions:microphone', microphonePermissionState)
  }
}

function isTrustedAppRequest(webContents) {
  if (!mainWindow || mainWindow.isDestroyed() || webContents!==mainWindow.webContents) return false
  const expected=isDev ? process.env.DISCO_DEV_URL || 'http://localhost:5173' :
    require('node:url').pathToFileURL(path.join(__dirname,'../dist/index.html')).href
  return trusted(webContents.getURL(),expected)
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
      const allowed = trustedRequest && audioOnly(details) && microphonePermissionState.granted !== false
      if (trustedRequest && microphonePermissionState.granted === false) {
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
      const allowed = trustedRequest && audioOnly(details) && microphonePermissionState.granted !== false
      if (trustedRequest && microphonePermissionState.granted === false) {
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

function stopListening() {
  endTracks()
  stopDj?.()
  stopDj = null
  djGeneration = null
}
function currentFrame(event) {
  return isTrustedAppRequest(event.sender) && event.senderFrame === mainWindow.webContents.mainFrame
}
const stopDante = require('./danteIpc.cjs').registerDante(ipcMain, event=>!isolated && currentFrame(event))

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
  if(isolated) return {error:'Offline test'}
  if (!currentFrame(event)) return { error: 'Unknown window.' }
  if (!validateDjStart(address,generation,djLink.interfaces())) return {error:'Select a current DJ network and retry.'}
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

// Enable only after the actual hardware family has passed late-claim tests.
const trackDataQualified = false
ipcMain.handle('djlink:tracks', async (event, enabled, generation, number, load) => {
  if (!currentFrame(event) || generation !== djGeneration || !stopDj) return { error: 'Select a DJ network first.' }
  if (enabled === false) { await endTracks(); return {} }
  if (enabled !== true && enabled !== 'retry') return {error:'Invalid Track Data request.'}
  if (isolated || !trackDataQualified) return {error:'Track Data unavailable until isolated player conflict testing passes. Passive beat listening continues.'}
  if (enabled==='retry') return stopTracks?.retry?.(number,load) ? {} : {error:'Track reader unavailable.'}
  if (enabled!==true || ![1,2,3,4].includes(number))return {error:'Reserve player 1–4 first.'}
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
    },number)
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

// While armed, keep macOS from suspending the app (App Nap) or sleeping the machine.
let awake = null
function stayAwake(on) {
  if (on === (awake !== null)) return
  if (on) awake = powerSaveBlocker.start('prevent-app-suspension')
  else { powerSaveBlocker.stop(awake); awake = null }
}
let quitting = false
const quitGuard = require('./quitGuard.cjs').createQuitGuard({
  armed: () => awake !== null,
  ask: live => require('electron').dialog.showMessageBoxSync(mainWindow, {
    type: 'warning', buttons: ['Cancel', live ? 'Take Over and Quit' : 'Quit Anyway'], defaultId: 0, cancelId: 0,
    message: live ? 'Disco Pilot is still armed.' : 'A release is not confirmed by the console.',
    detail: live ? 'Quitting releases all Disco Pilot playback over one second. The desk keeps everything else.'
      : 'Effects may still be running. Check the original console first.',
  }) === 1,
  release: () => mainWindow.webContents.send('output:release'),
  close: quit => { if (quit) app.quit(); else mainWindow?.close() },
})
app.on('before-quit', () => { quitting = true })
ipcMain.on('output:released', event => { if (currentFrame(event)) quitGuard.released() })
ipcMain.on('output:armed', (event, on) => { if (currentFrame(event)) stayAwake(on === true) })

function createWindow() {
  mainWindow = new BrowserWindow({
    show: !isolated,
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#1c1c1e',
    webPreferences: {
      additionalArguments: [isolated && '--disco-isolated', trackDataQualified && '--disco-track-data'].filter(Boolean),
      // Command pacing, effect releases and the desk timer renewal run on timers in this window.
      // A covered or minimised window must keep them at full speed.
      backgroundThrottling: false,
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  const disableSave = () => { if (saveSetupItem) saveSetupItem.enabled = false }
  mainWindow.on('closed', disableSave)
  mainWindow.webContents.on('did-start-loading', disableSave)
  mainWindow.webContents.on('render-process-gone', disableSave)
  mainWindow.webContents.on('will-prevent-unload', event => {
    const quit = quitting
    quitting = false
    if (quitGuard.blocked(quit)) event.preventDefault()
  })
  mainWindow.on('closed', quitGuard.reset)
  const sleepAgain = () => stayAwake(false)
  mainWindow.on('closed', sleepAgain)
  mainWindow.webContents.on('did-start-loading', sleepAgain)
  mainWindow.webContents.on('render-process-gone', sleepAgain)
  mainWindow.on('closed', stopDante)
  mainWindow.webContents.on('did-start-loading', stopDante)
  mainWindow.webContents.on('render-process-gone', stopDante)
  mainWindow.on('closed', stopListening)
  mainWindow.webContents.on('did-start-loading', stopListening)
  mainWindow.webContents.on('render-process-gone', stopListening)
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // The crash screen reloads this page. Nothing may leave it.
  mainWindow.webContents.on('will-navigate', event => {
    if (event.url !== mainWindow.webContents.getURL()) event.preventDefault()
  })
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

function handle(channel,handler) {
  ipcMain.handle(channel,async (event,options)=>{
    if(!currentFrame(event)||!validateAction(channel,options)) return {success:false,error:'Invalid app request.'}
    if(isolated && (channel==='net:fetchJson'||channel==='net:route'||channel.startsWith('osc:'))) return {success:false,error:'Offline test transport.'}
    try {return await handler(event,options)}
    catch(error){return {success:false,error:error.message}}
  })
}
async function routeTo(host,port) {
  const {address:peer}=await require('node:dns').promises.lookup(host,{family:4})
  const {address,error}=await networkRoute({host:peer,port})
  if(error) throw Error(error)
  const iface=Object.entries(os.networkInterfaces()).find(([,list])=>list.some(i=>i.address===address))?.[0]
  return {peer,replyHost:address,address,iface}
}
const { networkRoute } = require('./networkRoute.cjs')
handle('net:route', (event, options) => {
  if (event.senderFrame !== mainWindow?.webContents.mainFrame) return { error: 'Unknown window.' }
  return routeTo(options.host,options.port)
})

handle('osc:connect', async (_, { host, port } = {}) => {
  try {
    const target = String(host || '').trim()
    const targetPort = Number(port)
    if (!target) return { success: false, error: 'Enter the console IP address.' }
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
      return { success: false, error: 'Port must be 1–65535.' }
    }
    return { ...await osc.connect(target, targetPort), localAddresses: localAddresses() }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

handle('osc:send', (_, { address, args = [] } = {}) => {
  const oscClient = osc.client()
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

handle('osc:disconnect', () => {
  osc.close()
  return { success: true }
})

// ── OSC Receive (for MA3 feedback) ──────────────────────────────────────────

async function startReceive(port) {
  // One listener serves the show import, the console check and the live
  // layout; asking again for the port that is already open must not drop it.
  if (oscServer && oscServerPort === port) return { success: true }
  closeOscServer()
  oscServerPort = null
  const opened = await openReceive(port, {
    createServer: (p) => new Server(p, '0.0.0.0'),
    onBad: (n, err) => { if (n === 1 || n % 1000 === 0) console.warn(`Ignored ${n} unreadable packet(s) on reply port ${port}: ${err?.message}`) },
  })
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
handle('osc:startReceive', (_, { port } = {}) => {
  const next = receiveQueue.then(() => startReceive(port))
  receiveQueue = next.catch(() => {})
  return next.catch((err) => ({ success: false, error: err.message }))
})

// ── File Save (LUA plugin download) ─────────────────────────────────────────

handle('plugin:export', async (event, pair) => {
  if (event.senderFrame !== mainWindow?.webContents.mainFrame) throw Error('Unknown window.')
  const folder = await require('./exportPlugin.cjs')(app.getPath('downloads'), pair)
  require('electron').shell.showItemInFolder(folder)
  return folder
})

handle('file:save', async (_, { defaultName, content, fileType }) => {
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
    defaultPath: path.basename(defaultName),
    filters,
  })
  if (result.canceled) return {success:false,canceled:true}
  atomicSave(result.filePath,content)
  return { success: true, filePath: result.filePath }
})

// ── Show log ─────────────────────────────────────────────────────────────────

const showLog = require('./showLog.cjs').createShowLog({ dir: path.join(app.getPath('userData'), 'logs') })
handle('log:append', async (_, { lines }) => { await showLog.append(lines); return { success: true } })
handle('log:reveal', () => {
  if (!showLog.file()) return { success: false, error: 'Nothing logged since the app opened.' }
  require('electron').shell.showItemInFolder(showLog.file())
  return { success: true }
})

// ── Session Profile Persistence ──────────────────────────────────────────────

function atomicSave(file,content) {
  const temp=file+'.'+require('node:crypto').randomUUID()+'.tmp'
  try {
    fs.writeFileSync(temp,content,{flag:'wx',mode:0o600,flush:true})
    fs.renameSync(temp,file)
  } finally {try {fs.unlinkSync(temp)} catch {}}
}
const profilesDir = path.join(app.getPath('userData'), 'profiles')

function profilePath(name) {
  if (typeof name !== 'string') return null
  const safe = name.normalize('NFC')
  if (!/^[\p{L}\p{M}\p{N} ._-]{1,80}$/u.test(safe) || !safe.trim() || safe === '.' || safe === '..') return null
  return path.join(profilesDir, safe + '.json')
}

handle('profile:save', (_, { name, data, overwrite }) => {
  if (!fs.existsSync(profilesDir)) fs.mkdirSync(profilesDir, { recursive: true })
  const filePath = profilePath(name)
  if (!filePath) return { success: false, error: 'Use letters, numbers, spaces, dots, underscores or dashes, up to 80 characters.' }
  if (fs.existsSync(filePath) && !overwrite) return { success: false, error: 'This setup already exists. Refresh and confirm replacement.' }
  if(fs.existsSync(filePath)) atomicSave(filePath+'.previous',fs.readFileSync(filePath))
  atomicSave(filePath, JSON.stringify(data,null,2))
  return { success: true }
})

handle('profile:load', (_, { name }) => {
  const filePath = profilePath(name)
  if (!filePath || !fs.existsSync(filePath)) return { success: false, error: 'Not found' }
  const data = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  return { success: true, data }
})

handle('profile:list', () => {
  if (!fs.existsSync(profilesDir)) return { success: true, path:profilesDir, profiles: [] }
  const files = fs.readdirSync(profilesDir).filter(f => f.endsWith('.json'))
  return { success: true, path:profilesDir, profiles: files.map(f => f.slice(0, -5).normalize('NFC')) }
})

// ── Remote JSON Fetch (CORS-safe fixture library access) ───────────────────

handle('net:fetchJson', async (_, { url, timeoutMs = 10000 } = {}) => {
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
  if(isolated) session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(_,cb)=>cb({cancel:true}))
  addSetupMenu()
  registerContentSecurityPolicy()
  registerPermissionHandlers()
  // Ask for microphone access only if local device capture is requested.
  createWindow()
})

app.on('window-all-closed', () => {
  osc.close()
  closeOscServer()
  if (process.platform !== 'darwin') app.quit()
})

app.on('activate', () => {
  if (ownsProfile && BrowserWindow.getAllWindows().length === 0) createWindow()
})
