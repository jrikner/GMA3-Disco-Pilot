const dgram = require('node:dgram')
const { isIPv4 } = require('node:net')

// UDP connect asks the OS for a route and can trigger Local Network permission.
// No datagram is written and no OSC client or show state is changed.
async function networkRoute({ host, port } = {}, createSocket = dgram.createSocket) {
  const target = String(host ?? '').trim()
  if (!isIPv4(target)) return { error: 'Enter the console IPv4 address to check the network.' }
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: 'Enter a valid UDP port.' }
  const socket = createSocket('udp4')
  try {
    await new Promise((resolve, reject) => {
      socket.once('error', reject)
      socket.connect(port, target, error => error ? reject(error) : resolve())
    })
    const { address } = socket.address()
    if (address === '0.0.0.0') throw Error('No network route to this address. Check the cable and the network settings.')
    return { address }
  } catch (error) {
    return { error: error.message }
  } finally {
    socket.close()
  }
}

module.exports = { networkRoute }
