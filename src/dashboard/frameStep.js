/**
 * What the dashboard does with one BPM detector frame once the meters are updated (useAudioPipeline.js).
 * Frozen: nothing reaches the genre pipeline or the engine; the engine ends a running strobe by its own timer.
 * `memo` ({ locked }) lives across frames: the first unlocked frame publishes the pipeline's genre.
 */
export function frameStep(frame, { frozen, locked, memo = {}, pipeline, applyGenre, engine }) {
  if (frozen) return
  // Before the model's first verdict (or with no model at all), tempo alone may pick a genre.
  const before = pipeline.genre
  const audio = frame.audioFrame ?? frame
  const genre = pipeline.onFrame(audio.bpm, {
    silent: audio.isSilent, confidence: audio.tempoConfidence, drums: audio.drums,
  })
  // A change, or the genre a lock held back from the display and the engine, once it is released.
  const unlocked = Boolean(memo.locked) && !locked
  memo.locked = locked
  // A manual lock, capture restart or Hold can outlast the change notification.
  // Reconcile on release, even before the first verdict from a new input.
  const stage = !locked && !audio.drums && engine.getState?.()
  const retireRock = stage?.genre === 'rock' && !stage.hold && genre !== 'rock'
  if (retireRock && (genre === 'unknown' || pipeline.rockBlocked)) {
    applyGenre('corporate', 0, { rockBlocked: true })
  } else if (!locked && (retireRock || genre !== before || (unlocked && genre !== 'unknown'))) {
    applyGenre(genre, pipeline.rockBlocked ? 0 : 0.25, { rockBlocked: Boolean(pipeline.rockBlocked) })
  }
  engine.onFrame(frame)
}
