// The page refuses to close while armed or while a release is open, and Electron says nothing about it.
// Ask instead. Quitting releases playback first, and never waits longer than `limitMs` for the desk.
function createQuitGuard({ armed, ask, release, close, setTimer = setTimeout, limitMs = 5000 }) {
  let leaving = false, done = false, whole = false
  const finish = () => {
    if (!leaving || done) return
    done = true
    close(whole)
  }
  return {
    /** From will-prevent-unload. `quit`: the whole app, not only this window. True lets the window go. */
    blocked(quit) {
      if (done) return true
      if (leaving) return false
      if (!ask(armed())) return false
      leaving = true
      whole = quit
      release()
      setTimer(finish, limitMs)
      return false
    },
    released: finish,
    reset() { leaving = done = whole = false },
  }
}

module.exports = { createQuitGuard }
