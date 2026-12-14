export function fresh(deck, now) {
  const bpm = deck?.bpm * deck?.multiplier
  return Number.isFinite(bpm) && bpm > 0 && deck.bpm < 655.35 &&
    now >= deck.at && now - deck.at < 120000 / bpm
}

// One decision per received beat. Counting packets keeps the two bars stable during pitch changes.
export function liveDeck(devices, channels, previous, now) {
  const candidates = devices.filter(d => d.number >= 1 && d.number <= 6 &&
    (!channels || channels[d.number - 1]) && fresh(d, now))
  const held = candidates.find(d => d.number === previous?.number)
  const latest = candidates.reduce((a, b) => !a || b.at > a.at ||
    (b.at === a.at && b.serial > a.serial) ? b : a, null)
  const chosen = held && held.count - previous.firstCount < 8 ? held : latest
  if (!chosen) return null
  return { ...chosen, firstCount: chosen === held ? previous.firstCount : chosen.count }
}
