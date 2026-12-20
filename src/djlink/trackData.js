import { endpoint, fresh } from './liveDeck.js'
import { songKey } from './trackMemory.js'

export const phraseNames = { intro: 'Intro', up: 'Build', down: 'Break', chorus: 'Chorus',
  verse: 'Verse', bridge: 'Bridge', outro: 'Outro', other: 'Other' }

function gridOrEmpty(grid) {
  return Array.isArray(grid) && grid.length <= 65535 && grid.every((point, i) =>
    Number.isFinite(point?.ms) && point.ms >= 0 && (!i || point.ms > grid[i-1].ms) &&
    Number.isInteger(point.beat) && point.beat >= 1 && point.beat <= 4) ? grid : []
}

function phrasesOrEmpty(phrases) {
  return Array.isArray(phrases) && phrases.length <= 2048 && phrases.every((p, i) =>
    Number.isInteger(p?.beat) && p.beat > 0 && (!i || p.beat > phrases[i-1].beat) &&
    Object.hasOwn(phraseNames, p.kind)) ? phrases : []
}

const clean = value => typeof value === 'string' ? value.trim().slice(0, 256) : ''
// Never reuse analysis across a source, media slot, track or hardware change.
export function updateTrack(previous, packet, device, now) {
  if (!device || device.ambiguous || device.role !== 'player' || endpoint(packet) !== endpoint(device) || !packet.trackId) return null
  if (previous?.generation != null && (!Number.isSafeInteger(packet.generationId) || packet.generationId < previous.generation)) return previous
  const same = previous?.generation === packet.generationId && previous?.mediaId === packet.mediaId && previous?.trackId === packet.trackId && previous.key === endpoint(device) &&
    (!previous.mac || previous.mac === device.mac)
  const old = same ? previous : {}
  const beat = Number.isInteger(packet.beat) && packet.beat > 0 ? packet.beat : null
  const jumped = old.beat && beat && (beat < old.beat || beat > old.beat + 2 || (beat===old.beat+2 && now-old.movedAt<0.7*60000/(device.bpm*(device.multiplier||1))))
  const track = {
    generation:packet.generationId,mediaId:packet.mediaId,analysisStatus:packet.analysisStatus || old.analysisStatus,
    loadedAt: same ? old.loadedAt : now,
    key: endpoint(device), mac: device.mac, number: device.number, trackId: packet.trackId, at: now,
    title: 'title' in packet ? clean(packet.title) : old.title,
    artist: 'artist' in packet ? clean(packet.artist) : old.artist,
    grid: 'grid' in packet ? gridOrEmpty(packet.grid) : old.grid || [],
    phrases: 'phrases' in packet ? phrasesOrEmpty(packet.phrases) : old.phrases || [],
    endBeat: 'endBeat' in packet ? packet.endBeat : old.endBeat,
    beat, playing: packet.playing === true, looping: !!packet.looping, reverse: !!packet.reverse,
    movedAt: beat !== old.beat || !old.playing ? now : old.movedAt,
    seekBeat: jumped ? beat : old.seekBeat === beat ? beat : null,
  }
  track.song = track.grid === old.grid && track.title === old.title && track.artist === old.artist
    ? old.song : songKey(track)
  return track
}

export function trackView(track, deck, now) {
  if (!track || !deck || deck.ambiguous || endpoint(deck) !== track.key || (track.mac && track.mac !== deck.mac) ||
      now < track.at || now - track.at >= 2500) return null
  const { grid, beat, phrases, endBeat } = track
  const point = grid[beat - 1]
  const valid = phrases.length && Number.isInteger(endBeat) && endBeat >= phrases.at(-1).beat &&
    (!grid.length || endBeat <= grid.length + 1)
  const index = valid && beat && beat <= endBeat ? phrases.findLastIndex(p => p.beat <= beat) : -1
  const current = phrases[index]
  const next = index >= 0 ? phrases[index+1] : null
  const away = next && next.beat - beat
  const advancing = track.playing && !track.looping && !track.reverse && !track.seekBeat &&
    fresh(deck, now) && now - track.movedAt < 120000 / (deck.bpm * deck.multiplier)
  // PSSI has no drop marker. Only flag the direct Up -> Chorus transition.
  // Read actual grid offsets, including variable-tempo sections and pickups.
  const possible = advancing && current?.kind === 'up' && next?.kind === 'chorus' &&
    away > 0 && away <= 32 && point && grid[next.beat-1]
  const seconds = possible && (grid[next.beat-1].ms - point.ms) / (1000 * deck.multiplier)
  const label = current ? phraseNames[current.kind] : ''
  const warning = seconds > 0 && seconds <= 90
    ? 'Possible drop in ' + away + (away === 1 ? ' beat' : ' beats') + ' · ~' + seconds.toFixed(1) + ' s' : ''
  const upcoming = next && advancing ? phraseNames[next.kind] + ' in ' + away + (away === 1 ? ' beat' : ' beats') : ''
  const state = !track.playing ? 'Paused' : track.reverse ? 'Reverse' : track.looping ? 'Loop' : ''
  const playingGrid = advancing && point
    ? { load: [track.key, track.trackId, track.loadedAt].join('/'), song: track.song } : null
  const guidance = playingGrid && current && current.kind !== 'other'
    ? { ...playingGrid, kind: current.kind, remaining: warning ? away : null } : null
  return { ...track, guidance, playingGrid, phrases: valid ? phrases : [], point, label, warning, upcoming, state }
}
