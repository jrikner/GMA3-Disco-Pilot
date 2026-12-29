// One console connection at a time. A slow lookup or probe that finishes after a newer connect, or after a
// disconnect, must neither replace the newer socket nor leave its own open.
function createConnector({ resolve, open, probe }) {
  let latest = 0, socket = null
  const close = () => {
    try { socket?.close() } catch { /* already closed */ }
    socket = null
  }
  const replaced = { success: false, error: 'Replaced by a newer connection.' }
  return {
    client: () => socket,
    close() { latest++; close() },
    async connect(host, port) {
      const id = ++latest
      close()
      const route = await resolve(host, port)
      if (id !== latest) return replaced
      socket = open(route.peer, port)
      const found = await probe(route.peer)
      return id === latest ? { ...route, success: true, reachable: found.reachable, warning: found.warning || null } : replaced
    },
  }
}

module.exports = { createConnector }
