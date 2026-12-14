/**
 * Song-change detector — tells the engine a new song has started, from what it
 * already knows: a tempo jump that holds, a long silence, or a genre change.
 * Pure: feed it frames with a clock.
 */

export const TEMPO_JUMP = 0.04 // a tempo this far (as a fraction) from the song's tempo…
export const TEMPO_HOLD_MS = 4000 // …for this long is a new song
export const SILENCE_MS = 3000 // silence this long ends the song; the next sound starts a new one
// A detector that reads 64 for 128 has not changed song: compare against the tempo, its half and its double.
const OCTAVES = [1, 0.5, 2]

export function createSongChangeDetector({ tempoJump = TEMPO_JUMP, tempoHoldMs = TEMPO_HOLD_MS, silenceMs = SILENCE_MS } = {}) {
  let songBpm = null
  let awaySince = null
  let requiredHold = tempoHoldMs
  let silentSince = null
  let ended = false
  let genre = null

  const near = (bpm) => OCTAVES.some((k) => Math.abs(bpm - songBpm * k) <= songBpm * k * tempoJump)

  return {
    /** @returns {{ changed: boolean, reason: 'tempo'|'silence'|'genre'|null }} */
    update({ nowMs, bpm, isSilent = false, genre: frameGenre = null, weakPulse = false }) {
      if (isSilent) {
        awaySince = null
        silentSince ??= nowMs
        if (nowMs - silentSince >= silenceMs) ended = true
        return { changed: false, reason: null }
      }
      silentSince = null
      if (ended) {
        ended = false
        songBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : null
        awaySince = null
        genre = frameGenre ?? genre
        return { changed: true, reason: 'silence' }
      }
      if (frameGenre && genre && frameGenre !== genre) {
        genre = frameGenre
        songBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : songBpm
        awaySince = null
        return { changed: true, reason: 'genre' }
      }
      genre = frameGenre ?? genre
      if (!(Number.isFinite(bpm) && bpm > 0)) return { changed: false, reason: null }
      if (songBpm == null) { songBpm = bpm; return { changed: false, reason: null } }
      if (near(bpm)) {
        // ponytail: follows slow drift (a DJ riding the pitch); a slow blend into the next track
        // reads as one song until the tempo settles away from it.
        if (Math.abs(bpm - songBpm) <= songBpm * tempoJump) songBpm = bpm
        awaySince = null
        return { changed: false, reason: null }
      }
      if (awaySince == null) {
        awaySince = nowMs
        // A riser can produce a false tempo for six seconds. Keep the extra
        // hold for this candidate even if the beat recovers before the median.
        requiredHold = weakPulse ? 2 * tempoHoldMs : tempoHoldMs
      }
      if (nowMs - awaySince < requiredHold) return { changed: false, reason: null }
      songBpm = bpm
      awaySince = null
      return { changed: true, reason: 'tempo' }
    },
    reset() { songBpm = null; awaySince = null; silentSince = null; ended = false; genre = null },
  }
}
