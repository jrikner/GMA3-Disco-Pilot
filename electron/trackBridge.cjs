const childProcess = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

function java() {
  if (process.platform !== 'darwin') return 'java'
  try {
    const home = childProcess.execFileSync('/usr/libexec/java_home', ['-F'],
      { encoding: 'utf8', timeout: 2000 }).trim()
    const info = fs.readFileSync(path.join(home, 'release'), 'utf8')
    if (!(Number(info.match(/^JAVA_VERSION="(\d+)/m)?.[1]) >= 17)) throw Error()
    return path.join(home, 'bin/java')
  } catch { throw Error('Install Java 17 or later to read track data.') }
}

// Only the main process chooses the executable, archive and mode. Never run a
// shell or pass track names, metadata or renderer-provided arguments to Java.
function launch(archive, address, receive, ended, reserved=4) {
  if (!fs.existsSync(archive)) throw Error('Track reader missing. Rebuild with the Beat Link helper.')
  const child = childProcess.spawn(java(), ['-Djava.awt.headless=true', '-jar', archive, '--live', '--interface', address, '--player',String(reserved)],
    { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
  let watchdog, joined=false
  let buffer = '', stopping = false, failure, kill
  const startup = setTimeout(() => stop('No player responded. Check the network and available player numbers.'), 30000)
  const closed = new Promise(resolve => {
    child.once('close', () => {
      clearTimeout(watchdog)
      clearTimeout(startup)
      clearTimeout(kill)
      ended(failure || (stopping ? '' : 'Track reader disconnected. Check the player and retry.'))
      resolve()
    })
  })
  function stop(reason) {
    if (!stopping) {
      stopping = true
      failure = reason
      clearTimeout(watchdog)
      clearTimeout(startup)
      child.stdin.end()
      kill = setTimeout(() => child.kill('SIGKILL'), 2500)
    }
    return closed
  }
  child.on('error', () => stop('Cannot start the track reader. Check Java 17.'))
  child.stdin.on('error', () => {}) // The JVM may close its pipe first.
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => {
    if (stopping) return
    buffer += chunk
    if (buffer.length > 4 * 1024 * 1024) return void stop('Track analysis exceeds the supported size.')
    let i
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i)
      buffer = buffer.slice(i + 1)
      if (!line.trim()) continue
      let packet
      try { packet = JSON.parse(line) } catch { continue }
      if (packet?.type === 'error') return void stop(String(packet.message || 'Track data unavailable.').slice(0, 180))
      if (!Number.isInteger(packet?.number) || typeof packet.address !== 'string') continue
      if (packet.type === 'ready') {
        if(packet.number!==reserved || packet.address!==address)return void stop('Unexpected virtual player number or interface.')
        joined=true
        clearTimeout(startup)
      }
      if(joined && packet.type==='device' && packet.number===reserved)return void stop('Reserved player number is now occupied.')
      if(joined && (packet.type==='heartbeat' || packet.type==='ready')) {
        clearTimeout(watchdog)
        watchdog=setTimeout(()=>stop('Track reader stalled. Returning to passive listening.'),4000)
        if(packet.type==='heartbeat')continue
      }
      receive(packet)
    }
  })
  const close=()=>stop()
  close.retry=(number,load)=>{
    if(!joined || stopping || !Number.isInteger(number) || number<1 || number>6 || !Number.isSafeInteger(load) || load<1)return false
    return child.stdin.write('retry '+number+' '+load+'\n')
  }
  return close
}
module.exports = { launch }
