export const DEVICE_TIMEOUT = 10000
export const MIXER_TIMEOUT = 7000

// A beat holds for two beats at its own tempo, but a braked platter reports almost none: below this is no tempo.
const MIN_BPM = 40
const BEAT_VALID_MS = 2000

export function fresh(deck, now) {
  const bpm = deck?.bpm * deck?.multiplier
  return Number.isFinite(bpm) && bpm >= MIN_BPM && deck.bpm < 655.35 &&
    now >= deck.at && now - deck.at < Math.min(BEAT_VALID_MS, 120000 / bpm)
}

export function endpoint(device) {
  return [device.address, device.number].join('/')
}

export function identity(device) {
  return { number: device.number, address: device.address, mac: device.mac, name: device.name, role: device.role }
}

// Pin a logical player, including the player number on multi-deck hardware.
// Never treat another unit with the same player number as a reconnect.
export function matchDevice(devices, pair) {
  if (!pair) return null
  const matches = devices.filter(d => d.role === pair.role && d.number === pair.number &&
    (pair.mac ? pair.mac === d.mac : pair.address === d.address))
  return matches.length === 1 ? matches[0] : null
}

// One decision per received beat. Counting packets keeps the two bars stable during pitch changes.
export function liveDeck(devices, channels, previous, now) {
  const players = devices.filter(d => (!d.role || d.role === 'player') && d.number >= 1 && d.number <= 6)
  const candidates = players.filter(d => fresh(d, now) && (!channels || channels[d.number - 1]) &&
    !players.some(other => other !== d && other.number === d.number))
  const held = previous && candidates.find(d => endpoint(d) === endpoint(previous) &&
    (!previous.mac || d.mac === previous.mac) && d.count >= previous.firstCount)
  const latest = candidates.reduce((a, b) => !a || b.at > a.at ||
    (b.at === a.at && b.serial > a.serial) ? b : a, null)
  // Two decks in a mix both stay eligible: change only when this one goes off air or stops.
  const chosen = held || latest
  if (!chosen) return null
  return { ...chosen, firstCount: chosen === held ? previous.firstCount : chosen.count }
}

// Discovery and timing are independent. Audio-only keeps the receiver open.
// A missing paired deck or mixer must never hand control to an unrelated unit.
export function selectLink(devices, choice, mixerPair, previous, now) {
  const mixers = devices.filter(d => d.role === 'mixer' && d.channels &&
    now >= d.flagsAt && now - d.flagsAt < MIXER_TIMEOUT)
  const mixer = mixerPair ? matchDevice(mixers, mixerPair) : mixers.length === 1 ? mixers[0] : null
  const numbers = devices.filter(d=>d.role==='player').map(d=>d.number)
  const conflicts = [...new Set(numbers.filter((n,i)=>numbers.indexOf(n)!==i))]
  const channels = mixer?.channels ?? null
  const networks = new Set(devices.filter(d => d.role === 'player' || d.role === 'mixer').map(d => d.network))
  const blocked = networks.size > 1 ? 'Devices found on multiple networks. Choose one network above.'
    : mixerPair && !mixer ? 'Waiting for the paired mixer'
    : !mixerPair && mixers.length > 1 ? 'Pair one mixer to use its on-air channels' : ''
  const player = typeof choice === 'object' && matchDevice(devices, choice)
  const eligible = choice === 'auto' ? devices : player ? [player] : []
  const ambiguous = player && conflicts.includes(player.number)
  const effective = ambiguous ? null : channels
  const winner = blocked ? null : liveDeck(eligible,effective,previous,now)
  const live = winner && {...winner,ambiguous:!!ambiguous}
  return { mixer, channels:effective, live, blocked, conflicts }
}

/** The deck the "Next deck" key moves to: the next player by number that is on air with beats, never the current one. */
export function nextDeck(devices, channels, current, now) {
  const players = devices.filter(d => d.role === 'player')
  const ready = players.filter(d => fresh(d, now) && (!channels || channels[d.number - 1]) &&
    (!current || endpoint(d) !== endpoint(current)) && !players.some(other => other !== d && other.number === d.number))
    .sort((a, b) => a.number - b.number)
  return ready.find(d => d.number > (current?.number ?? 0)) || ready[0] || null
}
