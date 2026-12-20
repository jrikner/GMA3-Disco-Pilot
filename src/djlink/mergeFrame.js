import { fresh } from './liveDeck.js'

export function mergeFrame(audioFrame, state, now = Date.now()) {
  const deck = state?.live
  if (!fresh(deck, now)) return audioFrame
  return {
    ...audioFrame, audioFrame, source: 'link',
    bpm: deck.bpm * deck.multiplier, tempoConfidence: 1,
    beatInBar: deck.beatInBar, linkBeatId: [deck.address, deck.number, deck.at, deck.serial].join('/'),
    nextBeatMs: deck.nextBeatMs == null ? null : deck.nextBeatMs / deck.multiplier,
  }
}
