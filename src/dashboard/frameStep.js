/**
 * What the dashboard does with one BPM detector frame once the meters are updated (useAudioPipeline.js).
 * Frozen: nothing reaches the genre pipeline or the engine; the engine ends a running strobe by its own timer.
 * `memo` ({ locked }) lives across frames: the first unlocked frame publishes the pipeline's genre.
 */
export function frameStep(frame, { frozen, locked, memo = {}, pipeline, applyGenre, engine }) {
  if (frozen) return
  // Before the model's first verdict (or with no model at all), tempo alone may pick a genre.
  const before = pipeline.genre
  const genre = pipeline.onFrame(frame.bpm, { silent: frame.isSilent })
  // A change, or the genre a lock held back from the display and the engine, once it is released.
  const unlocked = Boolean(memo.locked) && !locked
  memo.locked = locked
  if (!locked && (genre !== before || (unlocked && genre !== 'unknown'))) applyGenre(genre, 0.25)
  engine.onFrame(frame)
}
