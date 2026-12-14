/**
 * What the dashboard does with one BPM detector frame once the meters are updated (useAudioPipeline.js).
 * Frozen: nothing reaches the genre pipeline or the engine; the engine ends a running strobe by its own timer.
 */
export function frameStep(frame, { frozen, locked, published, pipeline, applyGenre, engine }) {
  if (frozen) return
  // Before the model's first verdict (or with no model at all), tempo alone may pick a genre.
  const before = pipeline.genre
  const genre = pipeline.onFrame(frame.bpm, { silent: frame.isSilent })
  // A change, or a genre a lock kept from the display and the engine (`published`: live.genre), sent once unlocked.
  if (!locked && (genre !== before || (genre !== 'unknown' && genre !== published))) applyGenre(genre, 0.25)
  engine.onFrame(frame)
}
